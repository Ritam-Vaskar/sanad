/**
 * Live implementation — runs group.
 * Calls the core service at NEXT_PUBLIC_CORE_URL.
 * SSE for /runs/:id/events is handled by the RunEventsSource seam (lib/runs);
 * startRun here initiates the run and returns the initial state.
 */

import type { AgentRun, Offer } from '@/types'
import type { RunsApi } from '../types'
import type { SignedAcceptance } from '@/lib/protocol/types'
import type { HttpClient } from '../http'
import {
  agentRunResponseSchema,
  acceptOfferResponseSchema,
  offerListResponseSchema,
  mutationResponseSchema,
  signedAcceptanceSchema,
} from '@/lib/schemas'

export function createLiveRunsApi(http: HttpClient): RunsApi {
  return {
    /** POST /runs (NEEDS BACKEND — start a run from a mandate) */
    async startRun(mandateId) {
      return http.post<AgentRun>('/runs', { mandateId }, {
        schema: agentRunResponseSchema.unwrap(),
      })
    },

    async subscribeRun(runId) {
      return http.get<AgentRun | null>(`/runs/${runId}`, {
        schema: agentRunResponseSchema,
      })
    },

    async getRunEvents() {
      throw new Error('NEEDS BACKEND: live timeline events are streamed by useRunEvents; no mock snapshot is available.')
    },

    async recordRunEvent() {
      throw new Error('NEEDS BACKEND: live run events are persisted by the core service, not by the browser.')
    },

    async acceptOffer(runId, offerId, signedAcceptance: SignedAcceptance) {
      return http.post<{ runId: string; offerId: string; accepted: true; txHash?: string }>(
        `/runs/${runId}/accept`,
        { offerId, signedAcceptance: signedAcceptanceSchema.parse(signedAcceptance) },
        { schema: acceptOfferResponseSchema },
      )
    },

    /** GET /runs/:id/offers (NEEDS BACKEND) */
    async getOffers(runId) {
      return http.get<Offer[]>(`/runs/${runId}/offers`, {
        schema: offerListResponseSchema,
      })
    },

    /** NEEDS BACKEND: live run state is owned by run events, not client-side updates. */
    async setRunStatus(runId, status) {
      await http.post(`/runs/${encodeURIComponent(runId)}/status`, { status }, { schema: mutationResponseSchema })
    },
  }
}

