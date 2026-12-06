/**
 * Mock chain reads go through the API projection used by the explorer.
 */

import type { ChainReader, ChainEventFilter, ChainMandate } from './types'
import type { ChainEvent, Issuer, Lender } from '@/types'
import { getChainEvents, getIssuers, getLenders, getPublicMandates } from '@/lib/api'

export class MockChainReader implements ChainReader {
  async getEvents(filter?: ChainEventFilter): Promise<ChainEvent[]> {
    return getChainEvents(filter)
  }

  async getMandate(id: string): Promise<ChainMandate | null> {
    const mandates = await getPublicMandates()
    const mandate = mandates.find((item) => item.id === id || item.mandateHash === id)
    if (!mandate) return null
    return {
      id: mandate.id,
      mandateHash: mandate.mandateHash,
      expiry: mandate.expiresAt,
      revoked: mandate.status === 'revoked',
      txHash: mandate.txHash,
    }
  }

  async getIssuers(): Promise<Issuer[]> {
    return getIssuers()
  }

  async getLenders(): Promise<Lender[]> {
    return getLenders()
  }
}

/** Singleton for the app lifetime. */
export const mockChainReader = new MockChainReader()
