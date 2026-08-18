import {
  CHAT_SEND_DEBUG_ENABLED,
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

type ChatSendDebugWindow = Window & {
  browserShell?: BrowserShellDebugLogApi
}

const CHAT_SEND_DEBUG_RUN_ID = 'chat-send-debug-v1'
const CHAT_SEND_DEBUG_HYPOTHESIS_ID = 'message-send'

installChatReviewDiffDebugWindowFlag()

function forwardChatSendDebug(stage: string, level: 'info' | 'warn', detail: Record<string, unknown>): void {
  if (typeof window === 'undefined') return
  const api = (window as ChatSendDebugWindow).browserShell?.debugLog
  if (typeof api !== 'function') return
  void api({
    runId: CHAT_SEND_DEBUG_RUN_ID,
    hypothesisId: CHAT_SEND_DEBUG_HYPOTHESIS_ID,
    location: stage,
    message: stage,
    data: {
      level,
      ...detail,
    },
  }).catch(() => {})
}

export function debugChatSend(stage: string, detail: Record<string, unknown> = {}): void {
  if (!CHAT_SEND_DEBUG_ENABLED) return
  console.info('[browser-shell:chat-send-debug]', stage, detail)
  forwardChatSendDebug(stage, 'info', detail)
}

export function warnChatSend(stage: string, detail: Record<string, unknown> = {}): void {
  console.warn('[browser-shell:chat-send-debug]', stage, detail)
  if (!CHAT_SEND_DEBUG_ENABLED) return
  forwardChatSendDebug(stage, 'warn', detail)
}
