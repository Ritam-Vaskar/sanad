import type { AttackScenario } from '@/types'
import { mockBytes32 } from '@/lib/protocol/acceptance'
import { acceptanceEip712Fields } from '@/lib/protocol/typed-data'
import type { AcceptanceTypedData, SignedAcceptance } from '@/lib/protocol/types'
import { protocolViolation } from '@/lib/protocol/rules'
import { authorize } from './pep'
import { validateAcceptance } from './acceptance'
import { verifyPresentation, type MockPresentation, type PresentationRequest } from './presentation'

const stages = [
  'Request received',
  'Signature',
  'Issuer trust',
  'Expiry',
  'Revocation status',
  'Key binding',
  'Nonce',
  'Request expiry',
  'Mandate and policy rules',
  'Run execution',
  'Offer acceptance',
  'Result',
]

const presentationStage: Record<string, number> = {
  signature: 1,
  issuer_trusted: 2,
  not_expired: 3,
  not_revoked: 4,
  key_binding: 5,
  nonce_unused: 6,
  audience_matches: 6,
  request_not_expired: 7,
}

const activeLenders = [{ id: 'lender-a', status: 'active' }]
const baseMandate = {
  exists: true,
  signatureValid: true,
  status: 'active',
  expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  maxAmount: 100000,
  maxEmi: 50000,
  allowedLenders: ['lender-a'],
  disclosures: { incomeThreshold: true, employerName: false, rawStatements: false },
}

function runPresentationRecipe(recipe: AttackScenario['recipe']) {
  const now = Date.now()
  const request: PresentationRequest = {
    credentialId: 'credential-1',
    holderId: 'borrower-1',
    nonce: 'single-use-nonce',
    aud: 'did:web:lender.example',
    expiresAt: new Date(now + 60_000).toISOString(),
  }
  const presentation: MockPresentation = {
    credentialId: request.credentialId,
    issuerId: 'issuer-1',
    holderId: request.holderId,
    signatureValid: true,
    keyBindingValid: true,
    statusIndex: 0,
    issuedAt: new Date(now - 60_000).toISOString(),
    validUntil: new Date(now + 60_000).toISOString(),
    nonce: request.nonce,
    aud: request.aud,
  }
  const issuerStatus = recipe === 'untrusted_issuer' ? 'suspended' : 'active'
  if (recipe === 'tampered_signature') presentation.signatureValid = false
  if (recipe === 'expired_credential') presentation.validUntil = new Date(now - 1).toISOString()
  if (recipe === 'wrong_audience') presentation.aud = 'did:web:attacker.example'
  if (recipe === 'expired_request') request.expiresAt = new Date(now - 1).toISOString()
  const nonceStore = recipe === 'replay_nonce'
    ? new Set([`${request.aud}:${request.nonce}`])
    : new Set<string>()
  const result = verifyPresentation(
    presentation,
    request,
    { issuers: [{ id: 'issuer-1', registryStatus: issuerStatus }] },
    [{ issuerId: 'issuer-1', bits: [0] }],
    nonceStore,
    now,
  )
  const failedCheck = result.checks.find((check) => !check.passed)
  if (!failedCheck) throw new Error(`Attack recipe ${recipe} unexpectedly passed presentation verification.`)
  return {
    failedIndex: presentationStage[failedCheck.name],
    rule: failedCheck.rule,
    failureReason: failedCheck.reason,
  }
}

function runPepRecipe(recipe: 'over_cap' | 'protected_disclosure' | 'revoke_mid_run') {
  const mandate = {
    ...baseMandate,
    status: recipe === 'revoke_mid_run' ? 'revoked' : baseMandate.status,
  }
  const decision = authorize({
    mandate,
    action: recipe === 'protected_disclosure' || recipe === 'revoke_mid_run' ? 'disclose' : 'request_offer',
    lenders: activeLenders,
    amount: recipe === 'over_cap' ? 100001 : 50000,
    emi: 3000,
    lenderId: 'lender-a',
    requestedCategories: recipe === 'protected_disclosure' ? ['employerName'] : ['incomeThreshold'],
  })
  if (decision.allow) throw new Error(`Attack recipe ${recipe} unexpectedly passed the policy enforcement point.`)
  return { failedIndex: 8, rule: decision.rule, failureReason: decision.reason }
}

function runAcceptanceRecipe() {
  const typedData: AcceptanceTypedData = {
    domain: { name: 'Sanad', version: '1', chainId: 84532, verifyingContract: '0x1111111111111111111111111111111111111111' },
    types: { Acceptance: [...acceptanceEip712Fields] },
    primaryType: 'Acceptance',
    message: {
      mandateId: mockBytes32('mandate-1'),
      offerHash: mockBytes32('offer-1'),
      expiry: String(Math.floor(Date.now() / 1000) + 60),
      nonce: '1',
    },
  }
  const signed: SignedAcceptance = {
    typedData,
    signature: '',
    signer: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  }
  try {
    validateAcceptance(signed, {
      borrowerAddress: signed.signer,
      mandateId: typedData.message.mandateId,
      mandateStatus: 'active',
      mandateExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      offerHash: typedData.message.offerHash,
      offerExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      offerRunId: 'run-1',
      runId: 'run-1',
      runStatus: 'running',
      caller: 'agent',
      nowSeconds: Math.floor(Date.now() / 1000),
      usedNonces: new Set(),
    })
  } catch (error) {
    if (error instanceof Error && 'rule' in error && typeof error.rule === 'string') {
      return { failedIndex: 10, rule: error.rule, failureReason: error.message }
    }
    throw error
  }
  throw protocolViolation('human_signature_required')
}

export function evaluateAttackScenario(scenario: AttackScenario) {
  const evaluation = scenario.recipe === 'tampered_signature'
    || scenario.recipe === 'untrusted_issuer'
    || scenario.recipe === 'expired_credential'
    || scenario.recipe === 'replay_nonce'
    || scenario.recipe === 'wrong_audience'
    || scenario.recipe === 'expired_request'
    ? runPresentationRecipe(scenario.recipe)
    : scenario.recipe === 'over_cap'
      || scenario.recipe === 'protected_disclosure'
      || scenario.recipe === 'revoke_mid_run'
      ? runPepRecipe(scenario.recipe)
      : runAcceptanceRecipe()
  if (evaluation.rule !== scenario.expectedRule) {
    throw new Error(`Scenario ${scenario.id} expected ${scenario.expectedRule}, but policy returned ${evaluation.rule}.`)
  }
  return {
    ...evaluation,
    stage: stages[evaluation.failedIndex],
    result: 'Blocked' as const,
  }
}
