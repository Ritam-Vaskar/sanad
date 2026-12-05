import { disclosureBitPositions, protectedDisclosureCategories, type DisclosureCategory } from './disclosure-mask'
import { protocolViolation } from './rules'

export type MandateValidationInput = {
  maxAmount: number
  maxEmi: number
  allowedLenders: string[]
  disclosures: Record<string, boolean>
  allowAccept: boolean
  expiresAt: string
}

export type RegisteredLender = { id: string; status: string }

export function validateMandateInput(
  input: MandateValidationInput,
  lenders: RegisteredLender[],
  now = Date.now(),
): number {
  if (!Number.isFinite(input.maxAmount) || input.maxAmount <= 0 || input.maxAmount > 100000) {
    throw protocolViolation('amount_cap')
  }
  if (!Number.isFinite(input.maxEmi) || input.maxEmi < 500 || input.maxEmi > input.maxAmount) {
    throw protocolViolation('emi_range')
  }
  for (const lenderId of input.allowedLenders) {
    const lender = lenders.find((item) => item.id === lenderId)
    if (!lender) throw protocolViolation('lender_not_registered')
    if (lender.status !== 'active') throw protocolViolation('lender_inactive')
  }
  const expiry = Date.parse(input.expiresAt)
  if (!Number.isFinite(expiry) || expiry <= now || expiry > now + 24 * 60 * 60 * 1000) {
    throw protocolViolation('expiry_window')
  }
  if (input.allowAccept) throw protocolViolation('accept_not_delegable')

  const knownCategories = new Set<string>(Object.keys(disclosureBitPositions))
  const protectedCategories = new Set<string>(protectedDisclosureCategories)
  const disclosures = input.disclosures
  if (Object.entries(disclosures).some(([category, enabled]) => !knownCategories.has(category) || (enabled && protectedCategories.has(category)))) {
    throw protocolViolation('protected_category')
  }

  let mask = 0
  for (const [category, bit] of Object.entries(disclosureBitPositions) as [DisclosureCategory, number][]) {
    if (disclosures[category]) mask |= 1 << bit
  }
  return mask
}
