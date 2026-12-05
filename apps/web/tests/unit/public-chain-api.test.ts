import { afterEach, describe, expect, it } from 'vitest'
import { getChainEvents, getPublicMandates, getPublicReceipts } from '@/lib/api/mock-api'
import { useDemoStore } from '@/lib/store/demo-store'

describe('public chain API projections', () => {
  afterEach(() => useDemoStore.getState().resetDemo())

  it('exposes opaque mandate references without borrower IDs or profile fields', async () => {
    const mandates = await getPublicMandates()

    expect(mandates.length).toBeGreaterThan(0)
    expect(mandates.every((mandate) => mandate.id === mandate.mandateHash)).toBe(true)
    expect(JSON.stringify(mandates)).not.toMatch(/borrowerId|rahul|priya|suresh/i)
  })

  it('projects receipt and event identifiers without internal mandate aliases', async () => {
    const [receipts, events] = await Promise.all([getPublicReceipts(), getChainEvents()])

    expect(receipts.length).toBeGreaterThan(0)
    expect(receipts.every((receipt) => !receipt.mandateId || receipt.mandateId.startsWith('0x'))).toBe(true)
    expect(events.every((event) => !('requestId' in event.decoded))).toBe(true)
    expect(events.every((event) => typeof event.decoded.mandateId !== 'string' || event.decoded.mandateId.startsWith('0x'))).toBe(true)
  })
})
