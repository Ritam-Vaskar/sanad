import type { SignedAcceptance } from './types'
import { protocolViolation } from './rules'
import { acceptanceEip712Fields, asHexAddress } from './typed-data'

export type AcceptanceContext = {
  borrowerAddress: string
  mandateId: string
  mandateStatus: string
  mandateExpiresAt: string
  offerHash: string
  offerRunId: string
  runId: string
  runStatus: string
  caller: 'human' | 'agent'
  nowSeconds: number
  usedNonces: ReadonlySet<string>
}

export function mockBytes32(value: string): `0x${string}` {
  const bytes = new TextEncoder().encode(value)
  if (bytes.length > 32) throw new Error('Mock protocol identifiers must fit in bytes32.')
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `0x${hex.padEnd(64, '0')}` as `0x${string}`
}

export function asHexBytes32(value: string): `0x${string}` {
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) throw new Error('Expected a 32-byte hex value.')
  return value as `0x${string}`
}

export function asMockAddress(value: string): `0x${string}` {
  return asHexAddress(value)
}

export function validateAcceptance(
  signedAcceptance: SignedAcceptance,
  context: AcceptanceContext,
): { nonce: string } {
  const { typedData } = signedAcceptance
  if (!signedAcceptance.signature || typedData.primaryType !== 'Acceptance') {
    throw protocolViolation('human_signature_required')
  }
  if (
    typedData.domain.name !== 'Sanad' ||
    typedData.domain.version !== '1' ||
    typedData.domain.chainId < 1 ||
    !/^0x[0-9a-fA-F]{40}$/.test(typedData.domain.verifyingContract) ||
    JSON.stringify(typedData.types.Acceptance) !== JSON.stringify(acceptanceEip712Fields)
  ) {
    throw protocolViolation('signature_invalid')
  }
  if (typedData.message.mandateId !== context.mandateId || typedData.message.offerHash !== context.offerHash) {
    throw protocolViolation('signature_invalid')
  }
  if (signedAcceptance.signer.toLowerCase() !== context.borrowerAddress.toLowerCase()) {
    throw protocolViolation('signature_invalid')
  }
  if (context.caller === 'agent') throw protocolViolation('human_signature_required')
  if (context.mandateStatus !== 'active') throw protocolViolation('mandate_revoked')
  if (Date.parse(context.mandateExpiresAt) <= context.nowSeconds * 1000) throw protocolViolation('mandate_expired')
  if (context.runStatus === 'stopped' || context.runStatus === 'rejected') throw protocolViolation('action_not_allowed')
  if (context.offerRunId !== context.runId) throw protocolViolation('signature_invalid')
  if (!/^[0-9]+$/.test(typedData.message.expiry) || !isUint(typedData.message.expiry, 64) || Number(typedData.message.expiry) <= context.nowSeconds) {
    throw protocolViolation('human_signature_required')
  }
  if (!/^[0-9]+$/.test(typedData.message.nonce) || !isUint(typedData.message.nonce, 256) || context.usedNonces.has(typedData.message.nonce)) {
    throw protocolViolation('nonce_already_used')
  }
  return { nonce: typedData.message.nonce }
}

function isUint(value: string, bits: number): boolean {
  try {
    return BigInt(value) < (BigInt(1) << BigInt(bits))
  } catch {
    return false
  }
}
