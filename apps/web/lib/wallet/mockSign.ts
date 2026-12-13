function canonicalize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([first], [second]) => first < second ? -1 : first > second ? 1 : 0)
    return `{${entries.map(([key, entryValue]) => `${JSON.stringify(key)}:${canonicalize(entryValue)}`).join(',')}}`
  }
  const serialized = JSON.stringify(value)
  if (serialized === undefined) throw new Error('Mock signing payload is not serializable.')
  return serialized
}

export async function mockSignTypedData(typedData: unknown, borrower: string): Promise<{
  signer: string
  typedData: unknown
  signature: string
}> {
  if (!borrower.trim()) throw new Error('A borrower identity is required for mock signing.')
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('WebCrypto is required for mock signing.')
  const payload = canonicalize({ borrower: borrower.toLowerCase(), typedData })
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(payload))
  const signature = `0x${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`
  return { signer: borrower, typedData, signature }
}
