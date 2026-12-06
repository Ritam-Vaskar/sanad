import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { TypedDataEncoder, verifyTypedData } from 'ethers'
import vectors from '../../../../shared/test-vectors/eip712.json'
import { createCredentialApp } from '../../../../services/credential/src/app'
import { LiveWalletProvider } from '@/lib/wallet/live'
import { loadKeystoreRecord, listEncryptedCredentials } from '@/lib/wallet/indexeddb'
import { getLiveWalletProvider, getWalletProvider } from '@/lib/wallet/use-wallet'
import { buildAcceptanceTypedData, buildMandateTypedData } from '@/lib/protocol/typed-data'
import type { AcceptanceMessage, MandateMessage } from '@/lib/protocol/types'

let baseUrl = ''
let closeCredentialApp: (() => Promise<void>) | null = null

beforeAll(async () => {
  const bound = createCredentialApp({
    logger: false,
    baseUrl: 'http://127.0.0.1',
  })
  await bound.app.listen({ port: 0, host: '127.0.0.1' })
  const addr2 = bound.app.server.address()
  if (!addr2 || typeof addr2 === 'string') {
    throw new Error('Failed to bind credential server.')
  }
  baseUrl = `http://127.0.0.1:${addr2.port}`
  closeCredentialApp = () => bound.app.close()
})

afterAll(async () => {
  if (closeCredentialApp) {
    await closeCredentialApp()
  }
})

describe('LiveWalletProvider (browser wallet library)', () => {
  let idbFactory: IDBFactory
  let wallet: LiveWalletProvider
  let routeCredentialFetch: typeof fetch

  beforeEach(() => {
    idbFactory = new IDBFactory()
    routeCredentialFetch = (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const localStatusUrl = rawUrl.replace(/^http:\/\/127\.0\.0\.1(?=\/)/, baseUrl)
      const didDocumentMatch = /^https:\/\/(kyc|gig|aa)\.sanad\.demo\/\.well-known\/did\.json$/.exec(
        localStatusUrl,
      )
      const rewritten = didDocumentMatch
        ? `${baseUrl}/${didDocumentMatch[1]}/.well-known/did.json`
        : localStatusUrl
      return globalThis.fetch(rewritten, init)
    }
    wallet = new LiveWalletProvider({ idbFactory, fetchFn: routeCredentialFetch })
  })

  it('keeps the wallet group mock by default and selects the shared live provider only when enabled', () => {
    const previousMode = process.env.NEXT_PUBLIC_API_MODE
    const previousGroups = process.env.NEXT_PUBLIC_LIVE_GROUPS
    try {
      process.env.NEXT_PUBLIC_API_MODE = 'mock'
      process.env.NEXT_PUBLIC_LIVE_GROUPS = 'wallet'
      expect(getWalletProvider()).not.toBe(getLiveWalletProvider())

      process.env.NEXT_PUBLIC_API_MODE = 'live'
      process.env.NEXT_PUBLIC_LIVE_GROUPS = 'wallet,chain'
      expect(getWalletProvider()).toBe(getLiveWalletProvider())

      process.env.NEXT_PUBLIC_LIVE_GROUPS = 'chain'
      expect(getWalletProvider()).not.toBe(getLiveWalletProvider())
    } finally {
      if (previousMode === undefined) delete process.env.NEXT_PUBLIC_API_MODE
      else process.env.NEXT_PUBLIC_API_MODE = previousMode
      if (previousGroups === undefined) delete process.env.NEXT_PUBLIC_LIVE_GROUPS
      else process.env.NEXT_PUBLIC_LIVE_GROUPS = previousGroups
    }
  })

  it('creates an encrypted secp256k1 keystore in IndexedDB, locks, and rejects wrong passphrases', async () => {
    await wallet.createWallet('strong-pass-123')
    const identity = wallet.getIdentity()
    expect(identity).not.toBeNull()
    expect(identity?.did).toMatch(/^did:key:zQ3sh/)
    expect(identity?.address).toMatch(/^0x[0-9a-fA-F]{40}$/)
    expect(identity?.publicKey.crv).toBe('secp256k1')

    const stored = await loadKeystoreRecord(idbFactory)
    expect(stored).not.toBeNull()
    expect(JSON.stringify(stored)).not.toContain('strong-pass-123')
    expect(JSON.stringify(stored)).not.toContain('privateKeyHex')

    // Lock clears in-memory signing key
    wallet.lock()
    expect(wallet.getIdentity()).toBeNull()
    await expect(wallet.signTypedData('Mandate', vectors.mandates[0].message)).rejects.toThrow(/locked/i)

    // Wrong passphrase fails AES-GCM decryption
    await expect(wallet.unlock('wrong-passphrase')).rejects.toThrow(/Incorrect passphrase/i)

    // Correct passphrase restores identical identity
    await wallet.unlock('strong-pass-123')
    expect(wallet.getIdentity()).toEqual(identity)

    // Each wallet uses a fresh random per-wallet salt
    const idbFactory2 = new IDBFactory()
    const wallet2 = new LiveWalletProvider({ idbFactory: idbFactory2 })
    await wallet2.createWallet('strong-pass-123')
    const stored2 = await loadKeystoreRecord(idbFactory2)
    expect(stored2?.vault.salt).not.toBe(stored?.vault.salt)
    await expect(wallet.createWallet('another-passphrase')).rejects.toThrow(/already exists/i)
  })

  it('reproduces all EIP-712 test vector digests and signs Mandate and Acceptance typed data', async () => {
    for (const item of vectors.mandates) {
      const typed = buildMandateTypedData(
        vectors.domain as Parameters<typeof buildMandateTypedData>[0],
        item.message as MandateMessage,
      )
      const digest = TypedDataEncoder.hash(typed.domain, typed.types, typed.message)
      expect(digest).toBe(item.expectedDigest)
    }

    for (const item of vectors.acceptances) {
      const typed = buildAcceptanceTypedData(
        vectors.domain as Parameters<typeof buildAcceptanceTypedData>[0],
        item.message as AcceptanceMessage,
      )
      const digest = TypedDataEncoder.hash(typed.domain, typed.types, typed.message)
      expect(digest).toBe(item.expectedDigest)
    }

    await wallet.createWallet('strong-pass-123')
    const identity = wallet.getIdentity()!

    const mandateTyped = buildMandateTypedData(
      vectors.domain as Parameters<typeof buildMandateTypedData>[0],
      vectors.mandates[0].message as MandateMessage,
    )
    const mandateSig = await wallet.signTypedData('Mandate', mandateTyped)
    expect(verifyTypedData(mandateTyped.domain, mandateTyped.types, mandateTyped.message, mandateSig)).toBe(
      identity.address,
    )

    const acceptanceTyped = buildAcceptanceTypedData(
      vectors.domain as Parameters<typeof buildAcceptanceTypedData>[0],
      vectors.acceptances[0].message as AcceptanceMessage,
    )
    const acceptanceSig = await wallet.signTypedData('Acceptance', acceptanceTyped)
    expect(
      verifyTypedData(acceptanceTyped.domain, acceptanceTyped.types, acceptanceTyped.message, acceptanceSig),
    ).toBe(identity.address)
  })

  it('issues from credential service, encrypts in IndexedDB, presents selectively without undisclosed claims, and passes POST /verify', async () => {
    await wallet.createWallet('rahul-wallet-pass')
    const identity = wallet.getIdentity()!

    // 1. Issue GigIncomeCredential from credential service
    const issueRes = await fetch(`${baseUrl}/issue/income`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        subjectDid: identity.did,
        subjectJwk: identity.publicKey,
        profileId: 'rahul-das',
      }),
    })
    expect(issueRes.status).toBe(201)
    const issued = (await issueRes.json()) as {
      sdJwt: string
      status: { status_list: { idx: number; uri: string } }
    }

    // 2. Store encrypted credential in IndexedDB
    const storedMeta = await wallet.addCredential(issued.sdJwt)
    expect(storedMeta.type).toBe('GigIncomeCredential')
    expect(storedMeta.status).toBe('active')

    const encryptedRows = await listEncryptedCredentials(idbFactory)
    expect(encryptedRows).toHaveLength(1)
    expect(JSON.stringify(encryptedRows[0])).not.toContain('Demo Gig Platform Pvt Ltd')
    expect(JSON.stringify(encryptedRows[0])).not.toContain(issued.sdJwt)

    // 3. List credentials with live status check
    const listed = await wallet.listCredentials()
    expect(listed).toHaveLength(1)
    expect(listed[0].status).toBe('active')
    expect(listed[0].claims.some((c) => c.key === 'employerName')).toBe(true)

    // 4. Present only incomeThreshold, currency, qualifies (employerName & platformName undisclosed)
    const nonce = 'nonce-wallet-integration-1'
    const aud = 'did:web:quickrepair.sanad.demo'
    const presentation = await wallet.present(
      storedMeta.id,
      ['incomeThreshold', 'currency', 'qualifies'],
      { nonce, aud },
    )

    // Prove undisclosed claims are completely absent from the presentation string
    const disclosures = presentation.split('~').slice(1, -1)
    expect(disclosures).toHaveLength(3)
    const decodedKeys = disclosures.map((d) => {
      const arr = JSON.parse(Buffer.from(d, 'base64url').toString('utf8')) as [string, string, unknown]
      return arr[1]
    })
    expect(decodedKeys.sort()).toEqual(['currency', 'incomeThreshold', 'qualifies'])
    expect(decodedKeys).not.toContain('employerName')
    expect(decodedKeys).not.toContain('platformName')
    expect(presentation).not.toContain('Demo Gig Platform Pvt Ltd')

    // 5. POST /verify on the credential service passes all 7 checks
    const verifyRes = await fetch(`${baseUrl}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        presentation,
        expectedNonce: nonce,
        expectedAud: aud,
      }),
    })
    expect(verifyRes.status).toBe(200)
    const verifyBody = (await verifyRes.json()) as {
      valid: boolean
      checks: Array<{ name: string; passed: boolean }>
      disclosedClaims: Record<string, unknown>
    }
    expect(verifyBody.valid).toBe(true)
    expect(verifyBody.checks.every((c) => c.passed)).toBe(true)
    expect(verifyBody.disclosedClaims).toEqual({
      incomeThreshold: 25000,
      currency: 'INR',
      qualifies: true,
    })

    // 6. Revoke credential on service and verify listCredentials() live status reflects 'revoked'
    const revokeRes = await fetch(`${baseUrl}/revoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        issuer: 'gig',
        listId: '1',
        index: issued.status.status_list.idx,
      }),
    })
    expect(revokeRes.status).toBe(200)

    const listedAfterRevoke = await wallet.listCredentials()
    expect(listedAfterRevoke[0].status).toBe('revoked')

    const invalidStatusWallet = new LiveWalletProvider({
      idbFactory,
      fetchFn: async (input, init) => {
        const response = await routeCredentialFetch(input, init)
        const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        if (rawUrl.includes('/status/')) {
          const jwt = await response.text()
          const parts = jwt.split('.')
          parts[2] = `${parts[2][0] === 'A' ? 'B' : 'A'}${parts[2].slice(1)}`
          return new Response(parts.join('.'), {
            status: response.status,
            headers: response.headers,
          })
        }
        return response
      },
    })
    await invalidStatusWallet.unlock('rahul-wallet-pass')
    await expect(invalidStatusWallet.listCredentials()).rejects.toThrow(/signature is invalid/i)
    invalidStatusWallet.lock()
  })
})
