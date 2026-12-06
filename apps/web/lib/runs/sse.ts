/**
 * SseRunEvents — live implementation of RunEventsSource.
 *
 * Opens an EventSource to NEXT_PUBLIC_CORE_URL/runs/:id/events.
 * Each SSE message is JSON-parsed and validated with runEventSchema.
 *
 * presentation_request events trigger wallet.present() and POST the result
 * back to NEXT_PUBLIC_CORE_URL/runs/:id/presentation.
 *
 * STUB: requires NEXT_PUBLIC_CORE_URL and a live backend.
 */

import type { RunEventsSource, RunEvent } from './types'
import { runEventSchema } from './types'

const CORE_URL = process.env.NEXT_PUBLIC_CORE_URL ?? ''

/** Lazily-imported provider so SSE uses the same wallet seam as the UI. */
async function getWallet() {
  const { getWalletProvider } = await import('@/lib/wallet/use-wallet')
  return getWalletProvider()
}

export class SseRunEvents implements RunEventsSource {
  subscribe(
    runId: string,
    onEvent: (event: RunEvent) => void,
    onComplete?: () => void,
    onError?: (error: Error) => void,
  ): () => void {
    if (!CORE_URL) {
      throw new Error(
        'SseRunEvents requires NEXT_PUBLIC_CORE_URL. Set it or use MockRunEvents.',
      )
    }

    const url = `${CORE_URL}/runs/${encodeURIComponent(runId)}/events`
    const es = new EventSource(url)

    es.onmessage = (msg) => {
      let raw: unknown
      try {
        raw = JSON.parse(msg.data as string)
      } catch (error) {
        es.close()
        onError?.(error instanceof Error ? error : new Error('The run stream returned invalid JSON.'))
        return
      }

      const result = runEventSchema.safeParse(raw)
      if (!result.success) {
        es.close()
        onError?.(new Error(`Run event did not match the protocol schema: ${result.error.issues[0]?.message ?? 'invalid event'}`))
        return
      }

      const event = result.data

      if (event.type === 'presentation_request' && event.presentationRequest) {
        const { credentialId, requestedClaims, nonce, aud } = event.presentationRequest
        void (async () => {
          try {
            const wallet = await getWallet()
            const presentation = await wallet.present(credentialId, requestedClaims, { nonce, aud })
            await fetch(`${CORE_URL}/runs/${encodeURIComponent(runId)}/presentation`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ presentation, nonce }),
            })
          } catch (error) {
            es.close()
            onError?.(error instanceof Error ? error : new Error('The wallet presentation could not be completed.'))
          }
        })()
        return
      }

      onEvent(event)

      if (event.type === 'complete') {
        es.close()
        onComplete?.()
      }
    }

    es.onerror = () => {
      es.close()
      onError?.(new Error('The live run event stream disconnected.'))
    }

    return () => es.close()
  }
}
