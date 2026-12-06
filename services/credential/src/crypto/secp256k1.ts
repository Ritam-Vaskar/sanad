import { createHash, randomBytes } from "node:crypto";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { computeAddress, hexlify } from "ethers";

export function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export function base64UrlToUint8Array(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

export interface Secp256k1PublicJwk {
  kty: "EC";
  crv: "secp256k1";
  x: string;
  y: string;
  alg?: "ES256K";
}

export interface Secp256k1KeyPair {
  privateKey: Uint8Array;
  publicKey: Uint8Array; // 33-byte compressed
  jwk: Secp256k1PublicJwk;
  keyHash: string;
  ethAddress: string;
}

export function sha256Bytes(input: Uint8Array | string): Uint8Array {
  const bytes = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return new Uint8Array(createHash("sha256").update(bytes).digest());
}

export function sha256Hasher(data: string | ArrayBuffer, alg: string): Uint8Array {
  if (alg.toLowerCase() !== "sha-256") {
    throw new Error(`Unsupported hash algorithm: ${alg}`);
  }
  const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : new Uint8Array(data);
  return new Uint8Array(createHash("sha256").update(bytes).digest());
}

export function randomSaltGenerator(length: number): string {
  return randomBytes(length).toString("base64url");
}

export function publicKeyToJwk(publicKey: Uint8Array): Secp256k1PublicJwk {
  const uncompressed = secp256k1.Point.fromBytes(publicKey).toBytes(false);
  const x = uncompressed.subarray(1, 33);
  const y = uncompressed.subarray(33, 65);
  return {
    kty: "EC",
    crv: "secp256k1",
    x: uint8ArrayToBase64Url(x),
    y: uint8ArrayToBase64Url(y),
    alg: "ES256K",
  };
}

export function jwkToCompressedPublicKey(jwk: Secp256k1PublicJwk): Uint8Array {
  if (jwk.kty !== "EC" || jwk.crv !== "secp256k1") {
    throw new Error("JWK must be an EC secp256k1 key.");
  }
  const x = base64UrlToUint8Array(jwk.x);
  const y = base64UrlToUint8Array(jwk.y);
  if (x.length !== 32 || y.length !== 32) {
    throw new Error("JWK x and y coordinates must be 32 bytes.");
  }
  const uncompressed = new Uint8Array(65);
  uncompressed[0] = 0x04;
  uncompressed.set(x, 1);
  uncompressed.set(y, 33);
  return secp256k1.Point.fromBytes(uncompressed).toBytes(true);
}

export function computeKeyHash(publicKey: Uint8Array): string {
  const compressed = secp256k1.Point.fromBytes(publicKey).toBytes(true);
  return `0x${Buffer.from(sha256Bytes(compressed)).toString("hex")}`;
}

export function computeEthAddress(publicKey: Uint8Array): string {
  const uncompressed = secp256k1.Point.fromBytes(publicKey).toBytes(false);
  return computeAddress(hexlify(uncompressed));
}

export function deriveKeyPairFromSeed(seed: string): Secp256k1KeyPair {
  if (!seed.trim()) {
    throw new Error("Issuer seed must not be empty.");
  }
  let counter = 0;
  while (counter < 1024) {
    const candidate = sha256Bytes(`${seed}:${counter}`);
    if (secp256k1.utils.isValidSecretKey(candidate)) {
      const publicKey = secp256k1.getPublicKey(candidate, true);
      return {
        privateKey: candidate,
        publicKey,
        jwk: publicKeyToJwk(publicKey),
        keyHash: computeKeyHash(publicKey),
        ethAddress: computeEthAddress(publicKey),
      };
    }
    counter += 1;
  }
  throw new Error("Failed to derive a valid secp256k1 key from seed.");
}

export function generateSecp256k1KeyPair(): Secp256k1KeyPair {
  const { secretKey, publicKey } = secp256k1.keygen();
  return {
    privateKey: secretKey,
    publicKey,
    jwk: publicKeyToJwk(publicKey),
    keyHash: computeKeyHash(publicKey),
    ethAddress: computeEthAddress(publicKey),
  };
}

export function createEs256kSigner(privateKey: Uint8Array): (data: string) => string {
  return (data: string) => {
    const sig = secp256k1.sign(Buffer.from(data, "utf8"), privateKey);
    return uint8ArrayToBase64Url(sig);
  };
}

export function createEs256kVerifier(publicKey: Uint8Array): (data: string, sig: string) => boolean {
  const compressed = secp256k1.Point.fromBytes(publicKey).toBytes(true);
  return (data: string, sig: string) => {
    try {
      const sigBytes = base64UrlToUint8Array(sig);
      if (sigBytes.length !== 64) return false;
      return secp256k1.verify(sigBytes, Buffer.from(data, "utf8"), compressed);
    } catch {
      return false;
    }
  };
}
