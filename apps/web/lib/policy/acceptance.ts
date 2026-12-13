import type { SignedAcceptance } from '@/lib/protocol/types'
import { acceptanceEip712Fields } from '@/lib/protocol/typed-data'
import { protocolViolation } from '@/lib/protocol/rules'

export type AcceptanceContext = {
  borrowerAddress: string
  mandateId: string
  mandateStatus: string
  mandateExpiresAt: string
  offerHash: string
  offerExpiresAt: string
  offerRunId: string
  runId: string
  runStatus: string
  caller: 'human' | 'agent'
  nowSeconds: number
  usedNonces: ReadonlySet<string>
}

function isUint(value: string, bits: number): boolean {
  try {
    return /^[0-9]+$/.test(value) && BigInt(value) < (BigInt(1) << BigInt(bits))
  } catch {
    return false
  }
}

export function validateAcceptance(
  signedAcceptance: SignedAcceptance,
  context: AcceptanceContext,
): { nonce: string } {
  if (!signedAcceptance.signature || signedAcceptance.typedData.primaryType !== 'Acceptance') {
    throw protocolViolation('human_signature_required')
  }

  const { typedData } = signedAcceptance
  if (
    typedData.domain.name !== 'Sanad' ||
    typedData.domain.version !== '1' ||
    !Number.isSafeInteger(typedData.domain.chainId) ||
    typedData.domain.chainId < 1 ||
    !/^0x[0-9a-fA-F]{40}$/.test(typedData.domain.verifyingContract) ||
    JSON.stringify(typedData.types.Acceptance) !== JSON.stringify(acceptanceEip712Fields)
  ) {
    throw protocolViolation('signature_invalid')
  }
  if (
    typedData.message.mandateId !== context.mandateId ||
    typedData.message.offerHash !== context.offerHash
  ) {
    throw protocolViolation('signature_invalid')
  }
  if (signedAcceptance.signer.toLowerCase() !== context.borrowerAddress.toLowerCase()) {
    throw protocolViolation('signature_invalid')
  }
  if (context.caller !== 'human') throw protocolViolation('human_signature_required')
  if (context.mandateStatus !== 'active') throw protocolViolation('mandate_revoked')
  if (Date.parse(context.mandateExpiresAt) <= context.nowSeconds * 1000) {
    throw protocolViolation('mandate_expired')
  }
  if (Date.parse(context.offerExpiresAt) <= context.nowSeconds * 1000) {
    throw protocolViolation('request_expired')
  }
  if (context.runStatus === 'stopped' || context.runStatus === 'rejected') {
    throw protocolViolation('action_not_allowed')
  }
  if (context.offerRunId !== context.runId) throw protocolViolation('signature_invalid')
  if (
    !isUint(typedData.message.expiry, 64) ||
    Number(typedData.message.expiry) <= context.nowSeconds ||
    Number(typedData.message.expiry) > Math.floor(Date.parse(context.offerExpiresAt) / 1000)
  ) {
    throw protocolViolation('human_signature_required')
  }
  if (!isUint(typedData.message.nonce, 256) || context.usedNonces.has(typedData.message.nonce)) {
    throw protocolViolation('nonce_already_used')
  }
  return { nonce: typedData.message.nonce }
}
