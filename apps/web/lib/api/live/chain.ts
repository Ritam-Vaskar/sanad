/**
 * Live implementation — chain group.
 * Calls the core service or chain indexer at NEXT_PUBLIC_CORE_URL.
 */

import type { ChainEvent } from '@/types'
import type { ChainApi, PublicMandate, PublicReceipt } from '../types'
import type { HttpClient } from '../http'
import { activityListResponseSchema, chainEventListResponseSchema, publicMandateListResponseSchema } from '@/lib/schemas'

export function createLiveChainApi(http: HttpClient): ChainApi {
  return {
    /** GET /chain/events (NEEDS BACKEND — chain indexer or RPC) */
    async getChainEvents(filter?) {
      return http.get<ChainEvent[]>('/chain/events', {
        query: {
          ...(filter?.type ? { type: filter.type } : {}),
          ...(filter?.limit ? { limit: filter.limit } : {}),
        },
        schema: chainEventListResponseSchema,
      })
    },

    async recordMockChainEvent() {
      throw new Error('NEEDS BACKEND: synthetic chain events cannot be appended while the chain group is live.')
    },

    /** NEEDS BACKEND: replace with EthersChainReader mandate event decoding. */
    async getPublicMandates() {
      return http.get<PublicMandate[]>('/chain/mandates', { schema: publicMandateListResponseSchema })
    },

    /** GET /chain/receipts (NEEDS BACKEND; public identifiers only) */
    async getPublicReceipts() {
      return http.get<PublicReceipt[]>('/chain/receipts', { schema: activityListResponseSchema })
    },
  }
}

