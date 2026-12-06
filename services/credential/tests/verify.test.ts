import assert from "node:assert/strict";
import { after, test } from "node:test";
import { SdJwtInstance, base64urlEncode } from "@sd-jwt/core";
import { createCredentialApp } from "../src/app.js";
import { buildDidDocument, publicKeyToDidKey } from "../src/crypto/did.js";
import {
  createEs256kSigner,
  createEs256kVerifier,
  generateSecp256k1KeyPair,
  randomSaltGenerator,
  sha256Hasher,
} from "../src/crypto/secp256k1.js";
import { InMemoryNonceStore } from "../src/nonce/store.js";
import { InMemoryTrustRegistryClient } from "../src/registry/client.js";
import { verifyAndDecodeStatusListJwt } from "../src/status/list.js";

function createHolder() {
  const keyPair = generateSecp256k1KeyPair();
  return {
    keyPair,
    did: publicKeyToDidKey(keyPair.publicKey),
    jwk: keyPair.jwk,
  };
}

async function createPresentation(params: {
  sdJwt: string;
  holderKeyPair: ReturnType<typeof generateSecp256k1KeyPair>;
  discloseKeys: Record<string, boolean>;
  nonce?: string;
  aud?: string;
  includeKb?: boolean;
}) {
  const sdJwtLib = new SdJwtInstance({
    hasher: sha256Hasher,
    hashAlg: "sha-256",
    kbSigner: createEs256kSigner(params.holderKeyPair.privateKey),
    kbSignAlg: "ES256K",
  });

  if (params.includeKb === false) {
    return sdJwtLib.present(params.sdJwt, params.discloseKeys);
  }

  return sdJwtLib.present(params.sdJwt, params.discloseKeys, {
    kb: {
      payload: {
        iat: Math.floor(Date.now() / 1000),
        aud: params.aud ?? "did:web:quickrepair.sanad.demo",
        nonce: params.nonce ?? `nonce-${Math.random().toString(36).slice(2)}`,
      },
    },
  });
}

function createHarness() {
  const registry = new InMemoryTrustRegistryClient();
  const nonceStore = new InMemoryNonceStore();
  const externalIssuers = new Map<string, ReturnType<typeof generateSecp256k1KeyPair>>();

  const { app, store } = createCredentialApp({
    logger: false,
    registry,
    nonceStore,
    resolveDidWeb: async (did) => {
      const ext = externalIssuers.get(did);
      if (!ext) return null;
      return buildDidDocument(did, ext.jwk);
    },
  });

  // Seed the 3 local issuers into the mock registry just like production startup does
  for (const slug of ["kyc", "gig", "aa"] as const) {
    const issuer = store.getBySlug(slug)!;
    registry.seedIssuer(issuer.keyPair.ethAddress, {
      did: issuer.did,
      keyHash: issuer.keyPair.keyHash,
      schemaHash: issuer.schemaHash,
      statusRoot: "0x" + "00".repeat(32),
      active: true,
    });
  }

  return { app, store, registry, nonceStore, externalIssuers };
}

test("status list endpoint serves gzip+base64url signed JWT", async () => {
  const { app, store } = createHarness();
  try {
    const res = await app.inject({ method: "GET", url: "/status/gig/1" });
    assert.equal(res.statusCode, 200);
    assert.match(res.headers["content-type"] ?? "", /application\/statuslist\+jwt/);

    const gig = store.getBySlug("gig")!;
    const decoded = verifyAndDecodeStatusListJwt(res.body, gig.keyPair.publicKey);
    assert.equal(decoded.payload.iss, gig.did);
    assert.equal(decoded.payload.status_list.bits, 1);
    assert.equal(decoded.totalBits, 256);
    assert.equal(decoded.getBit(0), 0);
  } finally {
    await app.close();
  }
});

test("POST /verify acceptance suite covers all 9 required scenarios", async () => {
  const { app, store, registry, externalIssuers } = createHarness();
  try {
    const holder = createHolder();
    const aud = "did:web:quickrepair.sanad.demo";

    // Issue Rahul's income credential
    const issueRes = await app.inject({
      method: "POST",
      url: "/issue/income",
      payload: {
        subjectDid: holder.did,
        subjectJwk: holder.jwk,
        profileId: "rahul-das",
      },
    });
    assert.equal(issueRes.statusCode, 201);
    const { sdJwt, status } = issueRes.json() as {
      sdJwt: string;
      status: { status_list: { idx: number; uri: string } };
    };

    // 1. VALID presentation (disclosing only threshold, currency, qualifies)
    const validNonce = "nonce-valid-1";
    const validPresentation = await createPresentation({
      sdJwt,
      holderKeyPair: holder.keyPair,
      discloseKeys: { incomeThreshold: true, currency: true, qualifies: true },
      nonce: validNonce,
      aud,
    });
    const validVerify = await app.inject({
      method: "POST",
      url: "/verify",
      payload: { presentation: validPresentation, expectedNonce: validNonce, expectedAud: aud },
    });
    assert.equal(validVerify.statusCode, 200);
    const validBody = validVerify.json();
    assert.equal(validBody.valid, true);
    assert.equal(validBody.checks.length, 7);
    assert.ok(validBody.checks.every((c: { passed: boolean }) => c.passed));
    assert.deepEqual(validBody.disclosedClaims, {
      incomeThreshold: 25000,
      currency: "INR",
      qualifies: true,
    });
    assert.equal("employerName" in validBody.disclosedClaims, false);

    // 2. REPLAYED NONCE (same valid presentation re-submitted)
    const replayVerify = await app.inject({
      method: "POST",
      url: "/verify",
      payload: { presentation: validPresentation, expectedNonce: validNonce, expectedAud: aud },
    });
    assert.equal(replayVerify.statusCode, 200);
    const replayBody = replayVerify.json();
    assert.equal(replayBody.valid, false);
    assert.equal(replayBody.checks[6].name, "nonce_replay");
    assert.equal(replayBody.checks[6].passed, false);
    assert.equal(replayBody.checks[6].rule, "nonce_already_used");
    assert.deepEqual(replayBody.disclosedClaims, {});

    // 3. MODIFIED CLAIM (tampered disclosure fails at sd_jwt_signature)
    const parts = validPresentation.split("~");
    const decodedDisc = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as [
      string,
      string,
      unknown,
    ];
    parts[1] = base64urlEncode(
      Buffer.from(JSON.stringify([decodedDisc[0], decodedDisc[1], 999999]), "utf8"),
    );
    const tamperedVerify = await app.inject({
      method: "POST",
      url: "/verify",
      payload: { presentation: parts.join("~"), expectedNonce: "nonce-tamper", expectedAud: aud },
    });
    assert.equal(tamperedVerify.json().valid, false);
    assert.equal(tamperedVerify.json().checks[0].name, "sd_jwt_signature");
    assert.equal(tamperedVerify.json().checks[0].passed, false);
    assert.equal(tamperedVerify.json().checks[0].rule, "signature_invalid");

    // 4. MISSING KEY-BINDING
    const noKbPresentation = await createPresentation({
      sdJwt,
      holderKeyPair: holder.keyPair,
      discloseKeys: { incomeThreshold: true, qualifies: true },
      includeKb: false,
    });
    const noKbVerify = await app.inject({
      method: "POST",
      url: "/verify",
      payload: { presentation: noKbPresentation, expectedNonce: "nonce-nokb", expectedAud: aud },
    });
    assert.equal(noKbVerify.json().valid, false);
    assert.equal(noKbVerify.json().checks[4].name, "key_binding");
    assert.equal(noKbVerify.json().checks[4].passed, false);
    assert.equal(noKbVerify.json().checks[4].rule, "key_binding_invalid");
    assert.deepEqual(noKbVerify.json().disclosedClaims, {});

    // 5. WRONG AUDIENCE
    const wrongAudNonce = "nonce-wrong-aud";
    const wrongAudPresentation = await createPresentation({
      sdJwt,
      holderKeyPair: holder.keyPair,
      discloseKeys: { incomeThreshold: true, qualifies: true },
      nonce: wrongAudNonce,
      aud: "did:web:other-lender.sanad.demo",
    });
    const wrongAudVerify = await app.inject({
      method: "POST",
      url: "/verify",
      payload: { presentation: wrongAudPresentation, expectedNonce: wrongAudNonce, expectedAud: aud },
    });
    assert.equal(wrongAudVerify.json().valid, false);
    assert.equal(wrongAudVerify.json().checks[5].name, "nonce_and_aud");
    assert.equal(wrongAudVerify.json().checks[5].passed, false);
    assert.equal(wrongAudVerify.json().checks[5].rule, "audience_mismatch");
    assert.deepEqual(wrongAudVerify.json().disclosedClaims, {});

    // 6. EXPIRED CREDENTIAL (imran-sheikh KYC)
    const expiredIssue = await app.inject({
      method: "POST",
      url: "/issue/kyc",
      payload: {
        subjectDid: holder.did,
        subjectJwk: holder.jwk,
        profileId: "imran-sheikh",
      },
    });
    assert.equal(expiredIssue.statusCode, 201);
    const expiredNonce = "nonce-expired";
    const expiredPresentation = await createPresentation({
      sdJwt: expiredIssue.json().sdJwt,
      holderKeyPair: holder.keyPair,
      discloseKeys: { kycStatus: true, ageOver21: true },
      nonce: expiredNonce,
      aud,
    });
    const expiredVerify = await app.inject({
      method: "POST",
      url: "/verify",
      payload: { presentation: expiredPresentation, expectedNonce: expiredNonce, expectedAud: aud },
    });
    assert.equal(expiredVerify.json().valid, false);
    assert.equal(expiredVerify.json().checks[2].name, "expiry");
    assert.equal(expiredVerify.json().checks[2].passed, false);
    assert.equal(expiredVerify.json().checks[2].rule, "credential_expired");

    // 7. REVOKED CREDENTIAL (POST /revoke flips bit + updates registry statusRoot)
    const revokeRes = await app.inject({
      method: "POST",
      url: "/revoke",
      payload: {
        issuer: "gig",
        listId: "1",
        index: status.status_list.idx,
      },
    });
    assert.equal(revokeRes.statusCode, 200);
    assert.equal(revokeRes.json().status, "revoked");
    const gig = store.getBySlug("gig")!;
    assert.equal(await registry.getStatusRoot(gig.keyPair.ethAddress), revokeRes.json().listHash);

    const revokedNonce = "nonce-revoked";
    const revokedPresentation = await createPresentation({
      sdJwt,
      holderKeyPair: holder.keyPair,
      discloseKeys: { incomeThreshold: true, qualifies: true },
      nonce: revokedNonce,
      aud,
    });
    const revokedVerify = await app.inject({
      method: "POST",
      url: "/verify",
      payload: { presentation: revokedPresentation, expectedNonce: revokedNonce, expectedAud: aud },
    });
    assert.equal(revokedVerify.json().valid, false);
    assert.equal(revokedVerify.json().checks[3].name, "status_list");
    assert.equal(revokedVerify.json().checks[3].passed, false);
    assert.equal(revokedVerify.json().checks[3].rule, "credential_revoked");

    // 8. DEACTIVATED ISSUER (setIssuerActive false)
    registry.setIssuerActive(gig.keyPair.ethAddress, false);
    const deactivatedVerify = await app.inject({
      method: "POST",
      url: "/verify",
      payload: { presentation: revokedPresentation, expectedNonce: "nonce-deact", expectedAud: aud },
    });
    assert.equal(deactivatedVerify.json().valid, false);
    assert.equal(deactivatedVerify.json().checks[1].name, "issuer_registry");
    assert.equal(deactivatedVerify.json().checks[1].passed, false);
    assert.equal(deactivatedVerify.json().checks[1].rule, "issuer_not_in_registry");

    // 9. UNREGISTERED ISSUER (valid did:web signature, not in SanadTrustRegistry)
    const rogueKey = generateSecp256k1KeyPair();
    const rogueDid = "did:web:rogue.sanad.demo";
    externalIssuers.set(rogueDid, rogueKey);
    const rogueInstance = new SdJwtInstance({
      signer: createEs256kSigner(rogueKey.privateKey),
      signAlg: "ES256K",
      hasher: sha256Hasher,
      hashAlg: "sha-256",
      saltGenerator: randomSaltGenerator,
      kbSigner: createEs256kSigner(holder.keyPair.privateKey),
      kbSignAlg: "ES256K",
    });
    const now = Math.floor(Date.now() / 1000);
    const rogueSdJwt = await rogueInstance.issue(
      {
        iss: rogueDid,
        sub: holder.did,
        iat: now,
        exp: now + 3600,
        vct: "GigIncomeCredential",
        cnf: { jwk: holder.jwk },
        qualifies: true,
      },
      { _sd: ["qualifies"] },
      { header: { typ: "dc+sd-jwt", kid: `${rogueDid}#key-1` } },
    );
    const roguePresentation = await rogueInstance.present(
      rogueSdJwt,
      { qualifies: true },
      { kb: { payload: { iat: now, aud, nonce: "nonce-rogue" } } },
    );
    const rogueVerify = await app.inject({
      method: "POST",
      url: "/verify",
      payload: { presentation: roguePresentation, expectedNonce: "nonce-rogue", expectedAud: aud },
    });
    assert.equal(rogueVerify.json().valid, false);
    assert.equal(rogueVerify.json().checks[1].name, "issuer_registry");
    assert.equal(rogueVerify.json().checks[1].passed, false);
    assert.equal(rogueVerify.json().checks[1].rule, "issuer_not_in_registry");

    // 10. Directory joins registry status on GET /issuers and returns metadata-only GET /issuers/:id/issued
    const issuersRes = await app.inject({ method: "GET", url: "/issuers" });
    assert.equal(issuersRes.statusCode, 200);
    const gigMeta = issuersRes.json().issuers.find((i: { slug: string }) => i.slug === "gig");
    assert.equal(gigMeta.registryStatus, "inactive");
    const kycMeta = issuersRes.json().issuers.find((i: { slug: string }) => i.slug === "kyc");
    assert.equal(kycMeta.registryStatus, "active");

    const issuedRes = await app.inject({ method: "GET", url: "/issuers/issuer-gig/issued" });
    assert.equal(issuedRes.statusCode, 200);
    const firstIssued = issuedRes.json().issued[0];
    assert.ok(firstIssued.credentialId);
    assert.ok(firstIssued.subjectAlias);
    assert.equal(firstIssued.status, "revoked");
    assert.equal("claims" in firstIssued, false);
    assert.equal("sdJwt" in firstIssued, false);

    const subjectsRes = await app.inject({ method: "GET", url: "/issuer/subjects" });
    assert.equal(subjectsRes.statusCode, 200);
    assert.equal(subjectsRes.json().subjects.length, 5);

    // 11. Standard error shape on invalid JSON
    const badJsonRes = await app.inject({
      method: "POST",
      url: "/verify",
      headers: { "content-type": "application/json" },
      payload: "{bad-json",
    });
    assert.equal(badJsonRes.statusCode, 400);
    assert.equal(badJsonRes.json().code, "invalid_request");
    assert.ok(typeof badJsonRes.json().message === "string");
  } finally {
    await app.close();
  }
});

test("enforces per-IP rate limiting and CORS allowlist", async () => {
  const { app } = createCredentialApp({ logger: false, rateLimitMax: 2 });
  try {
    const ok1 = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "http://localhost:3000" },
    });
    assert.equal(ok1.statusCode, 200);
    assert.equal(ok1.headers["access-control-allow-origin"], "http://localhost:3000");

    const ok2 = await app.inject({ method: "GET", url: "/health" });
    assert.equal(ok2.statusCode, 200);

    const limited = await app.inject({ method: "GET", url: "/health" });
    assert.equal(limited.statusCode, 429);
    assert.equal(limited.json().code, "rate_limit_exceeded");
  } finally {
    await app.close();
  }
});

test("failed registry status-root update rolls back the revoked status bit", async () => {
  const { app, store, registry } = createHarness();
  try {
    registry.updateStatusRoot = async () => {
      throw new Error("registry unavailable");
    };

    const revokeRes = await app.inject({
      method: "POST",
      url: "/revoke",
      payload: { issuer: "gig", index: 0 },
    });
    assert.equal(revokeRes.statusCode, 500);

    const gig = store.getBySlug("gig")!;
    const statusRes = await app.inject({ method: "GET", url: "/status/gig/1" });
    const decoded = verifyAndDecodeStatusListJwt(statusRes.body, gig.keyPair.publicKey);
    assert.equal(decoded.getBit(0), 0);
  } finally {
    await app.close();
  }
});
