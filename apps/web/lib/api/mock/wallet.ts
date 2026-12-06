/**
 * Mock implementation — wallet-facing group.
 */

import type { WalletApi } from '../types'
import { getProfiles, getProfile, getCredentials, getMandates } from '../mock-api'

export const mockWalletApi: WalletApi = {
  getProfiles,
  getProfile,
  getCredentials,
  getMandates,
}

