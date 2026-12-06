/**
 * Mock implementation — chain group.
 */

import type { ChainApi } from '../types'
import { getChainEvents, getPublicMandates, getPublicReceipts, recordMockChainEvent } from '../mock-api'

export const mockChainApi: ChainApi = {
  getChainEvents,
  recordMockChainEvent,
  getPublicMandates,
  getPublicReceipts,
}

