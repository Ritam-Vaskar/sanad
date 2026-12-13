import { disclosureBitPositions, protectedDisclosureCategories } from '@/lib/protocol/disclosure-mask'
import { protocolRuleMessages, type ProtocolRule } from '@/lib/protocol/rules'

export type MandateProposal = {
  maxAmount: number
  maxEmi: number
  allowedLenders: string[]
  disclosures: Record<string, boolean>
  allowAccept: boolean
  expiresAt: string
}

export type MandateRuleContext = {
  lenders: ReadonlyArray<{ id: string; status: string }>
  now?: number
}

export type PolicyViolation = { rule: ProtocolRule; message: string }

export type MandateValidationResult<T extends MandateProposal = MandateProposal> = {
  ok: boolean
  mandate: T
  violations: PolicyViolation[]
}

export function validateMandate<T extends MandateProposal>(
  proposal: T,
  context: MandateRuleContext,
): MandateValidationResult<T> {
  const violations: PolicyViolation[] = []
  let fatalViolation = false
  const addViolation = (rule: ProtocolRule, fatal: boolean) => {
    violations.push({ rule, message: protocolRuleMessages[rule] })
    fatalViolation ||= fatal
  }

  const maxAmount = Number.isFinite(proposal.maxAmount) && proposal.maxAmount > 0
    ? Math.min(proposal.maxAmount, 100000)
    : proposal.maxAmount
  if (!Number.isFinite(proposal.maxAmount) || proposal.maxAmount <= 0) {
    addViolation('amount_cap', true)
  } else if (proposal.maxAmount > 100000) {
    addViolation('amount_cap', false)
  }

  if (!Number.isFinite(proposal.maxEmi) || proposal.maxEmi < 500 || proposal.maxEmi > maxAmount) {
    addViolation('emi_range', true)
  }

  for (const lenderId of proposal.allowedLenders) {
    const lender = context.lenders.find((item) => item.id === lenderId)
    if (!lender) {
      addViolation('lender_not_registered', true)
    } else if (lender.status !== 'active') {
      addViolation('lender_inactive', true)
    }
  }
  if (proposal.allowedLenders.length === 0) addViolation('lender_not_registered', true)

  const now = context.now ?? Date.now()
  const expiry = Date.parse(proposal.expiresAt)
  if (!Number.isFinite(expiry) || expiry <= now || expiry > now + 24 * 60 * 60 * 1000) {
    addViolation('expiry_window', true)
  }

  const knownCategories = new Set(Object.keys(disclosureBitPositions))
  const disclosures: Record<string, boolean> = {}
  let protectedDisclosure = false
  for (const [category, enabled] of Object.entries(proposal.disclosures)) {
    if (!knownCategories.has(category)) {
      protectedDisclosure = true
      continue
    }
    if (enabled && protectedDisclosureCategories.has(category as keyof typeof disclosureBitPositions)) {
      protectedDisclosure = true
      disclosures[category] = false
      continue
    }
    disclosures[category] = enabled
  }
  if (protectedDisclosure) addViolation('protected_category', false)

  let allowAccept = proposal.allowAccept
  if (allowAccept) {
    allowAccept = false
    addViolation('accept_not_delegable', false)
  }

  const mandate = {
    ...proposal,
    maxAmount,
    disclosures,
    allowAccept,
  } as T

  return {
    ok: !fatalViolation,
    mandate,
    violations,
  }
}
