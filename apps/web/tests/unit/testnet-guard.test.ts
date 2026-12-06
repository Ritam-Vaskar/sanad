import { describe, expect, it } from 'vitest'
import { assertAllowedTestnetChain } from '../../../../shared/testnet-guard'

describe('testnet chain guard', () => {
  it('allows a chain ID present in the testnet allowlist', () => {
    expect(() => assertAllowedTestnetChain(11155111, '11155111,84532')).not.toThrow()
  })

  it('rejects a chain ID not present in the allowlist', () => {
    expect(() => assertAllowedTestnetChain(1, '11155111')).toThrow(
      'Chain ID 1 is not in ALLOWED_CHAIN_IDS.',
    )
  })

  it.each([1, 10, 56, 137, 8453, 42161])(
    'rejects mainnet chain ID %i in the allowlist even when a testnet is requested',
    (mainnetChainId) => {
      expect(() => assertAllowedTestnetChain(11155111, `11155111,${mainnetChainId}`)).toThrow(
        'ALLOWED_CHAIN_IDS must not contain a mainnet chain ID.',
      )
    },
  )

  it('rejects an empty or malformed allowlist', () => {
    expect(() => assertAllowedTestnetChain(11155111, '')).toThrow(
      'ALLOWED_CHAIN_IDS must contain at least one testnet chain ID.',
    )
    expect(() => assertAllowedTestnetChain(11155111, '11155111,')).toThrow(
      'ALLOWED_CHAIN_IDS must be a comma-separated list of chain IDs.',
    )
  })
})
