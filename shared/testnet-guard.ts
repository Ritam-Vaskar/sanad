const MAINNET_CHAIN_IDS = new Set([1, 10, 56, 137, 8453, 42161])

function parseChainId(value: string | number, label: string): number {
  const text = String(value).trim()
  if (!/^\d+$/.test(text)) {
    throw new Error(`${label} must be a positive decimal chain ID.`)
  }

  const chainId = Number(text)
  if (!Number.isSafeInteger(chainId) || chainId < 1) {
    throw new Error(`${label} must be a positive safe-integer chain ID.`)
  }

  return chainId
}

export function assertAllowedTestnetChain(
  chainId: string | number,
  allowedChainIds: string | undefined,
): void {
  if (!allowedChainIds?.trim()) {
    throw new Error('ALLOWED_CHAIN_IDS must contain at least one testnet chain ID.')
  }

  const entries = allowedChainIds.split(',').map((entry) => entry.trim())
  if (entries.some((entry) => entry.length === 0)) {
    throw new Error('ALLOWED_CHAIN_IDS must be a comma-separated list of chain IDs.')
  }

  const allowed = entries.map((entry) => parseChainId(entry, 'ALLOWED_CHAIN_IDS'))
  if (allowed.some((id) => MAINNET_CHAIN_IDS.has(id))) {
    throw new Error('ALLOWED_CHAIN_IDS must not contain a mainnet chain ID.')
  }

  const requestedChainId = parseChainId(chainId, 'Chain ID')
  if (!allowed.includes(requestedChainId)) {
    throw new Error(`Chain ID ${requestedChainId} is not in ALLOWED_CHAIN_IDS.`)
  }
}
