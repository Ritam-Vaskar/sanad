import bs58 from "bs58";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import {
  jwkToCompressedPublicKey,
  publicKeyToJwk,
  type Secp256k1PublicJwk,
} from "./secp256k1.js";

// Unsigned LEB128 varint encoding of multicodec 0xe7 (secp256k1-pub)
const SECP256K1_MULTICODEC_PREFIX = new Uint8Array([0xe7, 0x01]);

export interface DidVerificationMethod {
  id: string;
  type: "JsonWebKey2020";
  controller: string;
  publicKeyJwk: Secp256k1PublicJwk;
}

export interface DidDocument {
  "@context": string[];
  id: string;
  verificationMethod: DidVerificationMethod[];
  authentication: string[];
  assertionMethod: string[];
}

export function publicKeyToDidKey(publicKey: Uint8Array): string {
  const compressed = secp256k1.Point.fromBytes(publicKey).toBytes(true);
  const multicodecBytes = new Uint8Array(SECP256K1_MULTICODEC_PREFIX.length + compressed.length);
  multicodecBytes.set(SECP256K1_MULTICODEC_PREFIX, 0);
  multicodecBytes.set(compressed, SECP256K1_MULTICODEC_PREFIX.length);
  return `did:key:z${bs58.encode(multicodecBytes)}`;
}

export function jwkToDidKey(jwk: Secp256k1PublicJwk): string {
  return publicKeyToDidKey(jwkToCompressedPublicKey(jwk));
}

export function didKeyToPublicKey(did: string): Uint8Array {
  if (!did.startsWith("did:key:z")) {
    throw new Error("Unsupported did:key format; expected base58btc multibase ('z') prefix.");
  }
  const encoded = did.slice("did:key:z".length);
  if (!encoded) {
    throw new Error("Empty did:key multibase payload.");
  }
  const decoded = bs58.decode(encoded);
  if (
    decoded.length !== SECP256K1_MULTICODEC_PREFIX.length + 33 ||
    decoded[0] !== SECP256K1_MULTICODEC_PREFIX[0] ||
    decoded[1] !== SECP256K1_MULTICODEC_PREFIX[1]
  ) {
    throw new Error("Invalid did:key multicodec; expected secp256k1 (0xe7) 33-byte compressed key.");
  }
  const rawPubKey = decoded.subarray(SECP256K1_MULTICODEC_PREFIX.length);
  // Validates that the bytes represent a valid point on secp256k1.
  return secp256k1.Point.fromBytes(rawPubKey).toBytes(true);
}

export function didKeyToJwk(did: string): Secp256k1PublicJwk {
  return publicKeyToJwk(didKeyToPublicKey(did));
}

export function verifyDidKeyMatchesJwk(did: string, jwk: Secp256k1PublicJwk): boolean {
  try {
    const fromDid = didKeyToPublicKey(did);
    const fromJwk = jwkToCompressedPublicKey(jwk);
    return Buffer.from(fromDid).equals(Buffer.from(fromJwk));
  } catch {
    return false;
  }
}

export function buildDidDocument(did: string, jwk: Secp256k1PublicJwk): DidDocument {
  const keyId = `${did}#key-1`;
  return {
    "@context": [
      "https://www.w3.org/ns/did/v1",
      "https://w3id.org/security/suites/jws-2020/v1",
    ],
    id: did,
    verificationMethod: [
      {
        id: keyId,
        type: "JsonWebKey2020",
        controller: did,
        publicKeyJwk: jwk,
      },
    ],
    authentication: [keyId],
    assertionMethod: [keyId],
  };
}

export function resolveDidKey(did: string): DidDocument {
  const jwk = didKeyToJwk(did);
  const keyId = `${did}#${did.slice("did:key:".length)}`;
  return {
    "@context": [
      "https://www.w3.org/ns/did/v1",
      "https://w3id.org/security/suites/jws-2020/v1",
    ],
    id: did,
    verificationMethod: [
      {
        id: keyId,
        type: "JsonWebKey2020",
        controller: did,
        publicKeyJwk: jwk,
      },
    ],
    authentication: [keyId],
    assertionMethod: [keyId],
  };
}
