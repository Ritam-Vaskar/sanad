import { SdJwtInstance, decodeSdJwt, unpack } from '@sd-jwt/core'
import { Wallet, sha256, toUtf8Bytes, type SigningKey } from 'ethers'
import {
  buildAcceptanceTypedData,
  buildMandateTypedData,
  getProtocolDomain,
} from '@/lib/protocol/typed-data'
import type {
  AcceptanceMessage,
  AcceptanceTypedData,
  MandateMessage,
  MandateTypedData,
} from '@/lib/protocol/types'
import type { Claim, CredentialStatus, WalletVault } from '@/types'
import {
  base64UrlToBytes,
  bytesToBase64,
  decryptWithAesGcm,
  deriveAesGcmKey,
  deriveIdentityFromPrivateKey,
  encryptWithAesGcm,
  generateRandomSecp256k1Wallet,
  gunzipBytes,
  readStatusBit,
  sha256Hasher,
  signJwsEs256kWithEthers,
  verifyJwsEs256k,
} from './crypto'
import {
  clearWalletDb,
  listEncryptedCredentials,
  loadEncryptedCredential,
  loadKeystoreRecord,
  saveEncryptedCredential,
  saveKeystoreRecord,
  type StoredKeystoreRecord,
} from './indexeddb'
import type { SignKind, WalletCredential, WalletIdentity, WalletProvider } from './types'

interface DecryptedCredentialRecord {
  id: string
  sdjwt: string
  addedAt: string
}

export interface LiveWalletOptions {
  idbFactory?: IDBFactory
  fetchFn?: typeof fetch
  nowSeconds?: () => number
}

interface DidWebDocument {
  id: string
  verificationMethod?: Array<{
    id: string
    controller: string
    publicKeyJwk: JsonWebKey
  }>
}

interface CompactJwtHeader {
  alg?: string
  typ?: string
  kid?: string
}

const RESERVED_CLAIMS = new Set([
  'iss',
  'sub',
  'iat',
  'exp',
  'nbf',
  'aud',
  'jti',
  'cnf',
  'vct',
  'vct#integrity',
  'status',
  '_sd',
  '_sd_alg',
])

const NEVER_SHARED_BY_DEFAULT = new Set(['employerName', 'averageMonthlyInflows'])

function isClaimValue(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

function formatClaimLabel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/^./, (ch) => ch.toUpperCase())
}

function isTypedDataEnvelope(
  kind: SignKind,
  payload: unknown,
): payload is MandateTypedData | AcceptanceTypedData {
  if (!payload || typeof payload !== 'object') return false
  const candidate = payload as Record<string, unknown>
  return (
    candidate.primaryType === kind &&
    typeof candidate.domain === 'object' &&
    typeof candidate.types === 'object' &&
    typeof candidate.message === 'object'
  )
}

export class LiveWalletProvider implements WalletProvider {
  private readonly idbFactory?: IDBFactory
  private readonly fetchFn: typeof fetch
  private readonly nowSeconds: () => number

  private signingKey: SigningKey | null = null
  private aesKey: CryptoKey | null = null
  private identity: WalletIdentity | null = null
  private keystoreRecord: StoredKeystoreRecord | null = null

  constructor(options?: LiveWalletOptions) {
    this.idbFactory = options?.idbFactory
    this.fetchFn = options?.fetchFn ?? ((...args) => globalThis.fetch(...args))
    this.nowSeconds = options?.nowSeconds ?? (() => Math.floor(Date.now() / 1000))
  }

  private assertUnlocked(): { signingKey: SigningKey; aesKey: CryptoKey; identity: WalletIdentity } {
    if (!this.signingKey || !this.aesKey || !this.identity) {
      throw new Error('Wallet is locked. Unlock your wallet before continuing.')
    }
    return {
      signingKey: this.signingKey,
      aesKey: this.aesKey,
      identity: this.identity,
    }
  }

  async createWallet(passphrase: string): Promise<void> {
    if (passphrase.trim().length < 6) {
      throw new Error('Use a passphrase with at least 6 characters.')
    }
    if (!globalThis.crypto?.getRandomValues) {
      throw new Error('WebCrypto is unavailable in this environment.')
    }
    if (await loadKeystoreRecord(this.idbFactory)) {
      throw new Error('A wallet already exists in IndexedDB. Unlock it instead.')
    }

    const generated = generateRandomSecp256k1Wallet()
    const salt = new Uint8Array(new ArrayBuffer(16))
    globalThis.crypto.getRandomValues(salt)

    const aesKey = await deriveAesGcmKey(passphrase, salt)
    const encryptedKey = await encryptWithAesGcm(
      aesKey,
      JSON.stringify({ privateKeyHex: generated.privateKeyHex }),
    )

    const record: StoredKeystoreRecord = {
      id: 'primary',
      did: generated.did,
      address: generated.address,
      vault: {
        salt: bytesToBase64(salt),
        iv: encryptedKey.iv,
        ciphertext: encryptedKey.ciphertext,
        publicKey: generated.publicKey,
      },
      createdAt: new Date().toISOString(),
    }

    await saveKeystoreRecord(record, this.idbFactory)

    this.signingKey = generated.signingKey
    this.aesKey = aesKey
    this.keystoreRecord = record
    this.identity = {
      did: generated.did,
      address: generated.address,
      publicKey: generated.publicKey,
    }
  }

  async unlock(passphrase: string): Promise<void> {
    this.lock()
    const record = await loadKeystoreRecord(this.idbFactory)
    if (!record) {
      throw new Error('No wallet found in IndexedDB. Create one first.')
    }

    try {
      const salt = Uint8Array.from(atob(record.vault.salt), (c) => c.charCodeAt(0))
      const saltBuf = new Uint8Array(new ArrayBuffer(salt.length))
      saltBuf.set(salt)
      const aesKey = await deriveAesGcmKey(passphrase, saltBuf)
      const plaintext = await decryptWithAesGcm(aesKey, record.vault.iv, record.vault.ciphertext)
      const parsed = JSON.parse(plaintext) as { privateKeyHex?: string }
      if (!parsed.privateKeyHex) {
        throw new Error('Invalid keystore payload.')
      }
      const derived = deriveIdentityFromPrivateKey(parsed.privateKeyHex)
      if (derived.address !== record.address || derived.did !== record.did) {
        throw new Error('Decrypted key does not match stored identity.')
      }

      this.signingKey = derived.signingKey
      this.aesKey = aesKey
      this.keystoreRecord = record
      this.identity = {
        did: derived.did,
        address: derived.address,
        publicKey: derived.publicKey,
      }
    } catch {
      this.lock()
      throw new Error('Incorrect passphrase or damaged wallet backup.')
    }
  }

  lock(): void {
    this.signingKey = null
    this.aesKey = null
    this.identity = null
  }

  getIdentity(): WalletIdentity | null {
    return this.identity
  }

  getEncryptedBackup(): { ownerId: string | null; vault: WalletVault } | null {
    if (!this.keystoreRecord) return null
    return {
      ownerId: this.keystoreRecord.did,
      vault: this.keystoreRecord.vault,
    }
  }

  async addCredential(sdjwt: string): Promise<WalletCredential> {
    const { aesKey, identity } = this.assertUnlocked()
    const decoded = await decodeSdJwt(sdjwt, sha256Hasher)
    const cnfJwk = (decoded.jwt.payload.cnf as { jwk?: JsonWebKey } | undefined)?.jwk
    if (
      !cnfJwk ||
      cnfJwk.kty !== 'EC' ||
      cnfJwk.crv !== 'secp256k1' ||
      cnfJwk.x !== identity.publicKey.x ||
      cnfJwk.y !== identity.publicKey.y
    ) {
      throw new Error('Credential cnf holder key does not match this wallet.')
    }
    const credential = await this.decodeCredentialMetadata(sdjwt, 'active')
    const status = await this.checkLiveStatus(sdjwt)

    const payload: DecryptedCredentialRecord = {
      id: credential.id,
      sdjwt,
      addedAt: new Date().toISOString(),
    }
    const encrypted = await encryptWithAesGcm(aesKey, JSON.stringify(payload))
    await saveEncryptedCredential(
      {
        id: credential.id,
        iv: encrypted.iv,
        ciphertext: encrypted.ciphertext,
        addedAt: payload.addedAt,
      },
      this.idbFactory,
    )

    return { ...credential, status }
  }

  async listCredentials(): Promise<WalletCredential[]> {
    const { aesKey } = this.assertUnlocked()
    const encryptedList = await listEncryptedCredentials(this.idbFactory)
    const credentials: WalletCredential[] = []

    for (const item of encryptedList) {
      const plaintext = await decryptWithAesGcm(aesKey, item.iv, item.ciphertext)
      const parsed = JSON.parse(plaintext) as DecryptedCredentialRecord
      const status = await this.checkLiveStatus(parsed.sdjwt)
      credentials.push(await this.decodeCredentialMetadata(parsed.sdjwt, status, parsed.id))
    }

    return credentials
  }

  async present(
    credentialId: string,
    requestedClaims: string[],
    options: { nonce: string; aud: string },
  ): Promise<string> {
    const { signingKey, aesKey } = this.assertUnlocked()
    const encrypted = await loadEncryptedCredential(credentialId, this.idbFactory)
    if (!encrypted) {
      throw new Error(`Credential '${credentialId}' not found in wallet.`)
    }

    const plaintext = await decryptWithAesGcm(aesKey, encrypted.iv, encrypted.ciphertext)
    const parsed = JSON.parse(plaintext) as DecryptedCredentialRecord
    const status = await this.checkLiveStatus(parsed.sdjwt)
    if (status !== 'active') {
      throw new Error(`Credential '${credentialId}' is ${status} and cannot be presented.`)
    }

    if (!Array.isArray(requestedClaims) || requestedClaims.some((claim) => typeof claim !== 'string' || !claim)) {
      throw new Error('Requested claims must be non-empty strings.')
    }
    if (!options.nonce || !options.aud) {
      throw new Error('Presentation nonce and audience are required.')
    }

    const decoded = await decodeSdJwt(parsed.sdjwt, sha256Hasher)
    const availableClaims = new Set(decoded.disclosures.map((disclosure) => disclosure.key).filter(Boolean))
    const presentationFrame: Record<string, boolean> = {}
    for (const key of requestedClaims) {
      if (RESERVED_CLAIMS.has(key) || !availableClaims.has(key)) {
        throw new Error(`Claim '${key}' is not selectively disclosable in this credential.`)
      }
      presentationFrame[key] = true
    }

    const sdJwt = new SdJwtInstance({
      hasher: sha256Hasher,
      hashAlg: 'sha-256',
      kbSignAlg: 'ES256K',
      kbSigner: (data: string) => signJwsEs256kWithEthers(signingKey, data),
    })

    return sdJwt.present(parsed.sdjwt, presentationFrame, {
      kb: {
        payload: {
          iat: this.nowSeconds(),
          aud: options.aud,
          nonce: options.nonce,
        },
      },
    })
  }

  async signTypedData(kind: SignKind, payload: unknown): Promise<string> {
    const { signingKey } = this.assertUnlocked()
    const wallet = new Wallet(signingKey.privateKey)

    const typedData = isTypedDataEnvelope(kind, payload)
      ? payload
      : kind === 'Mandate'
        ? buildMandateTypedData(getProtocolDomain(), payload as MandateMessage)
        : buildAcceptanceTypedData(getProtocolDomain(), payload as AcceptanceMessage)

    return wallet.signTypedData(
      typedData.domain,
      typedData.types,
      typedData.message as Record<string, unknown>,
    )
  }

  async resetForTesting(): Promise<void> {
    this.lock()
    this.keystoreRecord = null
    await clearWalletDb(this.idbFactory)
  }

  private async checkLiveStatus(sdjwt: string): Promise<CredentialStatus> {
    const decoded = await decodeSdJwt(sdjwt, sha256Hasher)
    const issuerDid = decoded.jwt.payload.iss
    const issuerJwt = sdjwt.split('~', 1)[0]
    const issuerJwtParts = issuerJwt.split('.')
    if (
      typeof issuerDid !== 'string' ||
      issuerJwtParts.length !== 3 ||
      decoded.jwt.header.alg !== 'ES256K' ||
      decoded.jwt.header.typ !== 'dc+sd-jwt' ||
      typeof decoded.jwt.header.kid !== 'string'
    ) {
      throw new Error('Credential has an invalid issuer JWT header.')
    }

    const didDocument = await this.resolveDidWebDocument(issuerDid)
    const issuerMethod = didDocument.verificationMethod?.find(
      (candidate) =>
        candidate.id === decoded.jwt.header.kid && candidate.controller === issuerDid,
    )
    if (!issuerMethod) {
      throw new Error('Issuer DID document does not contain the credential signing key.')
    }
    if (
      !verifyJwsEs256k(
        `${issuerJwtParts[0]}.${issuerJwtParts[1]}`,
        issuerJwtParts[2],
        issuerMethod.publicKeyJwk,
      )
    ) {
      throw new Error('Credential issuer JWT signature is invalid.')
    }

    const exp = decoded.jwt.payload.exp
    if (typeof exp === 'number' && this.nowSeconds() >= exp) {
      return 'expired'
    }
    if (typeof exp !== 'number') {
      throw new Error('Credential is missing a valid expiry claim.')
    }

    const statusRef = decoded.jwt.payload.status as
      | { status_list?: { idx?: number; uri?: string } }
      | undefined
    const idx = statusRef?.status_list?.idx
    const uri = statusRef?.status_list?.uri
    if (
      typeof idx !== 'number' ||
      !Number.isSafeInteger(idx) ||
      idx < 0 ||
      typeof uri !== 'string' ||
      !uri
    ) {
      throw new Error('Credential is missing a valid status list reference.')
    }

    const statusResponse = await this.fetchFn(uri)
    if (!statusResponse.ok) {
      throw new Error(`Status list request failed with HTTP ${statusResponse.status}.`)
    }
    const statusJwt = await statusResponse.text()
    const statusParts = statusJwt.split('.')
    if (statusParts.length !== 3 || statusParts.some((part) => !part)) {
      throw new Error('Status list response is not a compact JWT.')
    }
    const [encodedHeader, encodedPayload, signature] = statusParts
    const header = JSON.parse(
      new TextDecoder().decode(base64UrlToBytes(encodedHeader)),
    ) as CompactJwtHeader
    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlToBytes(encodedPayload)),
    ) as {
      iss?: string
      sub?: string
      iat?: number
      ttl?: number
      status_list?: { bits?: number; lst?: string }
    }
    if (
      payload.iss !== issuerDid ||
      payload.sub !== uri ||
      header.alg !== 'ES256K' ||
      header.typ !== 'statuslist+jwt' ||
      typeof header.kid !== 'string' ||
      !header.kid.startsWith(`${issuerDid}#`) ||
      payload.status_list?.bits !== 1 ||
      typeof payload.status_list.lst !== 'string' ||
      typeof payload.iat !== 'number' ||
      typeof payload.ttl !== 'number' ||
      payload.ttl <= 0 ||
      this.nowSeconds() >= payload.iat + payload.ttl
    ) {
      throw new Error('Status list JWT has invalid or expired claims.')
    }

    const method = didDocument.verificationMethod?.find(
      (candidate) => candidate.id === header.kid && candidate.controller === issuerDid,
    )
    if (!method) {
      throw new Error('Issuer DID document does not contain the status-list signing key.')
    }
    if (!verifyJwsEs256k(`${encodedHeader}.${encodedPayload}`, signature, method.publicKeyJwk)) {
      throw new Error('Status list JWT signature is invalid.')
    }

    const rawBytes = await gunzipBytes(base64UrlToBytes(payload.status_list.lst))
    if (idx >= rawBytes.length * 8) {
      throw new Error(`Credential status index ${idx} is outside the status list.`)
    }
    return readStatusBit(rawBytes, idx) === 1 ? 'revoked' : 'active'
  }

  private async resolveDidWebDocument(issuerDid: string): Promise<DidWebDocument> {
    if (!issuerDid.startsWith('did:web:')) {
      throw new Error('Credential issuer must use did:web.')
    }
    const response = await this.fetchFn(this.didWebDocumentUrl(issuerDid))
    if (!response.ok) {
      throw new Error(`Issuer DID document request failed with HTTP ${response.status}.`)
    }
    const didDocument = (await response.json()) as DidWebDocument
    if (didDocument.id !== issuerDid) {
      throw new Error('Issuer DID document identifier does not match the credential issuer.')
    }
    return didDocument
  }

  private didWebDocumentUrl(did: string): string {
    const methodSpecificId = did.slice('did:web:'.length)
    const [encodedHost, ...encodedPath] = methodSpecificId.split(':')
    if (!encodedHost) {
      throw new Error('Invalid did:web issuer identifier.')
    }
    const host = decodeURIComponent(encodedHost)
    if (encodedPath.length === 0) {
      return `https://${host}/.well-known/did.json`
    }
    const path = encodedPath
      .map((segment) => encodeURIComponent(decodeURIComponent(segment)))
      .join('/')
    return `https://${host}/${path}/did.json`
  }

  private async decodeCredentialMetadata(
    sdjwt: string,
    status: CredentialStatus,
    explicitId?: string,
  ): Promise<WalletCredential> {
    const decoded = await decodeSdJwt(sdjwt, sha256Hasher)
    const { unpackedObj } = await unpack(decoded.jwt.payload, decoded.disclosures, sha256Hasher)
    const unpacked = unpackedObj as Record<string, unknown>

    const disclosableSet = new Set(decoded.disclosures.map((d) => d.key).filter(Boolean))
    const claims: Claim[] = []
    for (const [key, value] of Object.entries(unpacked)) {
      if (RESERVED_CLAIMS.has(key)) continue
      const formattedValue = isClaimValue(value) ? value : JSON.stringify(value)
      const sensitive = NEVER_SHARED_BY_DEFAULT.has(key) || key === 'platformName'
      claims.push({
        key,
        label: formatClaimLabel(key),
        value: formattedValue,
        disclosable: disclosableSet.has(key),
        sharedByDefault: !NEVER_SHARED_BY_DEFAULT.has(key) && !sensitive,
        sensitive,
      })
    }

    const statusRef = decoded.jwt.payload.status as
      | { status_list?: { idx?: number } }
      | undefined
    const iat = typeof decoded.jwt.payload.iat === 'number' ? decoded.jwt.payload.iat : this.nowSeconds()
    const exp = typeof decoded.jwt.payload.exp === 'number' ? decoded.jwt.payload.exp : iat
    const id = explicitId ?? `cred_${sha256(toUtf8Bytes(decoded.jwt.signature)).slice(2, 18)}`

    return {
      id,
      subjectId: typeof decoded.jwt.payload.sub === 'string' ? decoded.jwt.payload.sub : '',
      type: typeof decoded.jwt.payload.vct === 'string' ? decoded.jwt.payload.vct : 'Credential',
      issuerId: typeof decoded.jwt.payload.iss === 'string' ? decoded.jwt.payload.iss : '',
      status,
      issuedAt: new Date(iat * 1000).toISOString(),
      validUntil: new Date(exp * 1000).toISOString(),
      statusListIndex: typeof statusRef?.status_list?.idx === 'number' ? statusRef.status_list.idx : 0,
      claims,
    }
  }
}

export function createWalletLibrary(options?: LiveWalletOptions) {
  const provider = new LiveWalletProvider(options)
  return {
    provider,
    createWallet: (passphrase: string) => provider.createWallet(passphrase),
    unlock: (passphrase: string) => provider.unlock(passphrase),
    lock: () => provider.lock(),
    getIdentity: () => provider.getIdentity(),
    getEncryptedBackup: () => provider.getEncryptedBackup(),
    addCredential: (sdjwt: string) => provider.addCredential(sdjwt),
    listCredentials: () => provider.listCredentials(),
    present: (credentialId: string, requestedClaims: string[], opts: { nonce: string; aud: string }) =>
      provider.present(credentialId, requestedClaims, opts),
    signTypedData: (kind: SignKind, payload: unknown) => provider.signTypedData(kind, payload),
  }
}
