import bs58 from 'bs58'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { SigningKey, Wallet, getBytes, sha256, toUtf8Bytes } from 'ethers'

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

// Unsigned LEB128 varint for multicodec 0xe7 (secp256k1-pub)
const SECP256K1_MULTICODEC_PREFIX = new Uint8Array([0xe7, 0x01])
const PBKDF2_ITERATIONS = 210_000

export interface Secp256k1PublicJwk extends JsonWebKey {
  kty: 'EC'
  crv: 'secp256k1'
  x: string
  y: string
  alg: 'ES256K'
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64')
  }
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(value, 'base64')
    const out = new Uint8Array(new ArrayBuffer(buf.length))
    out.set(buf)
    return out
  }
  const binary = atob(value)
  const out = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64url')
  }
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(value, 'base64url')
    const out = new Uint8Array(new ArrayBuffer(buf.length))
    out.set(buf)
    return out
  }
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  return base64ToBytes(padded)
}

function assertWebCrypto(): Crypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error('WebCrypto SubtleCrypto is unavailable in this environment.')
  }
  return globalThis.crypto
}

export async function deriveAesGcmKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
): Promise<CryptoKey> {
  const cryptoApi = assertWebCrypto()
  const keyMaterial = await cryptoApi.subtle.importKey(
    'raw',
    textEncoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return cryptoApi.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptWithAesGcm(
  key: CryptoKey,
  plaintext: string,
): Promise<{ iv: string; ciphertext: string }> {
  const cryptoApi = assertWebCrypto()
  const iv = new Uint8Array(new ArrayBuffer(12))
  cryptoApi.getRandomValues(iv)
  const encrypted = await cryptoApi.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    textEncoder.encode(plaintext),
  )
  return {
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  }
}

export async function decryptWithAesGcm(
  key: CryptoKey,
  iv: string,
  ciphertext: string,
): Promise<string> {
  const cryptoApi = assertWebCrypto()
  const decrypted = await cryptoApi.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(iv) },
    key,
    base64ToBytes(ciphertext),
  )
  return textDecoder.decode(decrypted)
}

export function generateRandomSecp256k1Wallet() {
  const wallet = Wallet.createRandom()
  const signingKey = new SigningKey(wallet.privateKey)
  const compressedPub = getBytes(signingKey.compressedPublicKey)
  const uncompressedPub = getBytes(signingKey.publicKey)
  const publicKey = uncompressedToJwk(uncompressedPub)
  const did = compressedPublicKeyToDidKey(compressedPub)
  return {
    privateKeyHex: wallet.privateKey,
    signingKey,
    address: wallet.address,
    did,
    publicKey,
  }
}

export function deriveIdentityFromPrivateKey(privateKeyHex: string) {
  const wallet = new Wallet(privateKeyHex)
  const signingKey = new SigningKey(wallet.privateKey)
  const compressedPub = getBytes(signingKey.compressedPublicKey)
  const uncompressedPub = getBytes(signingKey.publicKey)
  return {
    signingKey,
    address: wallet.address,
    did: compressedPublicKeyToDidKey(compressedPub),
    publicKey: uncompressedToJwk(uncompressedPub),
  }
}

export function uncompressedToJwk(uncompressedPubKey: Uint8Array): Secp256k1PublicJwk {
  const canonical = secp256k1.Point.fromBytes(uncompressedPubKey).toBytes(false)
  const x = canonical.subarray(1, 33)
  const y = canonical.subarray(33, 65)
  return {
    kty: 'EC',
    crv: 'secp256k1',
    x: bytesToBase64Url(x),
    y: bytesToBase64Url(y),
    alg: 'ES256K',
  }
}

export function compressedPublicKeyToDidKey(compressedPubKey: Uint8Array): string {
  const canonical = secp256k1.Point.fromBytes(compressedPubKey).toBytes(true)
  const payload = new Uint8Array(SECP256K1_MULTICODEC_PREFIX.length + canonical.length)
  payload.set(SECP256K1_MULTICODEC_PREFIX, 0)
  payload.set(canonical, SECP256K1_MULTICODEC_PREFIX.length)
  return `did:key:z${bs58.encode(payload)}`
}

export function jwkToCompressedPublicKey(jwk: JsonWebKey): Uint8Array {
  if (
    jwk.kty !== 'EC' ||
    jwk.crv !== 'secp256k1' ||
    typeof jwk.x !== 'string' ||
    typeof jwk.y !== 'string'
  ) {
    throw new Error('Expected an EC secp256k1 public JWK.')
  }
  const x = base64UrlToBytes(jwk.x)
  const y = base64UrlToBytes(jwk.y)
  if (x.length !== 32 || y.length !== 32) {
    throw new Error('Expected 32-byte secp256k1 JWK coordinates.')
  }
  const uncompressed = new Uint8Array(65)
  uncompressed[0] = 4
  uncompressed.set(x, 1)
  uncompressed.set(y, 33)
  return secp256k1.Point.fromBytes(uncompressed).toBytes(true)
}

export function verifyJwsEs256k(
  signingInput: string,
  signature: string,
  jwk: JsonWebKey,
): boolean {
  try {
    const signatureBytes = base64UrlToBytes(signature)
    if (signatureBytes.length !== 64) return false
    return secp256k1.verify(
      signatureBytes,
      textEncoder.encode(signingInput),
      jwkToCompressedPublicKey(jwk),
    )
  } catch {
    return false
  }
}

/**
 * Signs a JWS signing input (`header.payload`) using an ethers v6 secp256k1 SigningKey
 * and converts the signature to 64-byte compact JWS `r || s` base64url encoding.
 */
export function signJwsEs256kWithEthers(signingKey: SigningKey, signingInput: string): string {
  const digest = sha256(toUtf8Bytes(signingInput))
  const sig = signingKey.sign(digest)
  const rBytes = getBytes(sig.r)
  const sBytes = getBytes(sig.s)
  if (rBytes.length !== 32 || sBytes.length !== 32) {
    throw new Error('Expected 32-byte r and s signature components.')
  }
  const compact = new Uint8Array(64)
  compact.set(rBytes, 0)
  compact.set(sBytes, 32)
  return bytesToBase64Url(compact)
}

export async function sha256Hasher(data: string | ArrayBuffer, alg: string): Promise<Uint8Array> {
  if (alg.toLowerCase() !== 'sha-256') {
    throw new Error(`Unsupported hash algorithm: ${alg}`)
  }
  const cryptoApi = assertWebCrypto()
  const bytes = typeof data === 'string' ? textEncoder.encode(data) : new Uint8Array(data)
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  copy.set(bytes)
  const digest = await cryptoApi.subtle.digest('SHA-256', copy)
  return new Uint8Array(digest)
}

export async function gunzipBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    const copy = new Uint8Array(new ArrayBuffer(compressed.byteLength))
    copy.set(compressed)
    const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'))
    const buffer = await new Response(stream).arrayBuffer()
    return new Uint8Array(buffer)
  }
  throw new Error('DecompressionStream is unavailable for status list decoding.')
}

export function readStatusBit(rawBytes: Uint8Array, index: number): number {
  if (!Number.isInteger(index) || index < 0 || index >= rawBytes.length * 8) {
    return 0
  }
  const byteIndex = Math.floor(index / 8)
  const bitOffset = index % 8
  return (rawBytes[byteIndex] >> bitOffset) & 1
}
