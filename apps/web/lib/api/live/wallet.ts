/**
 * Live implementation — wallet-facing group.
 * Synthetic profiles and borrower mandates use core-service routes.
 * Credential data stays in the browser wallet and is never fetched from a server.
 */

import type { Borrower, Mandate } from '@/types'
import type { WalletApi } from '../types'
import type { HttpClient } from '../http'
import { LiveWalletProvider } from '@/lib/wallet/live'
import {
  borrowerListResponseSchema,
  borrowerResponseSchema,
  credentialListResponseSchema,
  mandateListResponseSchema,
} from '@/lib/schemas'

export function createLiveWalletApi(http: HttpClient): WalletApi {
  const wallet = new LiveWalletProvider()
  return {
    async getProfiles() {
      return http.get<Borrower[]>('/profiles', {
        schema: borrowerListResponseSchema,
      })
    },

    async getProfile(id) {
      return http.get<Borrower | null>(`/profiles/${encodeURIComponent(id)}`, {
        schema: borrowerResponseSchema,
      })
    },

    async getCredentials(borrowerId) {
      const entries = await wallet.listCredentials(borrowerId)
      return credentialListResponseSchema.parse(entries.map((entry) => ({
        ...entry,
        subjectId: borrowerId,
      })))
    },

    async getMandates(borrowerId) {
      const profile = await http.get<Borrower | null>(`/profiles/${encodeURIComponent(borrowerId)}`, {
        schema: borrowerResponseSchema,
      })
      if (!profile) return []
      return http.get<Mandate[]>('/mandates', {
        query: { borrower: profile.ethAddress },
        schema: mandateListResponseSchema,
      })
    },
  }
}

