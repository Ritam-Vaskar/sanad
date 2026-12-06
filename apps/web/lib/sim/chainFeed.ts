import type { ChainEvent } from '@/types'
import { getChainEvents, recordMockChainEvent } from '@/lib/api'

export function startChainFeed(onError: (error: Error) => void) {
  let stopped = false
  const timer = setInterval(() => {
    void (async () => {
      const [previous] = await getChainEvents({ limit: 1 })
      const event: ChainEvent = {
        id: `chain-live-${Date.now()}`,
        type: 'StatusRootUpdated',
        txHash: `0x${crypto.randomUUID().replaceAll('-', '')}`,
        block: (previous?.block ?? 19845024) + 1,
        timestamp: new Date().toISOString(),
        decoded: { issuerId: 'issuer-gig', root: `0x${crypto.randomUUID().replaceAll('-', '')}` },
      }
      await recordMockChainEvent(event)
    })().catch((error: unknown) => {
      if (stopped) return
      stopped = true
      clearInterval(timer)
      onError(error instanceof Error ? error : new Error('The explorer live feed failed.'))
    })
  }, 8000)
  return () => { stopped = true; clearInterval(timer) }
}
