import assert from "node:assert/strict";
import { after, test } from "node:test";
import { SdJwtInstance, base64urlEncode } from "@sd-jwt/core";
import { createCredentialApp } from "../src/app.js";
import { publicKeyToDidKey } from "../src/crypto/did.js";
import {
  createEs256kVerifier,
  generateSecp256k1KeyPair,
  sha256Hasher,
} from "../src/crypto/secp256k1.js";
import { IssuerStore } from "../src/issuers/store.js";

const { app, store } = createCredentialApp({ logger: false });

after(async () => {
  await app.close();
});

function createHolder() {
  const keyPair = generateSecp256k1KeyPair();
  return {
    did: publicKeyToDidKey(keyPair.publicKey),
    jwk: keyPair.jwk,
  };
}

function createCoreVerifier(publicKey: Uint8Array) {
  return new SdJwtInstance({
    verifier: createEs256kVerifier(publicKey),
    hasher: sha256Hasher,
    hashAlg: "sha-256",
  });
}

test("issues and verifies KYC, Income, and CashFlow SD-JWT VCs with selective disclosures", async () => {
  const holder = createHolder();

  const cases = [
    {
      endpoint: "/issue/kyc",
      issuerSlug: "kyc" as const,
      type: "KycCredential",
      expectedClaims: {
        kycStatus: "verified",
        ageOver21: true,
        verificationLevel: "Aadhaar + selfie",
      },
      expectedDisclosable: ["kycStatus", "ageOver21", "verificationLevel"],
    },
    {
      endpoint: "/issue/income",
      issuerSlug: "gig" as const,
      type: "GigIncomeCredential",
      expectedClaims: {
        incomeThreshold: 25000,
        currency: "INR",
        qualifies: true,
        consecutiveMonths: 6,
        employerName: "Demo Gig Platform Pvt Ltd",
        platformName: "Demo Gig Platform",
      },
      expectedDisclosable: [
        "incomeThreshold",
        "currency",
        "qualifies",
        "consecutiveMonths",
        "employerName",
        "platformName",
      ],
    },
    {
      endpoint: "/issue/cashflow",
      issuerSlug: "aa" as const,
      type: "CashFlowCredential",
      expectedClaims: {
        analysisPeriodMonths: 6,
        incomeBandMin: 25000,
        incomeBandMax: 35000,
        activeIncomeMonths: 6,
        incomeConsistency: 0.92,
        existingMonthlyObligations: 0,
        highRiskIndicators: [],
        averageMonthlyInflows: 32400,
      },
      expectedDisclosable: [
        "analysisPeriodMonths",
        "incomeBandMin",
        "incomeBandMax",
        "activeIncomeMonths",
        "incomeConsistency",
        "existingMonthlyObligations",
        "highRiskIndicators",
        "averageMonthlyInflows",
      ],
    },
  ];

  for (const item of cases) {
    const res = await app.inject({
      method: "POST",
      url: item.endpoint,
      payload: {
        subjectDid: holder.did,
        subjectJwk: holder.jwk,
        profileId: "rahul-das",
      },
    });

    assert.equal(res.statusCode, 201);
    const body = res.json();
    assert.equal(body.type, item.type);
    assert.equal(body.issuerDid, `did:web:${item.issuerSlug}.sanad.demo`);
    assert.equal(body.subjectDid, holder.did);

    const issuer = store.getBySlug(item.issuerSlug);
    assert.ok(issuer);

    const decoded = await issuer.sdJwt.decode(body.sdJwt);
    assert.equal(decoded.jwt.header.alg, "ES256K");
    assert.equal(decoded.jwt.header.typ, "dc+sd-jwt");
    assert.equal(decoded.jwt.payload.iss, issuer.did);
    assert.equal(decoded.jwt.payload.sub, holder.did);
    assert.ok(typeof decoded.jwt.payload.iat === "number");
    assert.ok(typeof decoded.jwt.payload.exp === "number");
    assert.deepEqual(decoded.jwt.payload.cnf, { jwk: holder.jwk });
    assert.equal(
      (decoded.jwt.payload.status as { status_list: { uri: string; idx: number } }).status_list.uri,
      `http://localhost:4000/status/${item.issuerSlug}/1`,
    );

    // Selectively disclosable claims must not appear in plaintext JWT payload
    for (const key of item.expectedDisclosable) {
      assert.equal(key in decoded.jwt.payload, false, `${key} should be selectively disclosable`);
    }

    const disclosureKeys = decoded.disclosures.map((d) => d.key).sort();
    assert.deepEqual(disclosureKeys, [...item.expectedDisclosable].sort());

    // Validate SD-JWT VC header/typ/signature + unpack & verify disclosures
    await issuer.sdJwt.validate(body.sdJwt);
    const verifier = createCoreVerifier(issuer.keyPair.publicKey);
    const verified = await verifier.verify(body.sdJwt);
    for (const [k, v] of Object.entries(item.expectedClaims)) {
      assert.deepEqual(verified.payload[k], v);
    }
  }
});

test("changing any claim or JWT payload breaks signature verification", async () => {
  const holder = createHolder();
  const res = await app.inject({
    method: "POST",
    url: "/issue/income",
    payload: {
      subjectDid: holder.did,
      subjectJwk: holder.jwk,
      profileId: "rahul-das",
    },
  });
  assert.equal(res.statusCode, 201);
  const { sdJwt } = res.json() as { sdJwt: string };

  const issuer = store.getBySlug("gig")!;
  const verifier = createCoreVerifier(issuer.keyPair.publicKey);

  // Sanity check: unmodified SD-JWT verifies cleanly
  await verifier.verify(sdJwt);

  const parts = sdJwt.split("~");
  const [jwtPart, ...rest] = parts;
  const disclosures = rest.slice(0, -1);
  assert.ok(disclosures.length > 0);

  // 1) Tamper a selectively disclosed claim
  const firstDecoded = JSON.parse(Buffer.from(disclosures[0], "base64url").toString("utf8")) as [
    string,
    string,
    unknown,
  ];
  const tamperedDisclosure = base64urlEncode(
    Buffer.from(JSON.stringify([firstDecoded[0], firstDecoded[1], "TAMPERED_VALUE"]), "utf8"),
  );
  const tamperedDisclosureSdJwt = [jwtPart, tamperedDisclosure, ...disclosures.slice(1), ""].join("~");
  await assert.rejects(() => verifier.verify(tamperedDisclosureSdJwt));

  // 2) Tamper the signed JWT payload directly (e.g. extend exp)
  const [hdr, pay, sig] = jwtPart.split(".");
  const parsedPayload = JSON.parse(Buffer.from(pay, "base64url").toString("utf8")) as Record<string, unknown>;
  parsedPayload.exp = Number(parsedPayload.exp) + 999999;
  const tamperedPay = base64urlEncode(Buffer.from(JSON.stringify(parsedPayload), "utf8"));
  const tamperedJwtSdJwt = [`${hdr}.${tamperedPay}.${sig}`, ...rest].join("~");
  await assert.rejects(() => verifier.verify(tamperedJwtSdJwt));
  await assert.rejects(() => issuer.sdJwt.validate(tamperedJwtSdJwt));
});

test("enforces synthetic borrower eligibility and rejects borrower-chosen values", async () => {
  const holder = createHolder();

  // Priya (19000 INR) fails income eligibility
  const priyaRes = await app.inject({
    method: "POST",
    url: "/issue/income",
    payload: {
      subjectDid: holder.did,
      subjectJwk: holder.jwk,
      profileId: "priya-nair",
    },
  });
  assert.equal(priyaRes.statusCode, 422);
  assert.equal(priyaRes.json().code, "ineligible_income");

  // Imran has expired KYC (exp in past; fails verification, claims show expired)
  const imranRes = await app.inject({
    method: "POST",
    url: "/issue/kyc",
    payload: {
      subjectDid: holder.did,
      subjectJwk: holder.jwk,
      profileId: "imran-sheikh",
    },
  });
  assert.equal(imranRes.statusCode, 201);
  const kycIssuer = store.getBySlug("kyc")!;
  const kycVerifier = createCoreVerifier(kycIssuer.keyPair.publicKey);
  await assert.rejects(() => kycVerifier.verify(imranRes.json().sdJwt), { code: "JWT_EXPIRED" });
  const imranClaims = await kycIssuer.sdJwt.getClaims(imranRes.json().sdJwt);
  assert.equal(imranClaims.kycStatus, "expired");
  assert.ok((imranClaims.exp as number) < (imranClaims.iat as number));

  // Kavita has high-risk cashflow indicators
  const kavitaRes = await app.inject({
    method: "POST",
    url: "/issue/cashflow",
    payload: {
      subjectDid: holder.did,
      subjectJwk: holder.jwk,
      profileId: "kavita-rao",
    },
  });
  assert.equal(kavitaRes.statusCode, 201);
  const aaIssuer = store.getBySlug("aa")!;
  const aaVerifier = createCoreVerifier(aaIssuer.keyPair.publicKey);
  const kavitaVerified = await aaVerifier.verify(kavitaRes.json().sdJwt);
  assert.deepEqual(kavitaVerified.payload.highRiskIndicators, ["frequent_overdrafts", "high_bounce_ratio"]);

  // Suresh (41000 INR) qualifies cleanly
  const sureshRes = await app.inject({
    method: "POST",
    url: "/issue/income",
    payload: {
      subjectDid: holder.did,
      subjectJwk: holder.jwk,
      profileId: "suresh-patil",
    },
  });
  assert.equal(sureshRes.statusCode, 201);
  const gigIssuer = store.getBySlug("gig")!;
  const gigVerifier = createCoreVerifier(gigIssuer.keyPair.publicKey);
  const sureshVerified = await gigVerifier.verify(sureshRes.json().sdJwt);
  assert.equal(sureshVerified.payload.qualifies, true);

  // Borrower cannot supply custom claim overrides
  const overrideRes = await app.inject({
    method: "POST",
    url: "/issue/income",
    payload: {
      subjectDid: holder.did,
      subjectJwk: holder.jwk,
      profileId: "priya-nair",
      qualifies: true,
    },
  });
  assert.equal(overrideRes.statusCode, 400);

  // Mismatched subjectDid and subjectJwk must be rejected
  const otherHolder = createHolder();
  const mismatchRes = await app.inject({
    method: "POST",
    url: "/issue/kyc",
    payload: {
      subjectDid: holder.did,
      subjectJwk: otherHolder.jwk,
      profileId: "rahul-das",
    },
  });
  assert.equal(mismatchRes.statusCode, 400);
  assert.equal(mismatchRes.json().code, "invalid_subject_binding");
});

test("requires ISSUER_SEEDS in production and exposes metadata-only logs", async () => {
  assert.throws(() => new IssuerStore({ nodeEnv: "production", issuerSeeds: "" }));

  const profilesRes = await app.inject({ method: "GET", url: "/profiles" });
  assert.equal(profilesRes.statusCode, 200);
  assert.equal(profilesRes.json().profiles.length, 5);

  const issuedRes = await app.inject({ method: "GET", url: "/issuers/issuer-gig/issued" });
  assert.equal(issuedRes.statusCode, 200);
  for (const entry of issuedRes.json().issued) {
    assert.equal("claims" in entry, false);
    assert.equal("sdJwt" in entry, false);
  }
});
