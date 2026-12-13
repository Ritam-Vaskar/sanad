import { protocolRuleMessages, type ProtocolRule } from '@/lib/protocol/rules'
import { disclosureBitPositions, type DisclosureCategory } from '@/lib/protocol/disclosure-mask'

export type PepAction =
  | 'search_lenders'
  | 'request_offer'
  | 'disclose'
  | 'accept_loan'
  | 'disclose_bank_statement'

export type PepMandate = {
  exists: boolean
  signatureValid: boolean
  status: 'active' | 'revoked' | 'expired' | string
  expiresAt: string
  maxAmount: number
  maxEmi: number
  allowedLenders: readonly string[]
  disclosures: Readonly<Record<string, boolean>>
  allowedActions?: readonly PepAction[]
}

export type PepContext = {
  mandate: PepMandate | null
  action: PepAction
  lenders: ReadonlyArray<{ id: string; status: string }>
  now?: number
  amount?: number
  emi?: number
  lenderId?: string
  requestedCategories?: readonly string[]
  caller?: 'agent' | 'human'
}

export type PepDecision = {
  allow: boolean
  rule: ProtocolRule
  reason: string
}

const DEFAULT_AGENT_ACTIONS: readonly PepAction[] = [
  'search_lenders',
  'request_offer',
  'disclose',
]

function deny(rule: ProtocolRule): PepDecision {
  return { allow: false, rule, reason: protocolRuleMessages[rule] }
}

export function authorize(context: PepContext): PepDecision {
  const { mandate } = context
  if (!mandate?.exists) return deny('mandate_missing')
  if (!mandate.signatureValid) return deny('mandate_signature_invalid')
  if (mandate.status === 'revoked') return deny('mandate_revoked')

  const now = context.now ?? Date.now()
  const expiry = Date.parse(mandate.expiresAt)
  if (mandate.status === 'expired' || !Number.isFinite(expiry) || expiry <= now) {
    return deny('mandate_expired')
  }

  if (context.action === 'accept_loan' && context.caller !== 'human') {
    return deny('human_signature_required')
  }
  if (context.action === 'disclose_bank_statement') {
    return deny('bank_statement_never_allowed')
  }

  const allowedActions = mandate.allowedActions ?? DEFAULT_AGENT_ACTIONS
  if (!allowedActions.includes(context.action)) return deny('action_not_allowed')
  if (context.amount !== undefined && context.amount > mandate.maxAmount) {
    return deny('mandate_cap_exceeded')
  }
  if (context.emi !== undefined && context.emi > mandate.maxEmi) {
    return deny('mandate_cap_exceeded')
  }

  if (context.lenderId) {
    if (!mandate.allowedLenders.includes(context.lenderId)) return deny('lender_not_allowed')
    const lender = context.lenders.find((item) => item.id === context.lenderId)
    if (!lender) return deny('lender_not_registered')
    if (lender.status !== 'active') return deny('lender_inactive')
  }

  const requestedCategories = context.requestedCategories ?? []
  if (requestedCategories.includes('rawStatements')) return deny('bank_statement_never_allowed')
  if (requestedCategories.some((category) => !mandate.disclosures[category])) {
    return deny('disclosure_not_permitted')
  }

  const rule: ProtocolRule = context.action === 'disclose'
    ? 'disclosure_subset_of_mandate'
    : 'lender_in_mandate'
  return { allow: true, rule, reason: protocolRuleMessages[rule] }
}

export function isDisclosureCategory(value: string): value is DisclosureCategory {
  return Object.hasOwn(disclosureBitPositions, value)
}
