import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { IssuerStore } from "../issuers/store.js";
import type { TrustRegistryClient } from "../registry/client.js";

const revokeRequestSchema = z.union([
  z
    .object({
      issuer: z.string().min(1),
      listId: z.string().min(1).default("1"),
      index: z.number().int().nonnegative().refine(Number.isSafeInteger, "index must be a safe integer"),
    })
    .strict(),
  z
    .object({
      credentialId: z.string().min(1),
      listId: z.string().min(1).default("1"),
    })
    .strict(),
]);

async function withIssuerStatusLock<T>(
    locks: Map<string, Promise<void>>,
    issuerKey: string,
    operation: () => Promise<T>,
): Promise<T> {
    const previous = locks.get(issuerKey);
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    locks.set(issuerKey, current);
    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (locks.get(issuerKey) === current) {
        locks.delete(issuerKey);
      }
    }
}

export function registerStatusRoutes(
  app: FastifyInstance,
  store: IssuerStore,
  registry: TrustRegistryClient,
): void {
    const issuerStatusLocks = new Map<string, Promise<void>>();
  app.get<{ Params: { issuer: string; listId: string } }>(
    "/status/:issuer/:listId",
    async (request, reply) => {
      const found = store.getStatusList(request.params.issuer, request.params.listId);
      if (!found) {
        return reply.code(404).send({
          code: "status_list_not_found",
          message: `Unknown status list '${request.params.issuer}/${request.params.listId}'.`,
        });
      }

      const jwt = store.signStatusListJwt(found.issuer, request.params.listId);
      reply.type("application/statuslist+jwt");
      return jwt;
    },
  );

  app.post("/revoke", async (request, reply) => {
    const parsed = revokeRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        code: "invalid_request",
        message: parsed.error.issues.map((issue) => issue.message).join("; "),
      });
    }

    let issuerKey: string;
    let index: number;
    const listId = parsed.data.listId;

    if ("credentialId" in parsed.data) {
      const meta = store.findIssuedByCredentialId(parsed.data.credentialId);
      if (!meta) {
        return reply.code(404).send({
          code: "credential_not_found",
          message: `Unknown credentialId '${parsed.data.credentialId}'.`,
        });
      }
      issuerKey = meta.issuerSlug;
      index = meta.statusIndex;
    } else {
      issuerKey = parsed.data.issuer;
      index = parsed.data.index;
    }

    const found = store.getStatusList(issuerKey, listId);
    if (!found) {
      return reply.code(404).send({
        code: "status_list_not_found",
        message: `Unknown status list '${issuerKey}/${listId}'.`,
      });
    }

    const issuerAddress = found.issuer.keyPair.ethAddress;
    return withIssuerStatusLock(issuerStatusLocks, issuerAddress.toLowerCase(), async () => {
      const previousBit = found.list.getBit(index) as 0 | 1;
      found.list.setBit(index, 1);

      let statusListJwt: string;
      let listHash: string;
      let tx: { txHash?: string };
      try {
        statusListJwt = store.signStatusListJwt(found.issuer, listId);
        listHash = found.list.computeListHash();
        tx = await registry.updateStatusRoot(issuerAddress, listHash);
      } catch (error) {
        found.list.setBit(index, previousBit);
        throw error;
      }

      store.markRevoked(found.issuer.id, index);

      return reply.code(200).send({
        status: "revoked",
        issuer: found.issuer.slug,
        issuerDid: found.issuer.did,
        listId,
        index,
        listHash,
        statusListJwt,
        ...(tx.txHash ? { txHash: tx.txHash } : {}),
      });
    });
  });
}
