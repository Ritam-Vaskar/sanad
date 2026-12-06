import type { DisclosureFrame } from "@sd-jwt/core";
import type { SdJwtVcPayload } from "@sd-jwt/sd-jwt-vc";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { verifyDidKeyMatchesJwk } from "../crypto/did.js";
import {
  INCOME_THRESHOLD_INR,
  getSyntheticProfile,
  type SyntheticBorrowerProfile,
} from "../data/profiles.js";
import type { CredentialType, IssuerSlug, IssuerStore } from "../issuers/store.js";

const secp256k1JwkSchema = z
  .object({
    kty: z.literal("EC"),
    crv: z.literal("secp256k1"),
    x: z.string().min(1),
    y: z.string().min(1),
    alg: z.literal("ES256K").optional(),
  })
  .strict();

const issueRequestSchema = z
  .object({
    subjectDid: z.string().min(1),
    subjectJwk: secp256k1JwkSchema,
    profileId: z.string().min(1),
  })
  .strict();

interface ClaimPlan {
  claims: Record<string, unknown>;
  disclosableKeys: string[];
  ttlSeconds: number;
}

const DEFAULT_CREDENTIAL_TTL_SECONDS = 90 * 24 * 60 * 60;

function buildClaimPlan(
  kind: "kyc" | "income" | "cashflow",
  profile: SyntheticBorrowerProfile,
): ClaimPlan | { error: { status: number; code: string; message: string; rule?: string } } {
  if (kind === "kyc") {
    return {
      claims: {
        kycStatus: profile.kycStatus,
        ageOver21: profile.age >= 21,
        verificationLevel: profile.verificationLevel,
      },
      disclosableKeys: ["kycStatus", "ageOver21", "verificationLevel"],
      ttlSeconds: profile.kycTtlSeconds,
    };
  }

  if (kind === "income") {
    if (profile.monthlyIncome < INCOME_THRESHOLD_INR) {
      return {
        error: {
          status: 422,
          code: "ineligible_income",
          message: `Verified income is below the ${INCOME_THRESHOLD_INR} INR threshold. The issuer cannot sign this claim.`,
          rule: "income_threshold_not_met",
        },
      };
    }

    return {
      claims: {
        incomeThreshold: INCOME_THRESHOLD_INR,
        currency: "INR",
        qualifies: true,
        consecutiveMonths: profile.consecutiveMonths,
        employerName: profile.employerName,
        platformName: profile.platformName,
      },
      disclosableKeys: [
        "incomeThreshold",
        "currency",
        "qualifies",
        "consecutiveMonths",
        "employerName",
        "platformName",
      ],
      ttlSeconds: DEFAULT_CREDENTIAL_TTL_SECONDS,
    };
  }

  return {
    claims: {
      analysisPeriodMonths: profile.analysisPeriodMonths,
      incomeBandMin: profile.incomeBandMin,
      incomeBandMax: profile.incomeBandMax,
      activeIncomeMonths: profile.activeIncomeMonths,
      incomeConsistency: profile.incomeConsistency,
      existingMonthlyObligations: profile.existingMonthlyObligations,
      highRiskIndicators: profile.highRiskIndicators,
      averageMonthlyInflows: profile.averageMonthlyInflows,
    },
    disclosableKeys: [
      "analysisPeriodMonths",
      "incomeBandMin",
      "incomeBandMax",
      "activeIncomeMonths",
      "incomeConsistency",
      "existingMonthlyObligations",
      "highRiskIndicators",
      "averageMonthlyInflows",
    ],
    ttlSeconds: DEFAULT_CREDENTIAL_TTL_SECONDS,
  };
}

const ROUTE_TO_ISSUER: Record<"kyc" | "income" | "cashflow", { slug: IssuerSlug; type: CredentialType }> = {
  kyc: { slug: "kyc", type: "KycCredential" },
  income: { slug: "gig", type: "GigIncomeCredential" },
  cashflow: { slug: "aa", type: "CashFlowCredential" },
};

export function registerIssueRoutes(app: FastifyInstance, store: IssuerStore): void {
  for (const kind of ["kyc", "income", "cashflow"] as const) {
    app.post(`/issue/${kind}`, async (request, reply) => {
      const parsed = issueRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          code: "invalid_request",
          message: parsed.error.issues.map((issue) => issue.message).join("; "),
        });
      }

      const { subjectDid, subjectJwk, profileId } = parsed.data;
      if (!verifyDidKeyMatchesJwk(subjectDid, subjectJwk)) {
        return reply.code(400).send({
          code: "invalid_subject_binding",
          message: "subjectDid must be a valid secp256k1 did:key matching subjectJwk.",
        });
      }

      const profile = getSyntheticProfile(profileId);
      if (!profile) {
        return reply.code(404).send({
          code: "profile_not_found",
          message: `Unknown synthetic profile '${profileId}'.`,
        });
      }

      const plan = buildClaimPlan(kind, profile);
      if ("error" in plan) {
        return reply.code(plan.error.status).send({
          code: plan.error.code,
          message: plan.error.message,
          ...(plan.error.rule ? { rule: plan.error.rule } : {}),
        });
      }

      const target = ROUTE_TO_ISSUER[kind];
      const issuer = store.getBySlug(target.slug);
      if (!issuer) {
        return reply.code(500).send({
          code: "issuer_unavailable",
          message: `Issuer '${target.slug}' is not initialized.`,
        });
      }

      const iat = Math.floor(Date.now() / 1000);
      const exp = iat + plan.ttlSeconds;
      const statusIndex = issuer.nextStatusIndex();
      const statusUri = `${store.baseUrl}/status/${issuer.slug}/1`;

      const payload: SdJwtVcPayload = {
        iss: issuer.did,
        sub: subjectDid,
        iat,
        exp,
        vct: target.type,
        cnf: { jwk: subjectJwk },
        status: {
          status_list: {
            idx: statusIndex,
            uri: statusUri,
          },
        },
        ...plan.claims,
      };

      const disclosureFrame = {
        _sd: plan.disclosableKeys,
      } as unknown as DisclosureFrame<SdJwtVcPayload>;

      const sdJwt = await issuer.sdJwt.issue(payload, disclosureFrame, {
        header: { kid: `${issuer.did}#key-1` },
      });

      const metadata = store.recordIssuance({
        type: target.type,
        issuerId: issuer.id,
        issuerSlug: issuer.slug,
        subjectAlias: `Borrower #${String(statusIndex + 1).padStart(4, "0")}`,
        statusIndex,
        issuedAt: new Date(iat * 1000).toISOString(),
        validUntil: new Date(exp * 1000).toISOString(),
      });

      return reply.code(201).send({
        credentialId: metadata.credentialId,
        sdJwt,
        type: target.type,
        issuerDid: issuer.did,
        subjectDid,
        iat,
        exp,
        status: payload.status,
        disclosableKeys: plan.disclosableKeys,
      });
    });
  }
}
