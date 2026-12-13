import type { Mandate, RunStep } from '@/types'
import { subscribeRun } from '@/lib/api'
import { useDemoStore } from '@/lib/store/demo-store'
import { authorize, toLenderVerificationChecks, verifyCredentialSet } from '@/lib/policy'
import { protocolRuleMessages } from '@/lib/protocol/rules'

function actionForStep(step: RunStep) {
  if (['claims', 'proof', 'verified'].includes(step.type)) return 'disclose' as const
  if (step.lenderId) return 'request_offer' as const
  return 'search_lenders' as const
}

function categoriesForStep(step: RunStep, mandate: Mandate) {
  if (step.claims?.length) {
    const categories = step.claims.map((claim) => {
      const value = claim.toLowerCase()
      return value.includes('kyc') ? 'kycStatus'
        : value.includes('age') ? 'ageOver21'
          : value.includes('income') ? 'incomeThreshold'
            : value.includes('cashflow') || value.includes('stable') ? 'cashflowStability'
              : 'incomeThreshold'
    })
    return [...new Set(categories)]
  }
  return Object.entries(mandate.disclosures).filter(([, enabled]) => enabled).map(([category]) => category)
}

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
    const presentationNonces = new Set<string>()
    run.steps.forEach((step, index) => {
      const timer = setTimeout(() => {
        void (async () => {
          if (cancelled) return
          const currentState = useDemoStore.getState()
          const mandate = currentState.mandates.find((item) => item.id === run.mandateId)
          if (!mandate) throw new Error(`Mandate ${run.mandateId} was not found.`)
          const action = actionForStep(step)
          const pepDecision = authorize({
            mandate: {
              exists: true,
              signatureValid: true,
              status: mandate.status,
              expiresAt: mandate.expiresAt,
              maxAmount: mandate.maxAmount,
              maxEmi: mandate.maxEmi,
              allowedLenders: mandate.allowedLenders,
              disclosures: mandate.disclosures,
            },
            action,
            lenders: currentState.lenders,
            amount: mandate.maxAmount,
            emi: mandate.maxEmi,
            lenderId: step.lenderId,
            requestedCategories: action === 'disclose' ? categoriesForStep(step, mandate) : [],
          })
          if (!pepDecision.allow) {
            cancel()
            const blocked: RunStep = {
              offsetSeconds: step.offsetSeconds,
              type: 'blocked',
              title: pepDecision.rule === 'mandate_revoked' ? 'Blocked: permission revoked' : `Blocked: ${protocolRuleMessages[pepDecision.rule]}`,
              detail: pepDecision.reason,
              decision: 'deny',
              pepRule: pepDecision.rule,
              lenderId: step.lenderId,
            }
            onStep(blocked, index)
            return
          }

          if (run.rejection && step.type === 'rejected') {
            cancel()
            onStep({
              offsetSeconds: step.offsetSeconds,
              type: 'rejected',
              title: step.title,
              detail: run.rejection.reason,
              decision: 'deny',
              lenderId: run.rejection.lenderId,
            }, index)
            onComplete?.()
            return
          }

          if (step.type === 'proof') {
            const credentials = currentState.credentials.filter((credential) => credential.subjectId === run.borrowerId)
            const lender = currentState.lenders.find((item) => item.id === step.lenderId)
            const verification = verifyCredentialSet(
              credentials,
              run.borrowerId,
              lender?.did ?? '',
              `${run.id}:${step.lenderId ?? 'unknown'}`,
              new Date(Date.now() + 2 * 60 * 1000).toISOString(),
              { issuers: currentState.issuers },
              currentState.statusLists,
              presentationNonces,
            )
            for (const nonce of verification.nonceStore) presentationNonces.add(nonce)
            const failedCheck = toLenderVerificationChecks(verification.checks).find((check) => !check.passed)
            if (failedCheck) {
              cancel()
              onStep({
                offsetSeconds: step.offsetSeconds,
                type: 'rejected',
                title: 'Credential verification failed',
                detail: failedCheck.reason,
                decision: 'deny',
                pepRule: verification.checks.find((check) => !check.passed)?.rule,
                lenderId: step.lenderId,
              }, index)
              onComplete?.()
              return
            }
          }

          onStep({ ...step, pepRule: pepDecision.rule, decision: 'allow' }, index)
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
