import type { AcceptanceMessage, AcceptanceTypedData, MandateMessage, MandateTypedData, ProtocolDomain } from './types'

export function asHexAddress(value: string): `0x${string}` {
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) throw new Error('Expected a 20-byte hex address.')
  return value as `0x${string}`
}

export function getProtocolDomain(): ProtocolDomain {
  const chainId = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 84532)
  const verifyingContract = process.env.NEXT_PUBLIC_MANDATE_LEDGER_ADDRESS ?? '0x0000000000000000000000000000000000000000'
  if (!Number.isSafeInteger(chainId) || chainId < 1) throw new Error('NEXT_PUBLIC_CHAIN_ID must be a positive safe integer.')
  if (!/^0x[0-9a-fA-F]{40}$/.test(verifyingContract)) throw new Error('NEXT_PUBLIC_MANDATE_LEDGER_ADDRESS must be a 20-byte hex address.')
  return { name: 'Sanad', version: '1', chainId, verifyingContract: asHexAddress(verifyingContract) }
}

export const mandateEip712Fields = [
  { name: 'borrower', type: 'address' },
  { name: 'maxAmount', type: 'uint256' },
  { name: 'maxEmi', type: 'uint256' },
  { name: 'lendersHash', type: 'bytes32' },
  { name: 'disclosureMask', type: 'uint32' },
  { name: 'nonce', type: 'uint256' },
  { name: 'expiry', type: 'uint64' },
] as const

export const acceptanceEip712Fields = [
  { name: 'mandateId', type: 'bytes32' },
  { name: 'offerHash', type: 'bytes32' },
  { name: 'expiry', type: 'uint64' },
  { name: 'nonce', type: 'uint256' },
] as const

export function buildMandateTypedData(domain: ProtocolDomain, message: MandateMessage): MandateTypedData {
  return { domain, types: { Mandate: [...mandateEip712Fields] }, primaryType: 'Mandate', message }
}

export function buildAcceptanceTypedData(domain: ProtocolDomain, message: AcceptanceMessage): AcceptanceTypedData {
  return { domain, types: { Acceptance: [...acceptanceEip712Fields] }, primaryType: 'Acceptance', message }
}

export function canonicalTypedData(value: MandateTypedData | AcceptanceTypedData): string {
  return JSON.stringify(value)
}
