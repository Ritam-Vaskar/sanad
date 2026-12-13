import type { Credential } from '@/types'
import type { ProtocolRule } from '@/lib/protocol/rules'

export type PresentationCheckName =
  | 'signature'
  | 'issuer_trusted'
  | 'not_expired'
  | 'not_revoked'
  | 'key_binding'
  | 'nonce_unused'
  | 'audience_matches'
  | 'request_not_expired'

export type PresentationCheck = {
  name: PresentationCheckName
  rule: ProtocolRule
  passed: boolean
  reason: string
}

export type MockPresentation = {
  credentialId: string
  issuerId: string
  holderId: string
  signatureValid: boolean
  keyBindingValid: boolean
  statusIndex: number
  issuedAt: string
  validUntil: string
  nonce: string
  aud: string
}

export type PresentationRequest = {
  credentialId: string
  holderId: string
  nonce: string
  aud: string
  expiresAt: string
}

export type PresentationRegistry = {
  issuers: ReadonlyArray<{ id: string; registryStatus: string }>
}

export type PresentationStatusLists = ReadonlyArray<{
  issuerId: string
  bits: readonly number[]
}>

export type PresentationVerification = {
  valid: boolean
  checks: PresentationCheck[]
  nonceStore: ReadonlySet<string>
}

const CHECK_RULES: Array<{ name: PresentationCheckName; rule: ProtocolRule }> = [
  { name: 'signature', rule: 'signature_invalid' },
  { name: 'issuer_trusted', rule: 'issuer_not_in_registry' },
  { name: 'not_expired', rule: 'credential_expired' },
  { name: 'not_revoked', rule: 'credential_revoked' },
  { name: 'key_binding', rule: 'key_binding_invalid' },
  { name: 'nonce_unused', rule: 'nonce_already_used' },
  { name: 'audience_matches', rule: 'audience_mismatch' },
  { name: 'request_not_expired', rule: 'request_expired' },
]

function decodePresentation(value: string | MockPresentation): MockPresentation | null {
  if (typeof value !== 'string') return value
  try {
    const parsed: unknown = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object') return null
    return parsed as MockPresentation
  } catch {
    return null
  }
}

export function presentationForCredential(
  credential: Credential,
  holderId: string,
  nonce: string,
  aud: string,
): MockPresentation {
  return {
    credentialId: credential.id,
    issuerId: credential.issuerId,
    holderId: credential.subjectId,
    signatureValid: true,
    keyBindingValid: credential.subjectId === holderId,
    statusIndex: credential.statusListIndex,
    issuedAt: credential.issuedAt,
    validUntil: credential.validUntil,
    nonce,
    aud,
  }
}

export function verifyPresentation(
  presentationInput: string | MockPresentation,
  request: PresentationRequest,
  registry: PresentationRegistry,
  statusLists: PresentationStatusLists,
  nonceStore: ReadonlySet<string>,
  now = Date.now(),
): PresentationVerification {
  const presentation = decodePresentation(presentationInput)
  const nonceKey = `${request.aud}:${request.nonce}`
  const list = presentation
    ? statusLists.find((candidate) => candidate.issuerId === presentation.issuerId)
    : undefined
  const statusBit = presentation ? list?.bits[presentation.statusIndex] : undefined
  const issuer = presentation
    ? registry.issuers.find((candidate) => candidate.id === presentation.issuerId)
    : undefined

  const outcomes: Record<PresentationCheckName, { passed: boolean; reason: string }> = {
    signature: {
      passed: Boolean(presentation?.signatureValid),
      reason: presentation?.signatureValid
        ? 'Issuer signature and disclosed claims are intact.'
        : 'Credential signature is missing or invalid.',
    },
    issuer_trusted: {
      passed: issuer?.registryStatus === 'active',
      reason: issuer?.registryStatus === 'active'
        ? 'Credential issuer is active in the trusted registry.'
        : 'Credential issuer is not active in the trusted registry.',
    },
    not_expired: {
      passed: Boolean(presentation && Date.parse(presentation.validUntil) > now && Date.parse(presentation.issuedAt) <= now),
      reason: presentation && Date.parse(presentation.validUntil) > now && Date.parse(presentation.issuedAt) <= now
        ? 'Credential is within its validity period.'
        : 'Credential is expired, not yet valid, or has invalid dates.',
    },
    not_revoked: {
      passed: presentation?.credentialId === request.credentialId && statusBit === 0,
      reason: statusBit === 0
        ? 'Credential status-list bit is clear.'
        : statusBit === 1
          ? 'Credential is revoked in its status list.'
          : 'Credential status-list entry is unavailable.',
    },
    key_binding: {
      passed: Boolean(
        presentation?.keyBindingValid &&
        presentation.holderId === request.holderId,
      ),
      reason:
        presentation?.keyBindingValid && presentation.holderId === request.holderId
          ? 'Presentation is bound to the expected holder.'
          : 'Presentation holder key does not match the request.',
    },
    nonce_unused: {
      passed: presentation?.nonce === request.nonce && !nonceStore.has(nonceKey),
      reason: presentation?.nonce !== request.nonce
        ? 'Presentation nonce does not match the request.'
        : nonceStore.has(nonceKey)
        ? 'Presentation nonce has already been used for this audience.'
        : 'Presentation nonce has not been used.',
    },
    audience_matches: {
      passed: presentation?.aud === request.aud,
      reason: presentation?.aud === request.aud
        ? 'Presentation audience matches the lender request.'
        : 'Presentation audience does not match the lender request.',
    },
    request_not_expired: {
      passed: Date.parse(request.expiresAt) > now,
      reason: Date.parse(request.expiresAt) > now
        ? 'Presentation request is within its validity window.'
        : 'Presentation request has expired or has an invalid expiry.',
    },
  }

  const checks = CHECK_RULES.map(({ name, rule }) => ({
    name,
    rule,
    ...outcomes[name],
  }))
  const valid = checks.every((check) => check.passed)
  const nextNonceStore = new Set(nonceStore)
  if (valid) nextNonceStore.add(nonceKey)
  return { valid, checks, nonceStore: nextNonceStore }
}

export function verifyCredentialSet(
  credentials: readonly Credential[],
  holderId: string,
  aud: string,
  requestNonce: string,
  requestExpiresAt: string,
  registry: PresentationRegistry,
  statusLists: PresentationStatusLists,
  initialNonceStore: ReadonlySet<string>,
  now = Date.now(),
): PresentationVerification {
  const candidates = credentials.length > 0
    ? credentials
    : [{
        id: 'missing-credential',
        subjectId: holderId,
        issuerId: 'missing-issuer',
        statusListIndex: -1,
        issuedAt: '',
        validUntil: '',
        status: 'revoked' as const,
        type: 'KycCredential' as const,
        claims: [],
      }]
  let nonceStore = new Set(initialNonceStore)
  const results = candidates.map((credential, index) => {
    const request: PresentationRequest = {
      credentialId: credential.id,
      holderId,
      nonce: `${requestNonce}:${index}`,
      aud,
      expiresAt: requestExpiresAt,
    }
    const presentation = presentationForCredential(credential, holderId, request.nonce, aud)
    if (credential.id === 'missing-credential') presentation.signatureValid = false
    const result = verifyPresentation(presentation, request, registry, statusLists, nonceStore, now)
    nonceStore = new Set(result.nonceStore)
    return result
  })

  const checks = CHECK_RULES.map(({ name, rule }) => {
    const firstFailure = results.flatMap((result) => result.checks).find((check) => check.name === name && !check.passed)
    const firstSuccess = results.flatMap((result) => result.checks).find((check) => check.name === name)
    return {
      name,
      rule,
      passed: !firstFailure,
      reason: firstFailure?.reason ?? firstSuccess?.reason ?? 'No credential was available for verification.',
    }
  })
  return { valid: checks.every((check) => check.passed), checks, nonceStore }
}

export function toLenderVerificationChecks(checks: readonly PresentationCheck[]) {
  return checks.map((check) => ({
    name: check.name,
    passed: check.passed,
    reason: check.reason,
  }))
}
