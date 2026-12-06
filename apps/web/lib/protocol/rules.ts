export const protocolRuleMessages = {
  amount_cap: 'Amount is above the maximum permitted cap.',
  emi_range: 'EMI must be at least ₹500 and no greater than the requested amount.',
  lender_not_registered: 'The selected lender is not registered.',
  lender_inactive: 'The selected lender is inactive.',
  expiry_window: 'Permission expiry must be in the future and within 24 hours.',
  protected_category: 'Protected information cannot be included in a permission.',
  accept_not_delegable: 'Only the borrower can accept a loan.',
  mandate_missing: 'A signed mandate is required.',
  mandate_signature_invalid: 'The mandate signature is invalid.',
  mandate_revoked: 'The mandate has been revoked.',
  mandate_expired: 'The mandate has expired.',
  action_not_allowed: 'This action is not permitted by the mandate.',
  mandate_cap_exceeded: 'The requested amount or EMI exceeds mandate limits.',
  lender_not_allowed: 'The lender is not in the signed mandate.',
  lender_in_mandate: 'Lender is included in your permission.',
  disclosure_not_permitted: 'The requested disclosure is not permitted.',
  disclosure_subset_of_mandate: 'Requested proofs are within your permission.',
  bank_statement_never_allowed: 'Bank statements can never be disclosed by the agent.',
  signature_invalid: 'Credential signature verification failed.',
  issuer_not_in_registry: 'Credential issuer is not trusted in the registry.',
  credential_expired: 'Credential has expired.',
  credential_revoked: 'Credential has been revoked.',
  key_binding_invalid: 'Presentation is not bound to the holder key.',
  nonce_already_used: 'Presentation nonce has already been used.',
  audience_mismatch: 'Presentation audience does not match the request.',
  request_expired: 'Presentation request has expired.',
  human_signature_required: 'A fresh borrower signature is required for acceptance.',
} as const

export type ProtocolRule = keyof typeof protocolRuleMessages

export function isProtocolRule(value: string): value is ProtocolRule {
  return Object.hasOwn(protocolRuleMessages, value)
}

export type ProtocolError = {
  code: string
  message: string
  rule?: ProtocolRule
}

export class ProtocolViolation extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly rule?: ProtocolRule,
  ) {
    super(message)
    this.name = 'ProtocolViolation'
  }

  toJSON(): ProtocolError {
    return this.rule ? { code: this.code, message: this.message, rule: this.rule } : { code: this.code, message: this.message }
  }
}

export function protocolViolation(rule: ProtocolRule): ProtocolViolation {
  return new ProtocolViolation(rule, protocolRuleMessages[rule], rule)
}
