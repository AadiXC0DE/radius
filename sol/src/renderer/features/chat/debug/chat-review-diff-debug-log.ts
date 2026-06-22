import {
  CHAT_REVIEW_DIFF_DEBUG_ENABLED,
  installChatReviewDiffDebugWindowFlag,
} from './chat-debug-flags'

type BrowserShellDebugLogApi = {
  debugLog?: (payload: {
    runId: string
    hypothesisId: string
    location: string
    message: string
    data: Record<string, unknown>
  }) => Promise<boolean>
}

type ChatReviewDiffDebugWindow = Window & {
  browserShell?: BrowserShellDebugLogApi
}

const CHAT_REVIEW_DIFF_DEBUG_RUN_ID = 'chat-review-diff-v1'
const CHAT_REVIEW_DIFF_DEBUG_HYPOTHESIS_ID = 'review-last-turn-diff'

installChatReviewDiffDebugWindowFlag()

function forwardChatReviewDiffDebug(stage: string, level: 'info' | 'warn', detail: Record<string, unknown>): void {
  if (typeof window === 'undefined') return
  const api = (window as ChatReviewDiffDebugWindow).browserShell?.debugLog
  if (typeof api !== 'function') return
  void api({
    runId: CHAT_REVIEW_DIFF_DEBUG_RUN_ID,
    hypothesisId: CHAT_REVIEW_DIFF_DEBUG_HYPOTHESIS_ID,
    location: stage,
    message: stage,
    data: {
      level,
      ...detail,
    },
  }).catch(() => {})
}

export function debugChatReviewDiff(stage: string, detail: Record<string, unknown> = {}): void {
  if (!CHAT_REVIEW_DIFF_DEBUG_ENABLED) return
  console.info('[browser-shell:chat-review-diff-debug]', stage, detail)
  forwardChatReviewDiffDebug(stage, 'info', detail)
}

export function warnChatReviewDiff(stage: string, detail: Record<string, unknown> = {}): void {
  console.warn('[browser-shell:chat-review-diff-debug]', stage, detail)
  if (!CHAT_REVIEW_DIFF_DEBUG_ENABLED) return
  forwardChatReviewDiffDebug(stage, 'warn', detail)
}
