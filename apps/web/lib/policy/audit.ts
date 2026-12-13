import type { AuditEntry } from '@/types'

export type AuditEntryInput = Omit<AuditEntry, 'index' | 'prevHash' | 'hash'>

export const AUDIT_GENESIS_HASH = `0x${'0'.repeat(64)}`

function canonicalAuditPayload(entry: Pick<AuditEntry, 'index' | 'prevHash' | 'actor' | 'action' | 'decision' | 'rule' | 'timestamp'>): string {
  return JSON.stringify({
    index: entry.index,
    prevHash: entry.prevHash,
    actor: entry.actor,
    action: entry.action,
    decision: entry.decision,
    rule: entry.rule,
    timestamp: entry.timestamp,
  })
}

async function sha256Hex(value: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('WebCrypto is required to hash audit entries.')
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(value))
  return `0x${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

export async function appendAuditEntry(
  entries: readonly AuditEntry[],
  input: AuditEntryInput,
): Promise<AuditEntry> {
  const last = entries[entries.length - 1]
  const entryWithoutHash = {
    index: last ? last.index + 1 : 0,
    prevHash: last?.hash ?? AUDIT_GENESIS_HASH,
    ...input,
  }
  return {
    ...entryWithoutHash,
    hash: await sha256Hex(canonicalAuditPayload(entryWithoutHash)),
  }
}

export async function verifyAuditChain(
  entries: readonly AuditEntry[],
): Promise<{ valid: boolean; brokenIndex: number }> {
  let previousHash = AUDIT_GENESIS_HASH
  let expectedIndex = 0
  for (const entry of entries) {
    if (entry.index !== expectedIndex || entry.prevHash !== previousHash) {
      return { valid: false, brokenIndex: entry.index }
    }
    const expectedHash = await sha256Hex(canonicalAuditPayload(entry))
    if (entry.hash !== expectedHash) {
      return { valid: false, brokenIndex: entry.index }
    }
    previousHash = entry.hash
    expectedIndex += 1
  }
  return { valid: true, brokenIndex: -1 }
}

export function tamperAuditEntry(
  entries: readonly AuditEntry[],
  index: number,
): AuditEntry[] {
  let found = false
  const copied = entries.map((entry) => {
    if (entry.index !== index) return { ...entry }
    found = true
    return { ...entry, action: `${entry.action}.tampered` }
  })
  if (!found) throw new Error(`Audit entry ${index} was not found.`)
  return copied
}
