import { describe, expect, it } from 'vitest'
import vectors from '../../../../shared/test-vectors/eip712.json'
import { disclosureBitPositions, disclosureFlagsFromMask, disclosureMaskFromFlags, protectedDisclosureCategories } from '@/lib/protocol/disclosure-mask'
import { mockBytes32, validateAcceptance } from '@/lib/protocol/acceptance'
import { validateMandateInput, type MandateValidationInput } from '@/lib/protocol/mandate'
import { protocolRuleMessages, ProtocolViolation } from '@/lib/protocol/rules'
import { acceptanceEip712Fields, mandateEip712Fields } from '@/lib/protocol/typed-data'
import type { AcceptanceTypedData, SignedAcceptance } from '@/lib/protocol/types'
import { signedAcceptanceSchema } from '@/lib/schemas'
import { runEventSchema } from '@/lib/runs/types'

const now = Date.parse('2026-11-24T12:00:00.000Z')
const activeLenders = [{ id: 'lender-a', status: 'active' }, { id: 'lender-b', status: 'active' }]

function validMandateInput() {
  return {
    maxAmount: 50000,
    maxEmi: 3000,
    allowedLenders: ['lender-a'],
    disclosures: { kycStatus: true, ageOver21: true, incomeThreshold: true, incomeBand: false, cashflowStability: true, employerName: false, rawStatements: false, exactIncome: false },
    allowAccept: false,
    expiresAt: new Date(now + 12 * 60 * 60 * 1000).toISOString(),
  }
}

function validAcceptance(usedNonces: ReadonlySet<string> = new Set()): { signed: SignedAcceptance; context: Parameters<typeof validateAcceptance>[1] } {
  const typedData: AcceptanceTypedData = {
    domain: { name: 'Sanad', version: '1', chainId: 84532, verifyingContract: '0x1111111111111111111111111111111111111111' },
    types: { Acceptance: [...acceptanceEip712Fields] },
    primaryType: 'Acceptance',
    message: { mandateId: mockBytes32('mandate-hash'), offerHash: mockBytes32('offer-hash'), expiry: String(now / 1000 + 300), nonce: '11' },
  }
  return {
    signed: { typedData, signature: 'mock-signature', signer: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    context: {
      borrowerAddress: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      mandateId: typedData.message.mandateId,
      mandateStatus: 'active',
      mandateExpiresAt: new Date(now + 60 * 60 * 1000).toISOString(),
      offerHash: typedData.message.offerHash,
      offerRunId: 'run-1',
      runId: 'run-1',
      runStatus: 'running',
      caller: 'human',
      nowSeconds: now / 1000,
      usedNonces,
    },
  }
}

function expectRule(action: () => unknown, rule: keyof typeof protocolRuleMessages) {
  let thrown: unknown
  try {
    action()
  } catch (error) {
    thrown = error
  }
  expect(thrown).toBeInstanceOf(ProtocolViolation)
  expect(thrown).toMatchObject({ rule, message: protocolRuleMessages[rule] })
}

describe('disclosure mask protocol', () => {
  it('uses the frozen bit positions and round-trips the eight flags', () => {
    expect(disclosureBitPositions).toEqual({
      kycStatus: 0, ageOver21: 1, incomeThreshold: 2, incomeBand: 3,
      cashflowStability: 4, employerName: 5, rawStatements: 6, exactIncome: 7,
    })
    const flags = {
      kycStatus: true, ageOver21: true, incomeThreshold: true, incomeBand: false,
      cashflowStability: true, employerName: false, rawStatements: false, exactIncome: false,
    }
    expect(disclosureMaskFromFlags(flags)).toBe(23)
    expect(disclosureFlagsFromMask(23)).toEqual({ ...flags, incomeBand: false })
  })

  it.each([...protectedDisclosureCategories])('rejects protected disclosure %s', (category) => {
    expect(() => disclosureMaskFromFlags({ [category]: true })).toThrow(/Protected disclosure category/)
    const flags = { ...validMandateInput().disclosures, [category]: true }
    expectRule(() => validateMandateInput({ ...validMandateInput(), disclosures: flags }, activeLenders, now), 'protected_category')
  })

  it('rejects masks outside the uint8 range', () => {
    expect(() => disclosureFlagsFromMask(-1)).toThrow('unsigned 8-bit integer')
    expect(() => disclosureFlagsFromMask(256)).toThrow('unsigned 8-bit integer')
  })
})

describe('mandate validation rules', () => {
  it('accepts a bounded mandate and returns its protocol mask', () => {
    expect(validateMandateInput(validMandateInput(), activeLenders, now)).toBe(23)
  })

  const invalidCases: Array<[keyof typeof protocolRuleMessages, Partial<MandateValidationInput>]> = [
    ['amount_cap', { maxAmount: 100001 }],
    ['emi_range', { maxEmi: 499 }],
    ['lender_not_registered', { allowedLenders: ['unknown'] }],
    ['lender_inactive', { allowedLenders: ['lender-paused'] }],
    ['expiry_window', { expiresAt: new Date(now + 25 * 60 * 60 * 1000).toISOString() }],
    ['accept_not_delegable', { allowAccept: true }],
  ]

  it.each(invalidCases)('returns %s for the corresponding invalid mandate', (rule, override) => {
    const lenders = rule === 'lender_inactive' ? [...activeLenders, { id: 'lender-paused', status: 'suspended' }] : activeLenders
    expectRule(() => validateMandateInput({ ...validMandateInput(), ...override }, lenders, now), rule)
  })
})

describe('acceptance protocol', () => {
  it('uses the frozen EIP-712 field order and fixed vector counts', () => {
    expect(mandateEip712Fields.map(({ name, type }) => `${type} ${name}`)).toEqual([
      'address borrower', 'uint256 maxAmount', 'uint256 maxEmi', 'bytes32 lendersHash',
      'uint32 disclosureMask', 'uint256 nonce', 'uint64 expiry',
    ])
    expect(acceptanceEip712Fields.map(({ name, type }) => `${type} ${name}`)).toEqual([
      'bytes32 mandateId', 'bytes32 offerHash', 'uint64 expiry', 'uint256 nonce',
    ])
    expect(vectors.mandates).toHaveLength(3)
    expect(vectors.acceptances).toHaveLength(3)
    expect(vectors.mandates.every((item) => /^0x[0-9a-f]{64}$/.test(item.expectedDigest))).toBe(true)
    expect(vectors.acceptances.every((item) => /^0x[0-9a-f]{64}$/.test(item.expectedDigest))).toBe(true)
  })

  it('requires a borrower-signed acceptance bound to this run, offer, mandate and a fresh nonce', () => {
    const { signed, context } = validAcceptance()
    expect(signedAcceptanceSchema.parse(signed)).toEqual(signed)
    expect(validateAcceptance(signed, context)).toEqual({ nonce: '11' })
    expectRule(() => validateAcceptance(signed, { ...context, caller: 'agent' }), 'human_signature_required')
    expectRule(() => validateAcceptance(signed, { ...context, borrowerAddress: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }), 'signature_invalid')
    expectRule(() => validateAcceptance(signed, { ...context, offerRunId: 'another-run' }), 'signature_invalid')
    expectRule(() => validateAcceptance(signed, { ...context, usedNonces: new Set(['11']) }), 'nonce_already_used')
    expectRule(() => validateAcceptance(signed, { ...context, mandateStatus: 'revoked' }), 'mandate_revoked')
  })

  it('validates presentation_request SSE events against the shared event shape', () => {
    const event = {
      offsetSeconds: 0,
      type: 'presentation_request',
      title: 'Share approved proof',
      presentationRequest: { credentialId: 'cred-1', requestedClaims: ['incomeThreshold'], nonce: 'nonce-1', aud: 'did:web:lender.example' },
    }
    expect(runEventSchema.parse(event)).toEqual(event)
    expect(() => runEventSchema.parse({ ...event, extraClaim: 'not allowed' })).toThrow()
    expect(() => runEventSchema.parse({ ...event, presentationRequest: { ...event.presentationRequest, nonce: '' } })).toThrow()
  })
})
