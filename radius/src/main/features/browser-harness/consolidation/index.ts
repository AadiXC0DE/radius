import { getBrowserHarnessProfileRootForProfileId } from '../workspace/workspace.ts'

import {
  finalizeBrowserTraceForTurn,
  type BrowserTraceTurnMeta,
  type FinalizeBrowserTraceOptions,
} from './trace-recorder.ts'
import { scheduleBrowserSkillConsolidation } from './consolidator.ts'

export { recordBrowserTraceEvents, type BrowserTraceTurnMeta } from './trace-recorder.ts'
export { runBrowserSkillConsolidation, scheduleBrowserSkillConsolidation } from './consolidator.ts'

/**
 * Turn-end hook: flush the turn's browser trace (if any) and nudge the idle
 * consolidation timer. Fire-and-forget from the chat turn path — failures
 * must never affect the turn itself.
 */
export function finishBrowserTraceForTurn(
  turnId: string,
  meta: BrowserTraceTurnMeta,
  options: FinalizeBrowserTraceOptions,
): void {
  void finalizeBrowserTraceForTurn(turnId, options)
    .then((digestPath) => {
      if (!digestPath) return
      scheduleBrowserSkillConsolidation(
        getBrowserHarnessProfileRootForProfileId(options.userDataPath, meta.profileId),
      )
    })
    .catch((error) => {
      console.warn('[browser-harness:consolidation] trace finalize failed', {
        turnId,
        conversationId: meta.conversationId,
        error,
      })
    })
}
