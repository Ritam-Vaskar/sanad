export type ProtocolDomain = {
  name: 'Sanad'
  version: '1'
  chainId: number
  verifyingContract: `0x${string}`
}

export type Eip712TypeField = { name: string; type: string }

export type TypedData<Message> = {
  domain: ProtocolDomain
  types: Record<string, Eip712TypeField[]>
  primaryType: string
  message: Message
}

export type MandateMessage = {
  borrower: `0x${string}`
  maxAmount: string
  maxEmi: string
  lendersHash: `0x${string}`
  disclosureMask: number
  nonce: string
  expiry: string
}

export type AcceptanceMessage = {
  mandateId: `0x${string}`
  offerHash: `0x${string}`
  expiry: string
  nonce: string
}

export type MandateTypedData = TypedData<MandateMessage> & { primaryType: 'Mandate' }
export type AcceptanceTypedData = TypedData<AcceptanceMessage> & { primaryType: 'Acceptance' }

export type SignedAcceptance = {
  typedData: AcceptanceTypedData
  signature: string
  signer: `0x${string}`
}

export type StandardApiError = {
  code: string
  message: string
  rule?: string
}
