import { gunzipSync, gzipSync } from "node:zlib";
import { keccak256 } from "ethers";
import {
  base64UrlToUint8Array,
  createEs256kSigner,
  createEs256kVerifier,
  uint8ArrayToBase64Url,
} from "../crypto/secp256k1.js";

export interface StatusListJwtPayload {
  iss: string;
  sub: string;
  iat: number;
  ttl: number;
  status_list: {
    bits: 1;
    lst: string;
  };
}

export interface DecodedStatusList {
  header: { alg: string; typ: string; kid?: string };
  payload: StatusListJwtPayload;
  listHash: string;
  totalBits: number;
  getBit: (index: number) => number;
}

export const DEFAULT_STATUS_LIST_BITS = 256;

export class BitstringStatusList {
  private bytes: Uint8Array;

  constructor(sizeBits: number = DEFAULT_STATUS_LIST_BITS) {
    const byteLen = Math.ceil(sizeBits / 8);
    this.bytes = new Uint8Array(byteLen);
  }

  get totalBits(): number {
    return this.bytes.length * 8;
  }

  private ensureCapacity(index: number): void {
    if (!Number.isSafeInteger(index) || index < 0) {
      throw new Error(`Invalid status list index: ${index}`);
    }
    const neededBytes = Math.floor(index / 8) + 1;
    if (neededBytes > this.bytes.length) {
      const expanded = new Uint8Array(neededBytes);
      expanded.set(this.bytes);
      this.bytes = expanded;
    }
  }

  getBit(index: number): number {
    if (!Number.isSafeInteger(index) || index < 0 || index >= this.totalBits) {
      return 0;
    }
    const byteIdx = Math.floor(index / 8);
    const bitOffset = index % 8;
    return (this.bytes[byteIdx] >> bitOffset) & 1;
  }

  setBit(index: number, value: 0 | 1): void {
    this.ensureCapacity(index);
    const byteIdx = Math.floor(index / 8);
    const bitOffset = index % 8;
    if (value === 1) {
      this.bytes[byteIdx] |= 1 << bitOffset;
    } else {
      this.bytes[byteIdx] &= ~(1 << bitOffset);
    }
  }

  revokedIndices(): number[] {
    const indices: number[] = [];
    for (let i = 0; i < this.totalBits; i++) {
      if (this.getBit(i) === 1) indices.push(i);
    }
    return indices;
  }

  compressBytes(): Uint8Array {
    return new Uint8Array(gzipSync(this.bytes));
  }

  encodeLst(): string {
    return uint8ArrayToBase64Url(this.compressBytes());
  }

  computeListHash(): string {
    return keccak256(this.compressBytes());
  }

  signJwt(params: {
    issuerDid: string;
    kid: string;
    uri: string;
    privateKey: Uint8Array;
    iat?: number;
    ttl?: number;
  }): string {
    const header = {
      alg: "ES256K",
      typ: "statuslist+jwt",
      kid: params.kid,
    };
    const payload: StatusListJwtPayload = {
      iss: params.issuerDid,
      sub: params.uri,
      iat: params.iat ?? Math.floor(Date.now() / 1000),
      ttl: params.ttl ?? 300,
      status_list: {
        bits: 1,
        lst: this.encodeLst(),
      },
    };
    const encodedHeader = uint8ArrayToBase64Url(Buffer.from(JSON.stringify(header), "utf8"));
    const encodedPayload = uint8ArrayToBase64Url(Buffer.from(JSON.stringify(payload), "utf8"));
    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const signature = createEs256kSigner(params.privateKey)(signingInput);
    return `${signingInput}.${signature}`;
  }
}

export function verifyAndDecodeStatusListJwt(
  jwt: string,
  issuerPublicKey: Uint8Array,
): DecodedStatusList {
  const parts = jwt.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed status list JWT.");
  }
  const [encodedHeader, encodedPayload, signature] = parts;
  const header = JSON.parse(Buffer.from(encodedHeader, "base64url").toString("utf8")) as {
    alg?: string;
    typ?: string;
    kid?: string;
  };

  if (header.alg !== "ES256K" || header.typ !== "statuslist+jwt") {
    throw new Error("Invalid status list JWT header; expected ES256K and statuslist+jwt.");
  }

  const verify = createEs256kVerifier(issuerPublicKey);
  if (!verify(`${encodedHeader}.${encodedPayload}`, signature)) {
    throw new Error("Invalid status list JWT signature.");
  }

  const payload = JSON.parse(
    Buffer.from(encodedPayload, "base64url").toString("utf8"),
  ) as StatusListJwtPayload;

  if (!payload?.status_list || payload.status_list.bits !== 1 || !payload.status_list.lst) {
    throw new Error("Status list JWT missing status_list payload.");
  }

  const compressed = base64UrlToUint8Array(payload.status_list.lst);
  const listHash = keccak256(compressed);
  const rawBytes = new Uint8Array(gunzipSync(compressed));

  return {
    header: { alg: header.alg, typ: header.typ, kid: header.kid },
    payload,
    listHash,
    totalBits: rawBytes.length * 8,
    getBit: (index: number) => {
      if (!Number.isInteger(index) || index < 0 || index >= rawBytes.length * 8) {
        return 0;
      }
      const byteIdx = Math.floor(index / 8);
      const bitOffset = index % 8;
      return (rawBytes[byteIdx] >> bitOffset) & 1;
    },
  };
}
