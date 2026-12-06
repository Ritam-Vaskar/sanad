import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getSyntheticProfile, listSyntheticProfiles } from "../data/profiles.js";
import type { IssuerStore } from "../issuers/store.js";
import type { TrustRegistryClient } from "../registry/client.js";

const idParamSchema = z.object({ id: z.string().min(1) });

export function registerDirectoryRoutes(
  app: FastifyInstance,
  store: IssuerStore,
  registry: TrustRegistryClient,
): void {
  app.get("/profiles", async () => ({
    profiles: listSyntheticProfiles(),
  }));

  app.get("/issuer/subjects", async () => ({
    subjects: listSyntheticProfiles(),
  }));

  app.get<{ Params: { id: string } }>("/profiles/:id", async (request, reply) => {
    const parsed = idParamSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send({
        code: "invalid_request",
        message: "Profile id is required.",
      });
    }
    const profile = getSyntheticProfile(parsed.data.id);
    if (!profile) {
      return reply.code(404).send({
        code: "profile_not_found",
        message: `Unknown synthetic profile '${parsed.data.id}'.`,
      });
    }
    return {
      id: profile.id,
      name: profile.name,
      age: profile.age,
      city: profile.city,
      occupation: profile.occupation,
      kycStatus: profile.kycStatus,
      monthlyIncome: profile.monthlyIncome,
      notes: profile.notes,
    };
  });

  app.get("/issuers", async () => {
    const metadataList = store.listPublicMetadata();
    const issuers = await Promise.all(
      metadataList.map(async (meta) => {
        const reg = await registry.getIssuer(meta.address);
        const registryStatus = !reg || !reg.registered
          ? "unregistered"
          : reg.active
            ? "active"
            : "inactive";

        return {
          ...meta,
          registryStatus,
          registered: Boolean(reg?.registered),
          active: Boolean(reg?.registered && reg.active),
          statusRoot: reg?.statusRoot ?? null,
        };
      }),
    );

    return { issuers };
  });

  app.get<{ Params: { id: string } }>("/issuers/:id/issued", async (request, reply) => {
    const parsed = idParamSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(400).send({
        code: "invalid_request",
        message: "Issuer id is required.",
      });
    }
    const issuer = store.getById(parsed.data.id);
    if (!issuer) {
      return reply.code(404).send({
        code: "issuer_not_found",
        message: `Unknown issuer '${parsed.data.id}'.`,
      });
    }
    // Metadata-only log; credential claim values are never stored or returned here.
    return {
      issuerId: issuer.id,
      did: issuer.did,
      issued: store.listIssuedMetadata(issuer.id),
    };
  });
}
