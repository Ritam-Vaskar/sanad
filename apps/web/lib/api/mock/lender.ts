/**
 * Mock implementation — lender group.
 */

import type { LenderApi } from '../types'
import { getLenders, getLenderRequests, getPolicies, getLenderOffers, getComplianceLog, savePolicy, saveSettings, rotateApiKey } from '../mock-api'

export const mockLenderApi: LenderApi = {
  getLenders,
  getLenderRequests,
  getPolicies,
  getLenderOffers,
  getComplianceLog,
  savePolicy,
  saveSettings,
  rotateApiKey,
}

