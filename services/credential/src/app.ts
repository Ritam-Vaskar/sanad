import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { ZeroHash } from "ethers";
import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import { IssuerStore } from "./issuers/store.js";
import { InMemoryNonceStore, RedisNonceStore, type NonceStore } from "./nonce/store.js";
import {
  EthersTrustRegistryClient,
  InMemoryTrustRegistryClient,
  type TrustRegistryClient,
} from "./registry/client.js";
import { registerDidRoutes } from "./routes/did.js";
import { registerDirectoryRoutes } from "./routes/directory.js";
import { registerIssueRoutes } from "./routes/issue.js";
import { registerStatusRoutes } from "./routes/status.js";
import {
  registerVerifyRoutes,
  type DidWebResolver,
  type StatusListFetcher,
} from "./routes/verify.js";

export interface BuildAppOptions {
  issuerSeeds?: string;
  baseUrl?: string;
  nodeEnv?: string;
  logger?: boolean;
  rateLimitMax?: number;
  registry?: TrustRegistryClient;
  nonceStore?: NonceStore;
  resolveDidWeb?: DidWebResolver;
  fetchStatusList?: StatusListFetcher;
  nowSeconds?: () => number;
}

export interface AppWithStore {
  app: FastifyInstance;
  store: IssuerStore;
  registry: TrustRegistryClient;
  nonceStore: NonceStore;
}

function getAllowedOrigins(): string[] {
  const raw = process.env.CORS_ALLOWED_ORIGINS?.trim();
  if (!raw) return ["http://localhost:3000", "http://127.0.0.1:3000"];
  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function createDefaultRegistry(store: IssuerStore): TrustRegistryClient {
  const rpcUrl = process.env.RPC_URL?.trim();
  const registryAddress = process.env.REGISTRY_ADDRESS?.trim();
  if (rpcUrl && registryAddress && !/^0x0+$/.test(registryAddress)) {
    return new EthersTrustRegistryClient({
      rpcUrl,
      registryAddress,
      signerKey: process.env.RELAYER_PRIVATE_KEY?.trim() || undefined,
    });
  }

  const inMemory = new InMemoryTrustRegistryClient();
  for (const slug of ["kyc", "gig", "aa"] as const) {
    const issuer = store.getBySlug(slug);
    if (issuer) {
      inMemory.seedIssuer(issuer.keyPair.ethAddress, {
        did: issuer.did,
        keyHash: issuer.keyPair.keyHash,
        schemaHash: issuer.schemaHash,
        statusRoot: ZeroHash,
        active: true,
      });
    }
  }
  return inMemory;
}

function createDefaultNonceStore(): { nonceStore: NonceStore; ownsStore: boolean } {
  const redisUrl = process.env.REDIS_URL?.trim();
  if (redisUrl) {
    return { nonceStore: new RedisNonceStore(redisUrl), ownsStore: true };
  }
  return { nonceStore: new InMemoryNonceStore(), ownsStore: true };
}

export function createCredentialApp(options?: BuildAppOptions): AppWithStore {
  const app = Fastify({
    // Redact authorization headers and bodies so credential contents or tokens are never logged.
    logger: options?.logger === false
      ? false
      : {
          redact: ["req.headers.authorization", "req.body", "res.body"],
        },
  });
  const store = new IssuerStore({
    issuerSeeds: options?.issuerSeeds,
    baseUrl: options?.baseUrl,
    nodeEnv: options?.nodeEnv,
  });

  const registry = options?.registry ?? createDefaultRegistry(store);
  const { nonceStore, ownsStore } = options?.nonceStore
    ? { nonceStore: options.nonceStore, ownsStore: false }
    : createDefaultNonceStore();

  if (ownsStore) {
    app.addHook("onClose", async () => {
      await nonceStore.close();
    });
  }

  const allowedOrigins = getAllowedOrigins();
  app.register(cors, {
    origin: (origin, cb) => {
      // Allow non-browser / same-origin requests without Origin header, and strictly check allowlist otherwise.
      if (!origin || allowedOrigins.includes(origin)) {
        cb(null, true);
        return;
      }
      cb(new Error("Origin not allowed by CORS policy."), false);
    },
  });

  app.register(rateLimit, {
    max: options?.rateLimitMax ?? Number(process.env.RATE_LIMIT_MAX ?? 200),
    timeWindow: "1 minute",
    keyGenerator: (request) => request.ip,
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      code: "rate_limit_exceeded",
      message: `Rate limit exceeded. Retry in ${Math.ceil(context.ttl / 1000)}s.`,
    }),
  });

  app.setErrorHandler((error: FastifyError, _request, reply) => {
    const statusCode = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    const code = statusCode === 400
      ? "invalid_request"
      : statusCode === 429
        ? "rate_limit_exceeded"
        : "internal_error";
    return reply.code(statusCode).send({
      code,
      message: statusCode >= 500 ? "Unexpected credential service error." : error.message,
    });
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply.code(404).send({
      code: "not_found",
      message: "Requested route was not found.",
    });
  });

  // Register routes inside after() so @fastify/rate-limit's onRoute hook attaches to every route.
  app.after(() => {
    app.get("/health", async () => ({ status: "ok" }));

    registerDidRoutes(app, store);
    registerIssueRoutes(app, store);
    registerStatusRoutes(app, store, registry);
    registerVerifyRoutes(app, {
      store,
      registry,
      nonceStore,
      resolveDidWeb: options?.resolveDidWeb,
      fetchStatusList: options?.fetchStatusList,
      nowSeconds: options?.nowSeconds,
    });
    registerDirectoryRoutes(app, store, registry);
  });

  return { app, store, registry, nonceStore };
}

export function buildApp(options?: BuildAppOptions): FastifyInstance {
  return createCredentialApp(options).app;
}
