import { describe, expect, it } from 'vitest'
import { seedData } from '@/lib/api/seed-data'
import { acceptanceEip712Fields } from '@/lib/protocol/typed-data'
import { mockBytes32 } from '@/lib/protocol/acceptance'
import type { AcceptanceTypedData, SignedAcceptance } from '@/lib/protocol/types'
import {
  appendAuditEntry,
  authorize,
  evaluateAttackScenario,
  tamperAuditEntry,
  validateAcceptance,
  validateMandate,
  verifyAuditChain,
  verifyPresentation,
} from '@/lib/policy'
import { mockSignTypedData } from '@/lib/wallet/mockSign'

const now = Date.parse('2026-11-24T12:00:00.000Z')
const activeLenders = [{ id: 'lender-a', status: 'active' }, { id: 'lender-b', status: 'active' }]

function mandateProposal(overrides: Record<string, unknown> = {}) {
  return {
    maxAmount: 50000,
    maxEmi: 3000,
    allowedLenders: ['lender-a'],
    disclosures: { incomeThreshold: true, employerName: false, rawStatements: false, exactIncome: false },
    allowAccept: false,
    expiresAt: new Date(now + 12 * 60 * 60 * 1000).toISOString(),
    ...overrides,
  }
}

function pepMandate(overrides: Record<string, unknown> = {}) {
  return {
    exists: true,
    signatureValid: true,
    status: 'active',
    expiresAt: new Date(now + 60 * 60 * 1000).toISOString(),
    maxAmount: 50000,
    maxEmi: 3000,
    allowedLenders: ['lender-a'],
    disclosures: { incomeThreshold: true, employerName: false, rawStatements: false },
    ...overrides,
  }
}

function presentation(overrides: Record<string, unknown> = {}) {
  return {
    credentialId: 'credential-1',
    issuerId: 'issuer-1',
    holderId: 'borrower-1',
    signatureValid: true,
    keyBindingValid: true,
    statusIndex: 0,
    issuedAt: new Date(now - 60_000).toISOString(),
    validUntil: new Date(now + 60_000).toISOString(),
    nonce: 'nonce-1',
    aud: 'did:web:lender.example',
    ...overrides,
  }
}

function presentationRequest(overrides: Record<string, unknown> = {}) {
  return {
    credentialId: 'credential-1',
    holderId: 'borrower-1',
    nonce: 'nonce-1',
    aud: 'did:web:lender.example',
    expiresAt: new Date(now + 60_000).toISOString(),
    ...overrides,
  }
}

function validAcceptance() {
  const typedData: AcceptanceTypedData = {
    domain: { name: 'Sanad', version: '1', chainId: 84532, verifyingContract: '0x1111111111111111111111111111111111111111' },
    types: { Acceptance: [...acceptanceEip712Fields] },
    primaryType: 'Acceptance',
    message: {
      mandateId: mockBytes32('mandate-1'),
      offerHash: mockBytes32('offer-1'),
      expiry: String(Math.floor(now / 1000) + 60),
      nonce: '12',
    },
  }
  const signed: SignedAcceptance = {
    typedData,
    signature: 'mock-signature',
    signer: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  }
  const context = {
    borrowerAddress: signed.signer,
    mandateId: typedData.message.mandateId,
    mandateStatus: 'active',
    mandateExpiresAt: new Date(now + 120_000).toISOString(),
    offerHash: typedData.message.offerHash,
    offerExpiresAt: new Date(now + 120_000).toISOString(),
    offerRunId: 'run-1',
    runId: 'run-1',
    runStatus: 'running',
    caller: 'human' as const,
    nowSeconds: Math.floor(now / 1000),
    usedNonces: new Set<string>(),
  }
  return { signed, context }
}

describe('shared mandate policy', () => {
  it('accepts safe mandates and clamps only explicitly clampable values', () => {
    const safe = validateMandate(mandateProposal(), { lenders: activeLenders, now })
    expect(safe).toMatchObject({ ok: true, mandate: { maxAmount: 50000, allowAccept: false } })
    const clamped = validateMandate(mandateProposal({
      maxAmount: 150000,
      disclosures: { incomeThreshold: true, employerName: true },
      allowAccept: true,
    }), { lenders: activeLenders, now })
    expect(clamped.ok).toBe(true)
    expect(clamped.mandate).toMatchObject({
      maxAmount: 100000,
      allowAccept: false,
      disclosures: { incomeThreshold: true, employerName: false },
    })
    expect(clamped.violations.map(({ rule }) => rule)).toEqual(['amount_cap', 'protected_category', 'accept_not_delegable'])
  })

  it.each([
    ['emi_range', { maxEmi: 499 }],
    ['lender_not_registered', { allowedLenders: ['unknown'] }],
    ['lender_inactive', { allowedLenders: ['lender-paused'] }],
    ['expiry_window', { expiresAt: new Date(now + 25 * 60 * 60 * 1000).toISOString() }],
  ] as const)('rejects invalid mandate rule %s', (rule, override) => {
    const lenders = rule === 'lender_inactive' ? [...activeLenders, { id: 'lender-paused', status: 'suspended' }] : activeLenders
    const result = validateMandate(mandateProposal(override), { lenders, now })
    expect(result.ok).toBe(false)
    expect(result.violations.map(({ rule: actual }) => actual)).toContain(rule)
  })
})

describe('shared PEP policy', () => {
  it('allows permitted lender and disclosure actions', () => {
    expect(authorize({
      mandate: pepMandate(),
      action: 'request_offer',
      lenders: activeLenders,
      lenderId: 'lender-a',
      amount: 50000,
      emi: 3000,
      now,
    }).allow).toBe(true)
    expect(authorize({
      mandate: pepMandate(),
      action: 'disclose',
      lenders: activeLenders,
      lenderId: 'lender-a',
      requestedCategories: ['incomeThreshold'],
      now,
    }).allow).toBe(true)
  })

  it.each([
    ['mandate_missing', { mandate: null, action: 'search_lenders' }],
    ['mandate_signature_invalid', { mandate: pepMandate({ signatureValid: false }), action: 'search_lenders' }],
    ['mandate_revoked', { mandate: pepMandate({ status: 'revoked' }), action: 'search_lenders' }],
    ['mandate_expired', { mandate: pepMandate({ expiresAt: new Date(now - 1).toISOString() }), action: 'search_lenders' }],
    ['action_not_allowed', { mandate: pepMandate({ allowedActions: [] }), action: 'search_lenders' }],
    ['mandate_cap_exceeded', { mandate: pepMandate(), action: 'request_offer', amount: 50001 }],
    ['lender_not_allowed', { mandate: pepMandate(), action: 'request_offer', lenderId: 'lender-b' }],
    ['lender_not_registered', { mandate: pepMandate({ allowedLenders: ['unknown'] }), action: 'request_offer', lenderId: 'unknown' }],
    ['lender_inactive', { mandate: pepMandate({ allowedLenders: ['lender-paused'] }), action: 'request_offer', lenderId: 'lender-paused' }],
    ['disclosure_not_permitted', { mandate: pepMandate(), action: 'disclose', requestedCategories: ['employerName'] }],
    ['bank_statement_never_allowed', { mandate: pepMandate(), action: 'disclose_bank_statement' }],
    ['human_signature_required', { mandate: pepMandate(), action: 'accept_loan', caller: 'agent' }],
  ] as const)('denies PEP rule %s', (rule, context) => {
    const lenders = 'lenderId' in context && context.lenderId === 'lender-paused'
      ? [...activeLenders, { id: 'lender-paused', status: 'suspended' }]
      : activeLenders
    const decision = authorize({ lenders, now, ...context } as Parameters<typeof authorize>[0])
    expect(decision.allow).toBe(false)
    expect(decision.rule).toBe(rule)
  })

  it('blocks the next request after in-flight mandate revocation', () => {
    const allowed = authorize({ mandate: pepMandate(), action: 'disclose', lenders: activeLenders, lenderId: 'lender-a', now })
    const denied = authorize({ mandate: pepMandate({ status: 'revoked' }), action: 'disclose', lenders: activeLenders, lenderId: 'lender-a', now })
    expect(allowed.allow).toBe(true)
    expect(denied).toMatchObject({ allow: false, rule: 'mandate_revoked' })
  })
})

describe('presentation verification', () => {
  const registry = { issuers: [{ id: 'issuer-1', registryStatus: 'active' }] }
  const statusLists = [{ issuerId: 'issuer-1', bits: [0] }]

  it.each([
    ['signature_invalid', presentation({ signatureValid: false }), presentationRequest()],
    ['issuer_not_in_registry', presentation(), presentationRequest(), { issuers: [{ id: 'issuer-1', registryStatus: 'suspended' }] }],
    ['credential_expired', presentation({ validUntil: new Date(now - 1).toISOString() }), presentationRequest()],
    ['credential_revoked', presentation(), presentationRequest(), registry, [{ issuerId: 'issuer-1', bits: [1] }]],
    ['key_binding_invalid', presentation({ keyBindingValid: false }), presentationRequest()],
    ['nonce_already_used', presentation(), presentationRequest(), registry, statusLists, new Set(['did:web:lender.example:nonce-1'])],
    ['audience_mismatch', presentation({ aud: 'did:web:other.example' }), presentationRequest()],
    ['request_expired', presentation(), presentationRequest({ expiresAt: new Date(now - 1).toISOString() })],
  ] as const)('rejects presentation rule %s', (rule, proof, request, issuerRegistry = registry, lists = statusLists, nonceStore = new Set<string>()) => {
    const result = verifyPresentation(proof, request, issuerRegistry, lists, nonceStore, now)
    expect(result.valid).toBe(false)
    expect(result.checks.find((check) => check.rule === rule)?.passed).toBe(false)
  })

  it('consumes a valid nonce and rejects a replay without mutating the caller set', () => {
    const initialNonces = new Set<string>()
    const first = verifyPresentation(presentation(), presentationRequest(), registry, statusLists, initialNonces, now)
    const replay = verifyPresentation(presentation(), presentationRequest(), registry, statusLists, first.nonceStore, now)
    expect(first.valid).toBe(true)
    expect(initialNonces.size).toBe(0)
    expect(replay.checks.find((check) => check.rule === 'nonce_already_used')?.passed).toBe(false)
  })

  it('rejects the next presentation when an issuer is deactivated', () => {
    const active = verifyPresentation(presentation(), presentationRequest(), registry, statusLists, new Set(), now)
    const inactive = verifyPresentation(
      presentation(),
      presentationRequest({ nonce: 'nonce-2' }),
      { issuers: [{ id: 'issuer-1', registryStatus: 'suspended' }] },
      statusLists,
      active.nonceStore,
      now,
    )
    expect(active.valid).toBe(true)
    expect(inactive.checks.find((check) => check.rule === 'issuer_not_in_registry')?.passed).toBe(false)
  })
})

describe('acceptance and mock signing', () => {
  it('requires a current borrower signature bound to the run, mandate and offer', () => {
    const { signed, context } = validAcceptance()
    expect(validateAcceptance(signed, context)).toEqual({ nonce: '12' })
    expect(() => validateAcceptance({ ...signed, signature: '' }, context)).toThrow()
    expect(() => validateAcceptance(signed, { ...context, caller: 'agent' })).toThrow()
    expect(() => validateAcceptance(signed, { ...context, mandateStatus: 'revoked' })).toThrow()
    expect(() => validateAcceptance(signed, { ...context, offerExpiresAt: new Date(now - 1).toISOString() })).toThrow()
    expect(() => validateAcceptance(signed, { ...context, offerRunId: 'another-run' })).toThrow()
    expect(() => validateAcceptance(signed, { ...context, usedNonces: new Set(['12']) })).toThrow()
  })

  it('generates stable mock signatures for the same typed payload', async () => {
    const input = { kind: 'Mandate', payload: { amount: 50000, borrower: '0xABC' } }
    const first = await mockSignTypedData(input, '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
    const second = await mockSignTypedData(input, '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')
    expect(first.signature).toBe(second.signature)
    expect(first.signature).toMatch(/^0x[0-9a-f]{64}$/)
  })
})

describe('attack recipes and audit integrity', () => {
  it('runs all ten attack recipes through the shared policy functions', () => {
    expect(seedData.attackScenarios).toHaveLength(10)
    for (const scenario of seedData.attackScenarios) {
      expect(evaluateAttackScenario(scenario)).toMatchObject({ rule: scenario.expectedRule, result: 'Blocked' })
    }
  })

  it('recomputes every audit hash and detects tampering at entry 7', async () => {
    const entries = seedData.auditLog
    const verified = await verifyAuditChain(entries)
    expect(verified).toEqual({ valid: true, brokenIndex: -1 })
    const tampered = await verifyAuditChain(tamperAuditEntry(entries, 7))
    expect(tampered).toEqual({ valid: false, brokenIndex: 7 })
    const appended = await appendAuditEntry(entries, {
      actor: 'agent:run-test',
      action: 'run.disclose',
      decision: 'allow',
      rule: 'disclosure_subset_of_mandate',
      timestamp: new Date(now).toISOString(),
    })
    expect(await verifyAuditChain([...entries, appended])).toEqual({ valid: true, brokenIndex: -1 })
  })
})
