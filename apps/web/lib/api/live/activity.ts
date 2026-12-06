/**
 * Live implementation — activity group.
 * Calls the core service at NEXT_PUBLIC_CORE_URL.
 */

import type { ActivityEntry } from '@/types'
import type { ActivityApi } from '../types'
import type { HttpClient } from '../http'
import { borrowerResponseSchema } from '@/lib/schemas'
import {
  activityListResponseSchema,
} from '@/lib/schemas'

export function createLiveActivityApi(http: HttpClient): ActivityApi {
  return {
    async getActivity(borrowerId) {
      const borrower = await http.get(`/profiles/${encodeURIComponent(borrowerId)}`, {
        schema: borrowerResponseSchema,
      })
      if (!borrower) throw new Error(`Synthetic borrower profile ${borrowerId} was not found.`)
      return http.get<ActivityEntry[]>('/activity', {
        query: { borrower: borrower.ethAddress },
        schema: activityListResponseSchema,
      })
    },

    async addMockReceipt() {
      throw new Error('NEEDS BACKEND: live receipts are emitted by the core run service; mock receipt writes are disabled.')
    },
  }
}

