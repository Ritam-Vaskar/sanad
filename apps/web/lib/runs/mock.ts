/**
 * MockRunEvents — wraps simulateRun with the RunEventsSource interface.
 * Behaviour is identical to what RunScreen did before C6.
 */

import type { RunEventsSource, RunEvent } from './types'
import { runEventSchema } from './types'
import { simulateRun } from '@/lib/sim/runSimulator'
import type { RunStep } from '@/types'

const legacyRunEventTypes: Record<string, RunEvent['type']> = {
  validation: 'validate',
  discovery: 'discover',
  permission: 'check',
  verified: 'verify',
}

function toRunEvent(step: RunStep): RunEvent {
  return runEventSchema.parse({
    ...step,
    type: legacyRunEventTypes[step.type] ?? step.type,
  })
}

export class MockRunEvents implements RunEventsSource {
  subscribe(
    runId: string,
    onEvent: (event: RunEvent) => void,
    onComplete?: () => void,
    onError?: (error: Error) => void,
  ): () => void {
    return simulateRun(runId, (step) => onEvent(toRunEvent(step)), onComplete, onError)
  }
}

/** Singleton for the app lifetime. */
export const mockRunEvents = new MockRunEvents()
