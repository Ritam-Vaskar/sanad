import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { resolveDidKey } from "../crypto/did.js";
import type { IssuerStore } from "../issuers/store.js";

export function registerDidRoutes(app: FastifyInstance, store: IssuerStore): void {
  const handleIssuerDid = async (
    request: FastifyRequest<{ Params: { issuer: string } }>,
    reply: FastifyReply,
  ) => {
    const issuer = store.getBySlug(request.params.issuer);
    if (!issuer) {
      return reply.code(404).send({
        code: "issuer_not_found",
        message: `Unknown issuer path '${request.params.issuer}'.`,
      });
    }
    reply.type("application/did+json");
    return issuer.didDocument;
  };

  app.get<{ Params: { issuer: string } }>("/:issuer/.well-known/did.json", handleIssuerDid);
  app.get<{ Params: { issuer: string } }>("/:issuer/did.json", handleIssuerDid);

  app.get("/.well-known/did.json", async (_request, reply) => {
    reply.type("application/json");
    return {
      issuers: store.listPublicMetadata().map((issuer) => ({
        slug: issuer.slug,
        did: issuer.did,
        didDocumentUrl: issuer.didDocumentUrl,
      })),
    };
  });

  app.get<{ Params: { did: string } }>("/did/resolve/:did", async (request, reply) => {
    const did = decodeURIComponent(request.params.did);
    if (did.startsWith("did:key:")) {
      try {
        reply.type("application/did+json");
        return resolveDidKey(did);
      } catch (error) {
        return reply.code(400).send({
          code: "invalid_did",
          message: error instanceof Error ? error.message : "Invalid did:key identifier.",
        });
      }
    }

    if (did.startsWith("did:web:")) {
      const issuer = store.listPublicMetadata().find((item) => item.did === did);
      if (issuer) {
        const record = store.getBySlug(issuer.slug);
        if (record) {
          reply.type("application/did+json");
          return record.didDocument;
        }
      }
    }

    return reply.code(404).send({
      code: "did_not_found",
      message: `Unable to resolve DID '${did}'.`,
    });
  });
}
