import { CHAT_SEND_DEBUG_ENABLED } from './chat-debug-flags'

type BrowserShellDebugLogApi = {
  debugLog?: (payload: {
    runId: string
    hypothesisId: string
    location: string
    message: string
    data: Record<string, unknown>
  }) => Promise<boolean>
}

type HarnessDebugWindow = Window & {
  browserShell?: BrowserShellDebugLogApi
}

const HARNESS_DEBUG_ENABLED =
  CHAT_SEND_DEBUG_ENABLED ||
  import.meta.env?.VITE_INSPECTOR_HARNESS_DEBUG === '1'

const HARNESS_DEBUG_RUN_ID = 'harness-selection-debug-v1'
const HARNESS_DEBUG_HYPOTHESIS_ID = 'runtime-selection'

function forwardHarnessDebug(stage: string, level: 'info' | 'warn', detail: Record<string, unknown>): void {
  if (typeof window === 'undefined') return
  const api = (window as HarnessDebugWindow).browserShell?.debugLog
  if (typeof api !== 'function') return
  void api({
    runId: HARNESS_DEBUG_RUN_ID,
    hypothesisId: HARNESS_DEBUG_HYPOTHESIS_ID,
    location: stage,
    message: stage,
    data: {
      level,
      ...detail,
    },
  }).catch(() => {})
}

export function debugHarnessSelection(stage: string, detail: Record<string, unknown> = {}): void {
  if (!HARNESS_DEBUG_ENABLED) return
  console.info('[browser-shell:harness-debug]', stage, detail)
  forwardHarnessDebug(stage, 'info', detail)
}

export function warnHarnessSelection(stage: string, detail: Record<string, unknown> = {}): void {
  console.warn('[browser-shell:harness-debug]', stage, detail)
  if (!HARNESS_DEBUG_ENABLED) return
  forwardHarnessDebug(stage, 'warn', detail)
}
