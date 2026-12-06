import {
  decodeSdJwt,
  getSdAlgAndPayload,
  splitSdJwt,
  unpack,
  type DecodedSdJwt,
} from "@sd-jwt/core";
import { ZeroHash } from "ethers";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { DidDocument } from "../crypto/did.js";
import {
  computeEthAddress,
  computeKeyHash,
  createEs256kVerifier,
  jwkToCompressedPublicKey,
  sha256Bytes,
  sha256Hasher,
  uint8ArrayToBase64Url,
  type Secp256k1PublicJwk,
} from "../crypto/secp256k1.js";
import type { IssuerStore } from "../issuers/store.js";
import type { NonceStore } from "../nonce/store.js";
import type { TrustRegistryClient } from "../registry/client.js";
import { verifyAndDecodeStatusListJwt } from "../status/list.js";

const verifyRequestSchema = z
  .object({
    presentation: z.string().min(1),
    expectedNonce: z.string().min(1),
    expectedAud: z.string().min(1),
  })
  .strict();

export interface VerificationCheckResult {
  name:
    | "sd_jwt_signature"
    | "issuer_registry"
    | "expiry"
    | "status_list"
    | "key_binding"
    | "nonce_and_aud"
    | "nonce_replay";
  rule: string;
  passed: boolean;
  reason: string;
}

export type DidWebResolver = (did: string) => Promise<DidDocument | null>;
export type StatusListFetcher = (uri: string) => Promise<string | null>;

export interface VerifyDependencies {
  store: IssuerStore;
  registry: TrustRegistryClient;
  nonceStore: NonceStore;
  resolveDidWeb?: DidWebResolver;
  fetchStatusList?: StatusListFetcher;
  nonceTtlSeconds?: number;
  nowSeconds?: () => number;
}

const STANDARD_CHECK_DEFS: Array<{ name: VerificationCheckResult["name"]; rule: string }> = [
  { name: "sd_jwt_signature", rule: "signature_invalid" },
  { name: "issuer_registry", rule: "issuer_not_in_registry" },
  { name: "expiry", rule: "credential_expired" },
  { name: "status_list", rule: "credential_revoked" },
  { name: "key_binding", rule: "key_binding_invalid" },
  { name: "nonce_and_aud", rule: "audience_mismatch" },
  { name: "nonce_replay", rule: "nonce_already_used" },
];

const RESERVED_PAYLOAD_KEYS = new Set([
  "iss",
  "sub",
  "iat",
  "exp",
  "nbf",
  "aud",
  "jti",
  "cnf",
  "vct",
  "vct#integrity",
  "status",
  "_sd",
  "_sd_alg",
]);

function extractDisclosedClaims(unpacked: Record<string, unknown>): Record<string, unknown> {
  const claims: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(unpacked)) {
    if (!RESERVED_PAYLOAD_KEYS.has(key)) {
      claims[key] = value;
    }
  }
  return claims;
}

function didWebToHttpsUrl(did: string): string {
  // did:web:host.example or did:web:host.example:path
  const parts = did.slice("did:web:".length).split(":");
  const host = decodeURIComponent(parts[0]);
  if (parts.length === 1) {
    return `https://${host}/.well-known/did.json`;
  }
  return `https://${host}/${parts.slice(1).join("/")}/did.json`;
}

export function registerVerifyRoutes(app: FastifyInstance, deps: VerifyDependencies): void {
  const nonceTtlSeconds = deps.nonceTtlSeconds ?? 300;
  const nowSeconds = deps.nowSeconds ?? (() => Math.floor(Date.now() / 1000));

  const defaultResolveDidWeb: DidWebResolver = async (did: string) => {
    const local = deps.store.getByDid(did);
    if (local) return local.didDocument;
    if (deps.resolveDidWeb) return deps.resolveDidWeb(did);
    try {
      const res = await fetch(didWebToHttpsUrl(did), { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return null;
      return (await res.json()) as DidDocument;
    } catch {
      return null;
    }
  };

  const defaultFetchStatusList: StatusListFetcher = async (uri: string) => {
    if (deps.fetchStatusList) return deps.fetchStatusList(uri);
    const localPrefix = `${deps.store.baseUrl}/status/`;
    if (uri.startsWith(localPrefix)) {
      const rest = uri.slice(localPrefix.length).split("/");
      if (rest.length === 2) {
        const found = deps.store.getStatusList(rest[0], rest[1]);
        if (found) {
          return deps.store.signStatusListJwt(found.issuer, rest[1], nowSeconds());
        }
      }
    }
    try {
      const res = await fetch(uri, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return null;
      return await res.text();
    } catch {
      return null;
    }
  };

  app.post("/verify", async (request, reply) => {
    const parsedBody = verifyRequestSchema.safeParse(request.body);
    if (!parsedBody.success) {
      return reply.code(400).send({
        code: "invalid_request",
        message: parsedBody.error.issues.map((issue) => issue.message).join("; "),
      });
    }

    const { presentation, expectedNonce, expectedAud } = parsedBody.data;
    const checks: VerificationCheckResult[] = [];

    const skipRemaining = (reason: string) => {
      for (const def of STANDARD_CHECK_DEFS.slice(checks.length)) {
        checks.push({
          name: def.name,
          rule: def.rule,
          passed: false,
          reason,
        });
      }
    };

    // 1. SD-JWT signature + disclosure integrity
    let decoded: DecodedSdJwt;
    let jwtPart: string;
    let issuerPublicKey: Uint8Array;
    let docKeyHash: string;
    let issuerEthAddress: string;
    let issuerDid: string;
    let unpackedClaims: Record<string, unknown>;

    try {
      const split = splitSdJwt(presentation);
      jwtPart = split.jwt;
      decoded = await decodeSdJwt(presentation, sha256Hasher);

      if (decoded.jwt.header.typ !== "dc+sd-jwt" || decoded.jwt.header.alg !== "ES256K") {
        throw new Error("Unsupported SD-JWT header; expected typ=dc+sd-jwt and alg=ES256K.");
      }
      if (typeof decoded.jwt.payload.iss !== "string" || !decoded.jwt.payload.iss.startsWith("did:web:")) {
        throw new Error("Missing or invalid did:web issuer.");
      }
      issuerDid = decoded.jwt.payload.iss;

      const didDoc = await defaultResolveDidWeb(issuerDid);
      const kid = decoded.jwt.header.kid;
      const verificationMethod = didDoc?.verificationMethod?.find((method) =>
        typeof kid === "string" ? method.id === kid : kid === undefined,
      );
      const jwk = verificationMethod?.publicKeyJwk as Secp256k1PublicJwk | undefined;
      if (
        !didDoc ||
        didDoc.id !== issuerDid ||
        !verificationMethod ||
        verificationMethod.controller !== issuerDid ||
        !jwk
      ) {
        throw new Error(`Unable to resolve did:web document for '${issuerDid}'.`);
      }

      issuerPublicKey = jwkToCompressedPublicKey(jwk);
      docKeyHash = computeKeyHash(issuerPublicKey);
      issuerEthAddress = computeEthAddress(issuerPublicKey);

      const [hdr, pay, sig] = jwtPart.split(".");
      if (!hdr || !pay || !sig) {
        throw new Error("Malformed issuer JWT.");
      }
      const sigValid = createEs256kVerifier(issuerPublicKey)(`${hdr}.${pay}`, sig);
      if (!sigValid) {
        throw new Error("Issuer ES256K signature verification failed.");
      }

      const { _sd_alg } = getSdAlgAndPayload(decoded.jwt.payload);
      if (_sd_alg.toLowerCase() !== "sha-256") {
        throw new Error(`Unsupported _sd_alg '${_sd_alg}'.`);
      }

      const { unpackedObj, disclosureKeymap } = await unpack(
        decoded.jwt.payload,
        decoded.disclosures,
        sha256Hasher,
      );
      if (Object.keys(disclosureKeymap).length !== decoded.disclosures.length) {
        throw new Error("One or more disclosures do not match any digest in the signed payload.");
      }
      unpackedClaims = extractDisclosedClaims(unpackedObj as Record<string, unknown>);

      checks.push({
        name: "sd_jwt_signature",
        rule: "signature_invalid",
        passed: true,
        reason: "SD-JWT ES256K signature and disclosure digests verified.",
      });
    } catch (error) {
      checks.push({
        name: "sd_jwt_signature",
        rule: "signature_invalid",
        passed: false,
        reason: error instanceof Error ? error.message : "SD-JWT signature verification failed.",
      });
      skipRemaining("Skipped due to failed SD-JWT signature check.");
      return reply.code(200).send({ valid: false, checks, disclosedClaims: {} });
    }

    // 2. Issuer active in SanadTrustRegistry and key hash matches did:web document
    let registryOnChainRoot = ZeroHash;
    try {
      const regIssuer = await deps.registry.getIssuer(issuerEthAddress);
      if (!regIssuer || !regIssuer.registered) {
        throw new Error(`Issuer '${issuerDid}' (${issuerEthAddress}) is not registered in SanadTrustRegistry.`);
      }
      if (!regIssuer.active) {
        throw new Error(`Issuer '${issuerDid}' is deactivated in SanadTrustRegistry.`);
      }
      if (regIssuer.keyHash.toLowerCase() !== docKeyHash.toLowerCase()) {
        throw new Error("Registry keyHash does not match the did:web verification key.");
      }
      if (regIssuer.did !== issuerDid) {
        throw new Error("Registry DID does not match credential issuer.");
      }
      registryOnChainRoot = regIssuer.statusRoot;
      checks.push({
        name: "issuer_registry",
        rule: "issuer_not_in_registry",
        passed: true,
        reason: "Issuer is active in SanadTrustRegistry and keyHash matches did:web document.",
      });
    } catch (error) {
      checks.push({
        name: "issuer_registry",
        rule: "issuer_not_in_registry",
        passed: false,
        reason: error instanceof Error ? error.message : "Issuer registry check failed.",
      });
      skipRemaining("Skipped due to failed issuer registry check.");
      return reply.code(200).send({ valid: false, checks, disclosedClaims: {} });
    }

    // 3. Expiry
    const now = nowSeconds();
    const exp = decoded.jwt.payload.exp;
    const nbf = decoded.jwt.payload.nbf;
    if (typeof exp !== "number" || now >= exp || (typeof nbf === "number" && now < nbf)) {
      checks.push({
        name: "expiry",
        rule: "credential_expired",
        passed: false,
        reason:
          typeof exp !== "number"
            ? "Credential is missing exp claim."
            : typeof nbf === "number" && now < nbf
              ? "Credential is not yet valid."
              : "Credential has expired.",
      });
      skipRemaining("Skipped due to expired credential.");
      return reply.code(200).send({ valid: false, checks, disclosedClaims: {} });
    }
    checks.push({
      name: "expiry",
      rule: "credential_expired",
      passed: true,
      reason: "Credential is within its validity window.",
    });

    // 4. Status bit (and list hash equals on-chain root when available)
    try {
      const statusRef = decoded.jwt.payload.status as
        | { status_list?: { idx?: unknown; uri?: unknown } }
        | undefined;
      const idx = statusRef?.status_list?.idx;
      const uri = statusRef?.status_list?.uri;
      if (typeof idx !== "number" || !Number.isSafeInteger(idx) || idx < 0 || typeof uri !== "string" || !uri) {
        throw new Error("Credential is missing a valid status_list reference.");
      }

      const statusListJwt = await defaultFetchStatusList(uri);
      if (!statusListJwt) {
        throw new Error(`Unable to fetch status list from '${uri}'.`);
      }

      const decodedStatus = verifyAndDecodeStatusListJwt(statusListJwt, issuerPublicKey);
      if (decodedStatus.payload.iss !== issuerDid || decodedStatus.payload.sub !== uri) {
        throw new Error("Status list issuer or subject does not match the credential status reference.");
      }
      if (
        registryOnChainRoot !== ZeroHash &&
        decodedStatus.listHash.toLowerCase() !== registryOnChainRoot.toLowerCase()
      ) {
        throw new Error("Status list hash does not match the on-chain SanadTrustRegistry statusRoot.");
      }

      if (idx >= decodedStatus.totalBits) {
        throw new Error(`Credential status index ${idx} is outside the status list.`);
      }
      if (decodedStatus.getBit(idx) !== 0) {
        throw new Error(`Credential at status index ${idx} is revoked.`);
      }

      checks.push({
        name: "status_list",
        rule: "credential_revoked",
        passed: true,
        reason: "Credential status bit is active (not revoked) and status list verified.",
      });
    } catch (error) {
      checks.push({
        name: "status_list",
        rule: "credential_revoked",
        passed: false,
        reason: error instanceof Error ? error.message : "Status list check failed.",
      });
      skipRemaining("Skipped due to failed status list check.");
      return reply.code(200).send({ valid: false, checks, disclosedClaims: {} });
    }

    // 5. Key-binding JWT signature by cnf key
    let kbPayload: Record<string, unknown>;
    try {
      if (!decoded.kbJwt) {
        throw new Error("Missing key-binding JWT.");
      }
      const kbParts = splitSdJwt(presentation);
      if (!kbParts.kbJwt) {
        throw new Error("Missing key-binding JWT.");
      }
      const lastTildeIdx = presentation.lastIndexOf("~");
      const presentationForSdHash = presentation.slice(0, lastTildeIdx + 1);
      const expectedSdHash = uint8ArrayToBase64Url(sha256Bytes(presentationForSdHash));

      const [kbHdrRaw, kbPayRaw, kbSigRaw] = kbParts.kbJwt.split(".");
      if (!kbHdrRaw || !kbPayRaw || !kbSigRaw) {
        throw new Error("Malformed key-binding JWT.");
      }
      if (decoded.kbJwt.header.typ !== "kb+jwt" || decoded.kbJwt.header.alg !== "ES256K") {
        throw new Error("Invalid key-binding JWT header; expected typ=kb+jwt and alg=ES256K.");
      }

      const cnf = decoded.jwt.payload.cnf as { jwk?: Secp256k1PublicJwk } | undefined;
      if (!cnf?.jwk) {
        throw new Error("Credential is missing cnf.jwk holder confirmation key.");
      }
      const holderPubKey = jwkToCompressedPublicKey(cnf.jwk);
      const kbSigValid = createEs256kVerifier(holderPubKey)(`${kbHdrRaw}.${kbPayRaw}`, kbSigRaw);
      if (!kbSigValid) {
        throw new Error("Key-binding JWT signature does not match cnf key.");
      }

      kbPayload = decoded.kbJwt.payload;
      if (kbPayload.sd_hash !== expectedSdHash) {
        throw new Error("Key-binding JWT sd_hash does not match the presentation.");
      }

      checks.push({
        name: "key_binding",
        rule: "key_binding_invalid",
        passed: true,
        reason: "Key-binding JWT verified against holder cnf key and sd_hash.",
      });
    } catch (error) {
      checks.push({
        name: "key_binding",
        rule: "key_binding_invalid",
        passed: false,
        reason: error instanceof Error ? error.message : "Key-binding verification failed.",
      });
      skipRemaining("Skipped due to failed key-binding check.");
      return reply.code(200).send({ valid: false, checks, disclosedClaims: {} });
    }

    // 6. Nonce and aud match
    if (kbPayload.aud !== expectedAud) {
      checks.push({
        name: "nonce_and_aud",
        rule: "audience_mismatch",
        passed: false,
        reason: `Expected audience '${expectedAud}', received '${String(kbPayload.aud ?? "")}'.`,
      });
      skipRemaining("Skipped due to audience mismatch.");
      return reply.code(200).send({ valid: false, checks, disclosedClaims: {} });
    }
    if (kbPayload.nonce !== expectedNonce) {
      checks.push({
        name: "nonce_and_aud",
        rule: "key_binding_invalid",
        passed: false,
        reason: `Expected nonce '${expectedNonce}', received '${String(kbPayload.nonce ?? "")}'.`,
      });
      skipRemaining("Skipped due to nonce mismatch.");
      return reply.code(200).send({ valid: false, checks, disclosedClaims: {} });
    }
    checks.push({
      name: "nonce_and_aud",
      rule: "audience_mismatch",
      passed: true,
      reason: "Key-binding nonce and audience match expected request values.",
    });

    // 7. Nonce unused (Redis SETNX with TTL, reject replay)
    const claimed = await deps.nonceStore.claimNonce(expectedNonce, expectedAud, nonceTtlSeconds);
    if (!claimed) {
      checks.push({
        name: "nonce_replay",
        rule: "nonce_already_used",
        passed: false,
        reason: `Nonce '${expectedNonce}' has already been used for audience '${expectedAud}'.`,
      });
      return reply.code(200).send({ valid: false, checks, disclosedClaims: {} });
    }
    checks.push({
      name: "nonce_replay",
      rule: "nonce_already_used",
      passed: true,
      reason: "Presentation nonce claimed for single-use.",
    });

    return reply.code(200).send({
      valid: true,
      checks,
      disclosedClaims: unpackedClaims,
      issuer: issuerDid,
      subject: typeof decoded.jwt.payload.sub === "string" ? decoded.jwt.payload.sub : undefined,
      vct: typeof decoded.jwt.payload.vct === "string" ? decoded.jwt.payload.vct : undefined,
    });
  });
}
