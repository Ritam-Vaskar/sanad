import type { RunStep } from '@/types'
import { useDemoStore } from '@/lib/store/demo-store'
import { getMandates, subscribeRun } from '@/lib/api'

export function simulateRun(
  runId: string,
  onStep: (step: RunStep, index: number) => void,
  onComplete?: () => void,
  onError?: (error: Error) => void,
) {
  const timers: ReturnType<typeof setTimeout>[] = []
  let cancelled = false
  const cancel = () => { cancelled = true; timers.forEach(clearTimeout) }
  void subscribeRun(runId).then((run) => {
    if (!run) throw new Error(`Run ${runId} was not found.`)
    const speed = useDemoStore.getState().speed
    run.steps.forEach((step, index) => {
      const timer = setTimeout(() => {
        void (async () => {
          if (cancelled) return
          const mandates = await getMandates(run.borrowerId)
          const mandate = mandates.find((item) => item.id === run.mandateId)
          if (run.status !== 'rejected' && (!mandate || mandate.status !== 'active' || Date.parse(mandate.expiresAt) <= Date.now())) {
            cancel()
            onStep({ offsetSeconds: step.offsetSeconds, type: 'blocked', title: 'Blocked: mandate revoked', detail: 'The agent stopped before sharing another proof.', decision: 'deny', pepRule: mandate?.status === 'expired' ? 'mandate_expired' : 'mandate_revoked' }, index)
            return
          }
          if (run.rejection && step.type === 'claims') {
            cancel()
            const pepRule = run.rejection.reason.includes('registry') ? 'issuer_not_in_registry' : run.rejection.reason.includes('status list') ? 'credential_revoked' : run.rejection.reason.includes('expired') ? 'credential_expired' : 'signature_invalid'
            onStep({ offsetSeconds: step.offsetSeconds, type: 'rejected', title: 'Credential verification failed', detail: run.rejection.reason, decision: 'deny', pepRule }, index)
            onComplete?.()
            return
          }
          onStep(step, index)
          if (index === run.steps.length - 1) onComplete?.()
        })().catch((error: unknown) => {
          cancel()
          onError?.(error instanceof Error ? error : new Error('The run simulation failed.'))
        })
      }, step.offsetSeconds * 1000 / speed)
      timers.push(timer)
    })
  }).catch((error: unknown) => {
    if (!cancelled) onError?.(error instanceof Error ? error : new Error('The run simulation could not start.'))
  })
  return cancel
}
