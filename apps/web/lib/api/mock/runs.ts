/**
 * Mock implementation — runs group.
 */

import type { RunsApi } from '../types'
import { startRun, subscribeRun, getRunEvents, recordRunEvent, acceptOffer, getOffers, setRunStatus } from '../mock-api'

export const mockRunsApi: RunsApi = {
  startRun,
  subscribeRun,
  getRunEvents,
  recordRunEvent,
  acceptOffer,
  getOffers,
  setRunStatus,
}

