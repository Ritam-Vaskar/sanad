import { randomUUID } from "node:crypto";
import { SdJwtVcInstance } from "@sd-jwt/sd-jwt-vc";
import { keccak256 } from "ethers";
import { buildDidDocument, type DidDocument } from "../crypto/did.js";
import {
  createEs256kSigner,
  createEs256kVerifier,
  deriveKeyPairFromSeed,
  randomSaltGenerator,
  sha256Hasher,
  type Secp256k1KeyPair,
} from "../crypto/secp256k1.js";
import { BitstringStatusList } from "../status/list.js";

export type IssuerSlug = "kyc" | "gig" | "aa";
export type CredentialType = "KycCredential" | "GigIncomeCredential" | "CashFlowCredential";

export interface IssuedCredentialMetadata {
  credentialId: string;
  type: CredentialType;
  issuerId: string;
  issuerSlug: IssuerSlug;
  subjectAlias: string;
  statusIndex: number;
  status: "active" | "revoked";
  issuedAt: string;
  validUntil: string;
}

export interface IssuerRecord {
  slug: IssuerSlug;
  id: string;
  name: string;
  did: string;
  credentialType: CredentialType;
  schemaHash: string;
  keyPair: Secp256k1KeyPair;
  didDocument: DidDocument;
  sdJwt: SdJwtVcInstance;
  statusLists: Map<string, BitstringStatusList>;
  nextStatusIndex: () => number;
}

const ISSUER_DEFINITIONS: Record<
  IssuerSlug,
  { id: string; name: string; defaultSubdomain: string; credentialType: CredentialType }
> = {
  kyc: {
    id: "issuer-kyc",
    name: "Sanad KYC Demo Authority",
    defaultSubdomain: "kyc.sanad.demo",
    credentialType: "KycCredential",
  },
  gig: {
    id: "issuer-gig",
    name: "Demo Gig Platform",
    defaultSubdomain: "gig.sanad.demo",
    credentialType: "GigIncomeCredential",
  },
  aa: {
    id: "issuer-aa",
    name: "Demo Financial Information Provider",
    defaultSubdomain: "aa.sanad.demo",
    credentialType: "CashFlowCredential",
  },
};

/**
 * Parses development-only issuer seeds from ISSUER_SEEDS.
 * In production, private signing keys must be managed by a hardware-backed KMS
 * rather than derived from environment seeds.
 */
function parseIssuerSeeds(rawSeeds: string | undefined, nodeEnv: string | undefined): Record<IssuerSlug, string> {
  const trimmed = rawSeeds?.trim();
  if (!trimmed) {
    if (nodeEnv === "production") {
      throw new Error("ISSUER_SEEDS must be set when NODE_ENV=production.");
    }
    return {
      kyc: "sanad-dev-seed-kyc-v1",
      gig: "sanad-dev-seed-gig-v1",
      aa: "sanad-dev-seed-aa-v1",
    };
  }

  if (trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed) as Partial<Record<IssuerSlug, string>>;
    return {
      kyc: parsed.kyc || `${trimmed}:kyc`,
      gig: parsed.gig || `${trimmed}:gig`,
      aa: parsed.aa || `${trimmed}:aa`,
    };
  }

  const bySlug: Partial<Record<IssuerSlug, string>> = {};
  for (const segment of trimmed.split(",")) {
    const colonIdx = segment.indexOf(":");
    if (colonIdx !== -1) {
      const slug = segment.slice(0, colonIdx).trim() as IssuerSlug;
      const value = segment.slice(colonIdx + 1).trim();
      if ((slug === "kyc" || slug === "gig" || slug === "aa") && value) {
        bySlug[slug] = value;
      }
    }
  }

  return {
    kyc: bySlug.kyc ?? `${trimmed}:kyc`,
    gig: bySlug.gig ?? `${trimmed}:gig`,
    aa: bySlug.aa ?? `${trimmed}:aa`,
  };
}

export class IssuerStore {
  private readonly issuers = new Map<IssuerSlug, IssuerRecord>();
  private readonly issuedLog: IssuedCredentialMetadata[] = [];
  readonly baseUrl: string;

  constructor(options?: { issuerSeeds?: string; baseUrl?: string; nodeEnv?: string }) {
    this.baseUrl = (options?.baseUrl ?? process.env.CREDENTIAL_BASE_URL ?? "http://localhost:4000").replace(/\/+$/, "");
    const seeds = parseIssuerSeeds(options?.issuerSeeds ?? process.env.ISSUER_SEEDS, options?.nodeEnv ?? process.env.NODE_ENV);

    for (const slug of ["kyc", "gig", "aa"] as const) {
      const def = ISSUER_DEFINITIONS[slug];
      const keyPair = deriveKeyPairFromSeed(seeds[slug]);
      const did = `did:web:${def.defaultSubdomain}`;
      const didDocument = buildDidDocument(did, keyPair.jwk);
      let statusCounter = 0;

      const sdJwt = new SdJwtVcInstance({
        signer: createEs256kSigner(keyPair.privateKey),
        signAlg: "ES256K",
        verifier: createEs256kVerifier(keyPair.publicKey),
        hasher: sha256Hasher,
        hashAlg: "sha-256",
        saltGenerator: randomSaltGenerator,
      });

      const statusLists = new Map<string, BitstringStatusList>([["1", new BitstringStatusList()]]);

      this.issuers.set(slug, {
        slug,
        id: def.id,
        name: def.name,
        did,
        credentialType: def.credentialType,
        schemaHash: keccak256(Buffer.from(def.credentialType, "utf8")),
        keyPair,
        didDocument,
        sdJwt,
        statusLists,
        nextStatusIndex: () => statusCounter++,
      });
    }
  }

  getBySlug(slug: string): IssuerRecord | undefined {
    if (slug !== "kyc" && slug !== "gig" && slug !== "aa") return undefined;
    return this.issuers.get(slug);
  }

  getById(id: string): IssuerRecord | undefined {
    for (const issuer of this.issuers.values()) {
      if (issuer.id === id || issuer.slug === id) {
        return issuer;
      }
    }
    return undefined;
  }

  listPublicMetadata() {
    return Array.from(this.issuers.values()).map((issuer) => ({
      id: issuer.id,
      slug: issuer.slug,
      name: issuer.name,
      did: issuer.did,
      address: issuer.keyPair.ethAddress,
      keyHash: issuer.keyPair.keyHash,
      schemaHash: issuer.schemaHash,
      schemas: [issuer.credentialType],
      didDocumentUrl: `${this.baseUrl}/${issuer.slug}/.well-known/did.json`,
      statusListUrl: `${this.baseUrl}/status/${issuer.slug}/1`,
    }));
  }

  getByDid(did: string): IssuerRecord | undefined {
    for (const issuer of this.issuers.values()) {
      if (issuer.did === did) return issuer;
    }
    return undefined;
  }

  getStatusList(issuerIdOrSlug: string, listId = "1"): { issuer: IssuerRecord; list: BitstringStatusList } | undefined {
    const issuer = this.getById(issuerIdOrSlug);
    if (!issuer) return undefined;
    const list = issuer.statusLists.get(listId);
    if (!list) return undefined;
    return { issuer, list };
  }

  signStatusListJwt(issuer: IssuerRecord, listId = "1", nowSeconds?: number): string {
    const list = issuer.statusLists.get(listId);
    if (!list) {
      throw new Error(`Unknown status list '${listId}' for issuer '${issuer.slug}'.`);
    }
    const uri = `${this.baseUrl}/status/${issuer.slug}/${listId}`;
    return list.signJwt({
      issuerDid: issuer.did,
      kid: `${issuer.did}#key-1`,
      uri,
      privateKey: issuer.keyPair.privateKey,
      iat: nowSeconds,
    });
  }

  findIssuedByCredentialId(credentialId: string): IssuedCredentialMetadata | undefined {
    return this.issuedLog.find((item) => item.credentialId === credentialId);
  }

  markRevoked(issuerId: string, statusIndex: number): void {
    for (const entry of this.issuedLog) {
      if (entry.issuerId === issuerId && entry.statusIndex === statusIndex) {
        entry.status = "revoked";
      }
    }
  }

  recordIssuance(entry: Omit<IssuedCredentialMetadata, "credentialId" | "status">): IssuedCredentialMetadata {
    const record: IssuedCredentialMetadata = {
      credentialId: `cred_${randomUUID()}`,
      status: "active",
      ...entry,
    };
    this.issuedLog.push(record);
    return record;
  }

  listIssuedMetadata(issuerIdOrSlug?: string): IssuedCredentialMetadata[] {
    if (!issuerIdOrSlug) return [...this.issuedLog];
    const issuer = this.getById(issuerIdOrSlug);
    if (!issuer) return [];
    return this.issuedLog.filter((item) => item.issuerId === issuer.id);
  }
}
