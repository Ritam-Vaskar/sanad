/**
 * Live implementation — admin group.
 * Calls the core service at NEXT_PUBLIC_CORE_URL.
 */

import type { AttackScenario, AuditEntry, Issuer } from '@/types'
import type { AdminApi, AdminOverview, AuditVerifyResult } from '../types'
import type { HttpClient } from '../http'
import {
  adminOverviewResponseSchema,
  issuerListResponseSchema,
  auditLogResponseSchema,
  auditVerifyResponseSchema,
  attackScenarioListResponseSchema,
  mutationResponseSchema,
} from '@/lib/schemas'

export function createLiveAdminApi(http: HttpClient): AdminApi {
  return {
    /** GET /admin/overview (NEEDS BACKEND) */
    async getAdminOverview() {
      return http.get<AdminOverview>('/admin/overview', {
        schema: adminOverviewResponseSchema,
      })
    },

    /** GET /issuers (NEEDS BACKEND) */
    async getIssuers() {
      return http.get<Issuer[]>('/issuers', {
        schema: issuerListResponseSchema,
      })
    },

    async getAuditLog() {
      return http.get<AuditEntry[]>('/audit', {
        schema: auditLogResponseSchema,
      })
    },

    async verifyAuditChain() {
      return http.get<AuditVerifyResult>('/audit/verify', {
        schema: auditVerifyResponseSchema,
      })
    },

    /** GET /lab/attack-scenarios (NEEDS BACKEND) */
    async getAttackScenarios() {
      return http.get<AttackScenario[]>('/lab/attack-scenarios', {
        schema: attackScenarioListResponseSchema,
      })
    },

    async approveRegistration(id, kind) {
      await http.post(`/admin/queue/${encodeURIComponent(id)}/approve`, { kind }, { schema: mutationResponseSchema })
    },

    async rejectRegistration(id, kind, reason) {
      await http.post(`/admin/queue/${encodeURIComponent(id)}/reject`, { kind, reason }, { schema: mutationResponseSchema })
    },

    async setIssuerActive(id, active) {
      await http.post(`/admin/issuers/${encodeURIComponent(id)}/active`, { active }, { schema: mutationResponseSchema })
    },

    async setLenderActive(id, active) {
      await http.post(`/admin/lenders/${encodeURIComponent(id)}/active`, { active }, { schema: mutationResponseSchema })
    },

    async rotateIssuerKey(id) {
      await http.post(`/admin/issuers/${encodeURIComponent(id)}/rotate-key`, {}, { schema: mutationResponseSchema })
    },

    async setAuditTampering() {
      throw new Error('NEEDS BACKEND: audit tampering is a local demo fixture and cannot be applied to live audit data.')
    },
  }
}

