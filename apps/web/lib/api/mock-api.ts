import type { AgentRun, ChainEvent, Credential, IssuedCredentialMetadata, Mandate, Offer } from '@/types'
import { useDemoStore } from '@/lib/store/demo-store'
import { z } from 'zod'
import { formatINR } from '@/lib/format'
import type { SignedAcceptance } from '@/lib/protocol/types'
import { asHexBytes32, mockBytes32 } from '@/lib/protocol/acceptance'
import { asHexAddress } from '@/lib/protocol/typed-data'
import { protocolViolation } from '@/lib/protocol/rules'
import { signedAcceptanceSchema } from '@/lib/schemas'
import {
  appendAuditEntry,
  authorize,
  tamperAuditEntry,
  validateAcceptance,
  validateMandate,
  verifyAuditChain as verifyAuditChainHash,
  verifyCredentialSet,
  toLenderVerificationChecks,
} from '@/lib/policy'
import { mockSignTypedData } from '@/lib/wallet/mockSign'

const delay = () => new Promise<void>((resolve) => setTimeout(resolve, 300 + Math.floor(Math.random() * 601)))
const makeHash = () => `0x${Math.random().toString(16).slice(2, 18)}…${Math.random().toString(16).slice(2, 6)}`
const proposalInput = z.string().trim().min(1).max(500)
const usedAcceptanceNonces = new Set<string>()
let auditWriteQueue = Promise.resolve()

function appendMockAuditEntry(input: Parameters<typeof appendAuditEntry>[1]) {
  const operation = auditWriteQueue.then(async () => {
    const state = useDemoStore.getState()
    const entry = await appendAuditEntry(state.auditLog, input)
    useDemoStore.setState((current) => ({ auditLog: [...current.auditLog, entry] }))
  })
  auditWriteQueue = operation.then(() => undefined, () => undefined)
  return operation
}

// Replaces POST /issue/:type.
export async function issueCredential(type: Credential['type'], subjectId: string, selectedIssuerId?: string) {
  await delay()
  const state = useDemoStore.getState()
  const borrower = state.borrowers.find((item) => item.id === subjectId)
  if (!borrower) throw new Error('This Sanad ID could not be found.')
  if (type === 'GigIncomeCredential' && borrower.monthlyIncome < 25000) throw new Error('Verified income is below the 25,000 threshold. The issuer cannot sign this claim.')
  if (type === 'CashFlowCredential' && borrower.riskFlag) throw new Error('Cash-flow indicators require provider review. The issuer cannot sign this claim yet.')
  const issuerId = selectedIssuerId ?? (type === 'KycCredential' ? 'issuer-kyc' : type === 'GigIncomeCredential' ? 'issuer-gig' : 'issuer-aa')
  const issuer = state.issuers.find((item) => item.id === issuerId)
  if (!issuer || issuer.registryStatus !== 'active') throw new Error('This issuer is not active in the SanadTrustRegistry.')
  const issuerTypes: Record<string, Credential['type']> = { 'issuer-kyc': 'KycCredential', 'issuer-gig': 'GigIncomeCredential', 'issuer-aa': 'CashFlowCredential' }
  if (issuerTypes[issuerId] !== type) throw new Error('The selected issuer cannot issue this credential type.')
  const statusList = state.statusLists.find((item) => item.issuerId === issuerId)
  const usedIndices = new Set(state.credentials.filter((item) => item.issuerId === issuerId).map((item) => item.statusListIndex))
  const statusListIndex = Array.from({ length: 256 }, (_, index) => index).find((index) => !usedIndices.has(index) && !statusList?.bits[index])
  if (statusListIndex === undefined) throw new Error('No unused status-list index is available.')
  const claims: Credential['claims'] = type === 'KycCredential'
    ? [{ key: 'kycStatus', label: 'Identity check', value: 'Verified', disclosable: true, sharedByDefault: true, sensitive: false }, { key: 'ageOver21', label: 'Age 21+', value: borrower.age >= 21, disclosable: true, sharedByDefault: true, sensitive: false }, { key: 'verificationLevel', label: 'Verification level', value: 'Document and selfie check', disclosable: true, sharedByDefault: false, sensitive: false }]
    : type === 'GigIncomeCredential'
      ? [{ key: 'incomeThreshold', label: 'Income at least ₹25,000', value: true, disclosable: true, sharedByDefault: true, sensitive: false }, { key: 'consecutiveMonths', label: 'Verified earning months', value: borrower.id === 'imran-sheikh' ? 4 : 6, disclosable: true, sharedByDefault: false, sensitive: false }, { key: 'employerName', label: 'Employer name', value: 'Demo Gig Platform', disclosable: false, sharedByDefault: false, sensitive: true }]
      : (() => {
        const incomeBand = borrower.monthlyIncome < 25000 ? 'Below ₹25,000' : borrower.monthlyIncome >= 35000 ? '₹35,000+' : '₹25,000–₹35,000'
        const activeMonths = Number(borrower.notes.match(/(\d+)\s+(?:active\s+)?months/i)?.[1] ?? (/seasonal/i.test(borrower.notes) ? 4 : 6))
        const consistency = borrower.riskFlag ? 'Review needed' : /seasonal/i.test(borrower.notes) ? 'Variable' : 'Stable'
        return [{ key: 'incomeBand', label: 'Income band', value: incomeBand, disclosable: true, sharedByDefault: false, sensitive: false }, { key: 'activeMonths', label: 'Active income months', value: activeMonths, disclosable: true, sharedByDefault: false, sensitive: false }, { key: 'consistency', label: 'Income consistency', value: consistency, disclosable: true, sharedByDefault: true, sensitive: false }, { key: 'obligations', label: 'Existing monthly obligations', value: borrower.monthlyObligations ?? 0, disclosable: true, sharedByDefault: false, sensitive: false }, { key: 'riskIndicators', label: 'High-risk indicators', value: Boolean(borrower.riskFlag), disclosable: true, sharedByDefault: false, sensitive: false }, { key: 'inflows', label: 'Average monthly inflows', value: formatINR(borrower.monthlyIncome), disclosable: true, sharedByDefault: false, sensitive: true }]
      })()
  const credential: Credential = { id: `cred-${subjectId}-${Date.now()}`, subjectId, type, issuerId, status: 'active', issuedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 90 * 86400000).toISOString(), statusListIndex, claims }
  state.addCredential(credential)
  state.addActivity({ id: `proof-event-${Date.now()}`, type: 'credential_issued', credentialId: credential.id, timestamp: credential.issuedAt, description: `${type} added to the borrower passport` })
  state.addChainEvent({ id: `chain-credential-${Date.now()}`, type: 'CredentialIssued', txHash: makeHash(), block: state.admin.chainStatus.blockHeight + 1, timestamp: credential.issuedAt, decoded: { issuerId, statusListIndex } })
  return credential
}

// Replaces POST /revoke.
export async function revokeCredential(id: string) {
  await delay()
  const credential = useDemoStore.getState().credentials.find((item) => item.id === id)
  if (!credential || credential.status === 'revoked') throw new Error('This credential is not active and cannot be revoked.')
  useDemoStore.getState().revokeCredential(id)
  return { id, status: 'revoked' as const }
}

// Replaces GET /status/:issuer/:listId.
export async function getStatusList(issuerId: string, listId?: string) {
  await delay()
  return useDemoStore.getState().statusLists.find((list) => list.issuerId === issuerId && (!listId || list.listId === listId)) ?? null
}

// Replaces POST /mandates/proposal.
export async function proposeMandate(text: string) {
  await delay()
  const validatedText = proposalInput.parse(text)
  const amount = Number(validatedText.match(/(?:₹|rs\.?\s*)?([\d,]{4,})/i)?.[1]?.replaceAll(',', '')) || 50000
  return { purpose: /repair|vehicle|bike/i.test(validatedText) ? 'vehicle_repair' : 'working_capital', maxAmount: Math.min(amount, 100000), maxEmi: 3000, allowedLenders: ['lender-a', 'lender-b'], sourceText: validatedText }
}

// Replaces POST /mandates.
export async function createMandate(input: Omit<Mandate, 'id' | 'mandateHash' | 'txHash' | 'status'> & { signature: string }) {
  const state = useDemoStore.getState()
  const { signature, ...unsignedInput } = input
  const validation = validateMandate(unsignedInput, { lenders: state.lenders })
  if (!validation.ok) {
    const firstViolation = validation.violations[0]
    throw protocolViolation(firstViolation?.rule ?? 'action_not_allowed')
  }
  if (!input.allowedLenders.length || input.allowedLenders.length > 2) throw protocolViolation('lender_not_registered')
  if (!state.walletUnlocked || !state.walletVault || state.walletOwnerId !== input.borrowerId) throw protocolViolation('mandate_signature_invalid')
  const safeInput = { ...unsignedInput, ...validation.mandate }
  const borrower = state.borrowers.find((item) => item.id === input.borrowerId)
  if (!borrower) throw protocolViolation('mandate_signature_invalid')
  const expectedSignature = await mockSignTypedData({ kind: 'Mandate', payload: unsignedInput }, borrower.ethAddress)
  const signatureValid = expectedSignature.signature === signature
  if (!signatureValid) throw protocolViolation('mandate_signature_invalid')
  await delay()
  const mandate: Mandate = { ...safeInput, id: `mandate-${Date.now()}`, status: 'active', mandateHash: makeHash(), txHash: makeHash() }
  state.addMandate(mandate)
  state.addActivity({ id: `permission-event-${Date.now()}`, type: 'permission_created', mandateId: mandate.id, timestamp: new Date().toISOString(), description: 'Borrower signed a limited permission' })
  await appendMockAuditEntry({
    actor: `borrower:${input.borrowerId}`,
    action: 'mandate.create',
    decision: 'allow',
    rule: 'mandate_signature_valid',
    timestamp: new Date().toISOString(),
  })
  const block = state.admin.chainStatus.blockHeight + 1
  const timestamp = new Date().toISOString()
  state.addChainEvent({ id: `chain-mandate-${Date.now()}`, type: 'MandateCreated', txHash: mandate.txHash, block, timestamp, decoded: { mandateId: mandate.mandateHash, mandateHash: mandate.mandateHash } })
  useDemoStore.setState((current) => ({ admin: { ...current.admin, chainStatus: { ...current.admin.chainStatus, blockHeight: block, dailyTransactionsUsed: current.admin.chainStatus.dailyTransactionsUsed + 1 } } }))
  return mandate
}

// Replaces POST /mandates/:id/revoke.
export async function revokeMandate(id: string) {
  const state = useDemoStore.getState()
  const mandate = state.mandates.find((item) => item.id === id)
  if (!mandate || mandate.status !== 'active') throw new Error('This permission is no longer active.')
  const activeRuns = state.runs.filter((run) => run.mandateId === id && run.status === 'running')
  state.revokeMandate(id)
  for (const run of activeRuns) {
    state.appendRunEvent(run.id, { offsetSeconds: 0, type: 'blocked', title: 'Blocked: permission revoked', detail: 'The agent stopped. Starting again needs a new permission.', decision: 'deny', pepRule: 'mandate_revoked' })
    state.setRunStatus(run.id, 'stopped')
    await appendMockAuditEntry({
      actor: `agent:${run.id}`,
      action: 'run.blocked',
      decision: 'deny',
      rule: 'mandate_revoked',
      timestamp: new Date().toISOString(),
    })
  }
  const timestamp = new Date().toISOString()
  const block = useDemoStore.getState().admin.chainStatus.blockHeight + 1
  const txHash = makeHash()
  state.addActivity({ id: `permission-revoked-${Date.now()}`, type: 'permission_revoked', mandateId: id, timestamp, description: 'Borrower revoked this permission' })
  state.addChainEvent({ id: `chain-revoke-${Date.now()}`, type: 'MandateRevoked', txHash, block, timestamp, decoded: { mandateId: mandate.mandateHash } })
  useDemoStore.setState((current) => ({ admin: { ...current.admin, chainStatus: { ...current.admin.chainStatus, blockHeight: block, dailyTransactionsUsed: current.admin.chainStatus.dailyTransactionsUsed + 1 } } }))
  await delay()
  return { id, status: 'revoked' as const }
}

// Replaces GET /runs/:id/events (SSE).
export async function startRun(mandateId: string) {
  await delay()
  const state = useDemoStore.getState()
  const mandate = state.mandates.find((item) => item.id === mandateId)
  if (mandate?.borrowerId !== state.personaId) throw protocolViolation('mandate_missing')
  const templateRun = state.runs.find((item) => item.borrowerId === state.personaId) ?? state.runs[0]
  if (!mandate) throw protocolViolation('mandate_missing')
  if (mandate.status !== 'active') throw protocolViolation('mandate_revoked')
  if (Date.parse(mandate.expiresAt) <= Date.now()) throw protocolViolation('mandate_expired')
  if (!templateRun) throw new Error('A loan search is not available for this borrower.')
  const startedAt = Date.now()
  const startedId = `run-${state.personaId}-${startedAt}`
  const runTemplate = { ...templateRun, borrowerId: state.personaId, rejection: undefined }
  const offerTemplates = state.offers.filter((offer) => offer.runId === templateRun.id)
  const selectedCredentials = state.credentials.filter((credential) => credential.subjectId === state.personaId && ['KycCredential', 'GigIncomeCredential', 'CashFlowCredential'].includes(credential.type))
  const borrower = state.borrowers.find((item) => item.id === state.personaId)
  const hasIncomeCredential = selectedCredentials.some((credential) => credential.type === 'GigIncomeCredential' && credential.status === 'active' && Date.parse(credential.validUntil) > Date.now())
  const hasRiskFlag = Boolean(borrower?.riskFlag)
  let presentationNonces = new Set<string>()
  const lenderChecks = new Map<string, { name: string; passed: boolean; reason: string }[]>()
  let firstFailedCheck: { name: string; passed: boolean; reason: string } | undefined
  for (const lenderId of mandate.allowedLenders) {
    const lender = state.lenders.find((item) => item.id === lenderId)
    const pepDecision = authorize({
      mandate: {
        exists: true,
        signatureValid: true,
        status: mandate.status,
        expiresAt: mandate.expiresAt,
        maxAmount: mandate.maxAmount,
        maxEmi: mandate.maxEmi,
        allowedLenders: mandate.allowedLenders,
        disclosures: mandate.disclosures,
      },
      action: 'request_offer',
      lenders: state.lenders,
      now: startedAt,
      amount: mandate.maxAmount,
      emi: mandate.maxEmi,
      lenderId,
    })
    const verification = verifyCredentialSet(
      selectedCredentials,
      state.personaId,
      lender?.did ?? '',
      `${startedId}:${lenderId}`,
      new Date(startedAt + 2 * 60 * 1000).toISOString(),
      { issuers: state.issuers },
      state.statusLists,
      presentationNonces,
      startedAt,
    )
    presentationNonces = new Set(verification.nonceStore)
    const checks: { name: string; passed: boolean; reason: string }[] = toLenderVerificationChecks(verification.checks)
    if (!pepDecision.allow) checks.push({ name: 'pep', passed: false, reason: pepDecision.reason })
    lenderChecks.set(lenderId, checks)
    firstFailedCheck ??= checks.find((check) => !check.passed)
  }
  const personaRejection = !hasIncomeCredential && templateRun.rejection?.reason.toLowerCase().includes('income')
    ? templateRun.rejection
    : hasRiskFlag && templateRun.rejection?.reason.toLowerCase().includes('risk')
      ? templateRun.rejection
      : !hasIncomeCredential
        ? { reason: 'Income credential missing', lenderId: 'lender-a' }
        : hasRiskFlag
          ? { reason: 'Risk indicator flagged', lenderId: 'lender-a' }
          : undefined
  const rejection = firstFailedCheck
    ? { reason: firstFailedCheck.reason, lenderId: mandate.allowedLenders[0] ?? 'lender-a' }
    : personaRejection ?? (state.personaId !== 'rahul-das' ? { reason: 'No eligible offers are available for this synthetic persona.', lenderId: mandate.allowedLenders[0] ?? 'lender-a' } : undefined)
  const newOffers = rejection ? [] : offerTemplates.map((offer): Offer => ({
    ...offer,
    id: `${offer.id}-${startedId}`,
    runId: startedId,
    expiresAt: new Date(startedAt + 10 * 60 * 1000).toISOString(),
    outcome: 'sent',
  }))
  const started: AgentRun = { ...runTemplate, id: startedId, mandateId, status: 'running', steps: structuredClone(templateRun.steps), rejection }
  const requestTime = new Date().toISOString()
  const newRequests = (mandate.allowedLenders.length ? mandate.allowedLenders : ['lender-a', 'lender-b']).map((lenderId) => {
    const lender = state.lenders.find((item) => item.id === lenderId)
    const offer = newOffers.find((item) => item.lenderId === lenderId)
    const checks = lenderChecks.get(lenderId) ?? []
    const rejected = Boolean(rejection) || checks.some((check) => !check.passed) || lender?.status !== 'active'
    const requestId = `req-${started.id}-${lenderId}`
    return {
      id: requestId,
      lenderId,
      borrowerAlias: `Borrower #${state.personaId.toUpperCase().slice(0, 4)}`,
      subjectId: state.personaId,
      receivedAt: requestTime,
      status: rejected ? 'rejected' : offer ? 'offered' : 'verified',
      checks,
      disclosedClaims: !rejected && selectedCredentials.length ? ['KYC verified', `Income ≥ ₹${lender?.policy.minIncome.toLocaleString('en-IN') ?? '20,000'}`, 'Stable cashflow'] : [],
      withheldClaims: ['Employer name', 'Exact income', 'Raw statements'],
      underwriting: { foir: 31, riskScore: state.borrowers.find((item) => item.id === state.personaId)?.riskFlag ? 58 : 22, riskSegment: state.borrowers.find((item) => item.id === state.personaId)?.riskFlag ? 'MEDIUM' : 'LOW', riskBreakdown: [{ label: 'Income consistency', score: 8 }, { label: 'Active months', score: 7 }, { label: 'FOIR', score: 4 }, { label: 'Risk flags', score: 3 }], policyChecks: [{ rule: 'Minimum income', threshold: `₹${lender?.policy.minIncome.toLocaleString('en-IN') ?? '20,000'}`, value: (state.borrowers.find((item) => item.id === state.personaId)?.monthlyIncome ?? 0) >= (lender?.policy.minIncome ?? 20000) ? 'Met' : 'Below threshold', passed: (state.borrowers.find((item) => item.id === state.personaId)?.monthlyIncome ?? 0) >= (lender?.policy.minIncome ?? 20000) }, { rule: 'FOIR ceiling', threshold: `${lender?.policy.foirLimit ?? 50}%`, value: '31%', passed: (lender?.policy.foirLimit ?? 50) >= 31 }] },
      offerId: rejected ? undefined : offer?.id,
      credentialIds: selectedCredentials.map((credential) => credential.id),
      auditHash: makeHash(),
      result: rejected ? checks.find((check) => !check.passed)?.reason ?? rejection?.reason ?? 'Lender is not active.' : 'Verification passed',
    }
  })
  useDemoStore.setState((current) => ({ runs: [started, ...current.runs], offers: [...current.offers, ...newOffers], lenderRequests: [...newRequests, ...current.lenderRequests], runEvents: { ...current.runEvents, [started.id]: [] }, activeRunId: started.id }))
  return started
}

// Replaces GET /runs/:id/events (SSE).
export async function subscribeRun(runId: string) {
  await delay()
  return useDemoStore.getState().runs.find((run) => run.id === runId) ?? null
}

export async function getRunEvents(runId: string) {
  await delay()
  return useDemoStore.getState().runEvents[runId] ?? []
}

export async function recordRunEvent(runId: string, event: import('@/types').RunStep) {
  const state = useDemoStore.getState()
  const run = state.runs.find((item) => item.id === runId)
  if (!run) throw new Error(`Run ${runId} was not found.`)
  state.appendRunEvent(runId, event)
  if (event.pepRule) {
    await appendMockAuditEntry({
      actor: `agent:${runId}`,
      action: `run.${event.type}`,
      decision: event.decision ?? 'allow',
      rule: event.pepRule,
      timestamp: new Date().toISOString(),
    })
  }
  if (event.type === 'proof' && event.lenderId) {
    const mandate = state.mandates.find((item) => item.id === run.mandateId)
    if (!mandate) throw new Error(`Mandate for run ${runId} was not found.`)
    const categories = (event.claims ?? []).map((claim) => claim.toLowerCase().includes('kyc') ? 'kycStatus' : claim.toLowerCase().includes('income') ? 'incomeThreshold' : claim.toLowerCase().includes('cashflow') ? 'cashflowStability' : 'ageOver21')
    await addMockReceipt({ mandateId: mandate.id, lenderId: event.lenderId, categories, requestId: `req-${runId}-${event.lenderId}` })
  }
}

export async function setRunStatus(runId: string, status: string) {
  await delay()
  const state = useDemoStore.getState()
  if (!state.runs.some((run) => run.id === runId)) throw new Error(`Run ${runId} was not found.`)
  state.setRunStatus(runId, status)
}

// Replaces POST /runs/:id/accept.
export async function acceptOffer(runId: string, offerId: string, signedAcceptance: SignedAcceptance) {
  await delay()
  const parsedAcceptance = signedAcceptanceSchema.parse(signedAcceptance)
  signedAcceptance = {
    ...parsedAcceptance,
    typedData: {
      ...parsedAcceptance.typedData,
      domain: { ...parsedAcceptance.typedData.domain, verifyingContract: asHexAddress(parsedAcceptance.typedData.domain.verifyingContract) },
      message: {
        ...parsedAcceptance.typedData.message,
        mandateId: asHexBytes32(parsedAcceptance.typedData.message.mandateId),
        offerHash: asHexBytes32(parsedAcceptance.typedData.message.offerHash),
      },
    },
    signer: asHexAddress(parsedAcceptance.signer),
  }
  const state = useDemoStore.getState()
  const run = state.runs.find((item) => item.id === runId)
  const offer = state.offers.find((item) => item.id === offerId)
  if (!run || run.status === 'stopped' || run.status === 'rejected') throw new Error('This run is not eligible for offer acceptance.')
  if (!offer || offer.runId !== runId) throw new Error('Offer does not belong to this run.')
  if (!state.walletUnlocked || !state.walletVault || state.walletOwnerId !== run.borrowerId) throw new Error('Unlock the matching borrower wallet before accepting an offer.')
  const mandate = state.mandates.find((item) => item.id === run.mandateId)
  const borrower = state.borrowers.find((item) => item.id === run.borrowerId)
  if (!mandate || !borrower) throw new Error('The borrower mandate could not be found.')
  if (offer.outcome === 'accepted') throw new Error('This offer has already been accepted.')
  const { nonce } = validateAcceptance(signedAcceptance, {
    borrowerAddress: borrower.ethAddress,
    mandateId: mockBytes32(mandate.mandateHash),
    mandateStatus: mandate.status,
    mandateExpiresAt: mandate.expiresAt,
    offerHash: mockBytes32(offer.offerHash),
    offerExpiresAt: offer.expiresAt ?? new Date(Date.now() - 1).toISOString(),
    offerRunId: offer.runId,
    runId,
    runStatus: run.status,
    caller: 'human',
    nowSeconds: Math.floor(Date.now() / 1000),
    usedNonces: usedAcceptanceNonces,
  })
  const expectedSignature = await mockSignTypedData({ kind: 'Acceptance', payload: signedAcceptance.typedData }, signedAcceptance.signer)
  if (expectedSignature.signature !== signedAcceptance.signature) {
    throw protocolViolation('signature_invalid')
  }
  usedAcceptanceNonces.add(nonce)
  state.acceptOffer(runId, offerId)
  const timestamp = new Date().toISOString()
  const block = useDemoStore.getState().admin.chainStatus.blockHeight + 1
  const txHash = makeHash()
  state.addActivity({ id: `offer-accepted-${Date.now()}`, type: 'offer_accepted', mandateId: run.mandateId, lenderId: offer.lenderId, requestId: `req-${runId}-${offer.lenderId}`, timestamp, description: 'Borrower accepted the final offer terms', txHash, block })
  await appendMockAuditEntry({
    actor: `borrower:${run.borrowerId}`,
    action: 'offer.accept',
    decision: 'allow',
    rule: 'human_signature_required',
    timestamp,
  })
  state.addChainEvent({ id: `chain-offer-accepted-${Date.now()}`, type: 'OfferAccepted', txHash, block, timestamp, decoded: { offerId, lenderId: offer.lenderId, runId } })
  useDemoStore.setState((current) => ({ admin: { ...current.admin, chainStatus: { ...current.admin.chainStatus, blockHeight: block, dailyTransactionsUsed: current.admin.chainStatus.dailyTransactionsUsed + 1 } } }))
  return { runId, offerId, accepted: true as const, txHash }
}

// Replaces GET /activity.
export async function getActivity(borrowerId: string) {
  await delay()
  const state = useDemoStore.getState()
  const mandateIds = new Set(state.mandates.filter((item) => item.borrowerId === borrowerId).map((item) => item.id))
  return state.activity.filter((item) => !item.mandateId || mandateIds.has(String(item.mandateId)))
}

// Replaces GET /lenders/:id/requests.
export async function getLenderRequests(lenderId: string) {
  await delay()
  return useDemoStore.getState().lenderRequests.filter((request) => request.lenderId === lenderId)
}

// Replaces GET /audit/verify.
export async function verifyAuditChain() {
  await delay()
  const state = useDemoStore.getState()
  const entries = state.admin.simulateTampering
    ? tamperAuditEntry(state.auditLog, state.admin.auditTamperEntry)
    : state.auditLog
  const result = await verifyAuditChainHash(entries)
  return { ...result, entries: entries.length }
}

// Replaces chain RPC or indexer.
export async function getChainEvents(filter?: { type?: string; limit?: number }) {
  await delay()
  const { chainEvents, mandates } = useDemoStore.getState()
  const mandateIds = new Map(mandates.map((mandate) => [mandate.id, mandate.mandateHash]))
  const events = chainEvents
    .filter((event) => !filter?.type || event.type === filter.type)
    .map((event) => {
      const decoded = { ...event.decoded }
      const mandateId = decoded.mandateId
      if (typeof mandateId === 'string') {
        const mandateHash = mandateIds.get(mandateId)
        if (mandateHash) decoded.mandateId = mandateHash
        else if (!mandateId.startsWith('0x')) delete decoded.mandateId
      }
      delete decoded.requestId
      return { ...event, decoded }
    })
  return events.slice(0, filter?.limit ?? events.length)
}

export async function recordMockChainEvent(event: ChainEvent) {
  await delay()
  useDemoStore.getState().addChainEvent(event)
}

export async function addMockReceipt(input: { mandateId: string; lenderId: string; categories: string[]; requestId: string }) {
  const initialMandate = useDemoStore.getState().mandates.find((item) => item.id === input.mandateId)
  if (!initialMandate || initialMandate.status !== 'active') throw new Error('Disclosure was blocked because the mandate is inactive.')
  await delay()
  const state = useDemoStore.getState()
  const mandate = state.mandates.find((item) => item.id === input.mandateId)
  if (!mandate || mandate.status !== 'active' || !mandate.allowedLenders.includes(input.lenderId)) throw new Error('Disclosure was blocked because permission changed before receipt creation.')
  const block = state.admin.chainStatus.blockHeight + 1
  const receipt = { id: `receipt-${Date.now()}`, ...input, timestamp: new Date().toISOString(), commitmentHash: makeHash(), txHash: makeHash(), block }
  state.addActivity(receipt)
  const event: ChainEvent = { id: `chain-${Date.now()}`, type: 'DisclosureRecorded', txHash: receipt.txHash, block: receipt.block, timestamp: receipt.timestamp, decoded: { commitmentHash: receipt.commitmentHash } }
  state.addChainEvent(event)
  useDemoStore.setState((current) => ({ admin: { ...current.admin, chainStatus: { ...current.admin.chainStatus, blockHeight: block, dailyTransactionsUsed: current.admin.chainStatus.dailyTransactionsUsed + 1 } } }))
  return receipt
}

// Replaces GET /profiles; contains only synthetic profile information.
export async function getProfiles() { await delay(); return useDemoStore.getState().borrowers }

// Replaces GET /profiles/:id.
export async function getProfile(id: string) { await delay(); return useDemoStore.getState().borrowers.find((item) => item.id === id) ?? null }

// Credentials stay in the local browser wallet; this mock reads the wallet seed store.
export async function getCredentials(borrowerId: string) { await delay(); return useDemoStore.getState().credentials.filter((item) => item.subjectId === borrowerId) }

// Replaces GET /lenders.
export async function getLenders() { await delay(); return useDemoStore.getState().lenders }

// Replaces GET /issuers.
export async function getIssuers() { await delay(); return useDemoStore.getState().issuers }

export async function getIssuerSubjects() { await delay(); return useDemoStore.getState().borrowers }

// Issuance logs expose metadata only, never credential claims.
export async function getIssuedCredentials(issuerId: string): Promise<IssuedCredentialMetadata[]> {
  await delay()
  return useDemoStore.getState().credentials
    .filter((credential) => credential.issuerId === issuerId)
    .map((credential) => ({
      id: credential.id,
      issuerId: credential.issuerId,
      type: credential.type,
      subjectAlias: `Borrower #${credential.subjectId.toUpperCase().slice(0, 4)}`,
      status: credential.status,
      issuedAt: credential.issuedAt,
      validUntil: credential.validUntil,
      statusListIndex: credential.statusListIndex,
    }))
}

export async function getIssuerActivity(issuerId: string) {
  await delay()
  const credentialIds = new Set(useDemoStore.getState().credentials
    .filter((credential) => credential.issuerId === issuerId)
    .map((credential) => credential.id))
  return useDemoStore.getState().activity.filter((item) => item.credentialId && credentialIds.has(item.credentialId))
}

// Replaces GET /borrowers/:id/mandates.
export async function getMandates(borrowerId: string) { await delay(); return useDemoStore.getState().mandates.filter((item) => item.borrowerId === borrowerId) }

// Replaces GET /runs/:id/offers.
export async function getOffers(runId: string) { await delay(); return useDemoStore.getState().offers.filter((item) => item.runId === runId) }

export async function getPublicMandates() {
  await delay()
  return useDemoStore.getState().mandates.map(({ mandateHash, expiresAt, status, txHash }) => ({
    id: mandateHash, mandateHash, expiresAt, status, txHash,
  }))
}

export async function getPublicReceipts() {
  await delay()
  const state = useDemoStore.getState()
  const mandateHashes = new Map(state.mandates.map((mandate) => [mandate.id, mandate.mandateHash]))
  return state.activity
    .filter((item) => item.commitmentHash && item.lenderId)
    .map(({ id, lenderId, mandateId, requestId, timestamp, txHash, commitmentHash, block }) => ({
      id,
      lenderId,
      mandateId: mandateId ? mandateHashes.get(mandateId) : undefined,
      requestId,
      timestamp,
      txHash,
      commitmentHash,
      block,
    }))
}

// Replaces GET /admin/overview.
export async function getAdminOverview() { await delay(); return { ...useDemoStore.getState().admin, issuers: useDemoStore.getState().issuers, lenders: useDemoStore.getState().lenders } }

// Replaces GET /lenders/:id/policy.
export async function getPolicies(lenderId?: string) {
  await delay()
  return useDemoStore.getState().policies.filter((policy) => !lenderId || policy.lenderId === lenderId)
}

export async function getLenderOffers(lenderId: string) {
  await delay()
  return useDemoStore.getState().offers.filter((offer) => offer.lenderId === lenderId)
}

export async function getComplianceLog(lenderId: string) {
  await delay()
  return useDemoStore.getState().activity.filter((item) => item.lenderId === lenderId && item.requestId && item.categories)
}

export async function savePolicy(lenderId: string, values: { foirLimit?: number; feePercent?: number; minIncome?: number }) {
  await delay()
  const state = useDemoStore.getState()
  if (!state.lenders.some((lender) => lender.id === lenderId)) throw new Error(`Lender ${lenderId} was not found.`)
  if (!state.policies.some((policy) => policy.lenderId === lenderId)) throw new Error(`Policy for lender ${lenderId} was not found.`)
  state.saveLenderPolicy(lenderId, values)
}

export async function saveSettings(lenderId: string, values: Parameters<ReturnType<typeof useDemoStore.getState>['updateLenderSettings']>[1]) {
  await delay()
  if (!useDemoStore.getState().lenders.some((lender) => lender.id === lenderId)) throw new Error(`Lender ${lenderId} was not found.`)
  useDemoStore.getState().updateLenderSettings(lenderId, values)
}

export async function rotateApiKey(lenderId: string) {
  await delay()
  const state = useDemoStore.getState()
  if (!state.lenders.some((lender) => lender.id === lenderId)) throw new Error(`Lender ${lenderId} was not found.`)
  const suffix = Math.random().toString(16).slice(2, 6).toUpperCase()
  state.updateLenderSettings(lenderId, { apiKeyMasked: `sk_sanad_••••••••${suffix}` })
}

export async function approveRegistration(id: string, kind: 'issuer' | 'lender') {
  await delay()
  const state = useDemoStore.getState()
  const queue = kind === 'issuer' ? state.admin.queue.issuers : state.admin.queue.lenders
  if (!queue.includes(id)) throw new Error(`Pending ${kind} registration ${id} was not found.`)
  state.approveRegistration(id, kind)
}

export async function rejectRegistration(id: string, kind: 'issuer' | 'lender', reason: string) {
  const trimmedReason = reason.trim()
  if (!trimmedReason) throw new Error('A rejection reason is required.')
  await delay()
  const state = useDemoStore.getState()
  const queue = kind === 'issuer' ? state.admin.queue.issuers : state.admin.queue.lenders
  if (!queue.includes(id)) throw new Error(`Pending ${kind} registration ${id} was not found.`)
  state.rejectRegistration(id, kind, trimmedReason)
}

export async function setIssuerActive(id: string, active: boolean) {
  await delay()
  const state = useDemoStore.getState()
  if (!state.issuers.some((issuer) => issuer.id === id)) throw new Error(`Issuer ${id} was not found.`)
  state.updateIssuerStatus(id, active ? 'active' : 'suspended')
}

export async function setLenderActive(id: string, active: boolean) {
  await delay()
  const state = useDemoStore.getState()
  if (!state.lenders.some((lender) => lender.id === id)) throw new Error(`Lender ${id} was not found.`)
  state.updateLenderStatus(id, active ? 'active' : 'suspended')
}

export async function rotateIssuerKey(id: string) {
  await delay()
  if (!useDemoStore.getState().issuers.some((issuer) => issuer.id === id)) throw new Error(`Issuer ${id} was not found.`)
  useDemoStore.getState().rotateIssuerKey(id)
}

export async function setAuditTampering(enabled: boolean) {
  await delay()
  useDemoStore.getState().setSimulateTampering(enabled)
}

// Replaces GET /lab/attack-scenarios.
export async function getAttackScenarios() { await delay(); return useDemoStore.getState().attackScenarios }

// Replaces GET /audit.
export async function getAuditLog() {
  await delay()
  const state = useDemoStore.getState()
  return state.admin.simulateTampering
    ? tamperAuditEntry(state.auditLog, state.admin.auditTamperEntry)
    : state.auditLog
}

export type { AgentRun, Offer }
