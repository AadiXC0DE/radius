const CHAT_DEBUG_ENABLED = import.meta.env?.VITE_INSPECTOR_CHAT_DEBUG === '1'

export const CHAT_SEND_DEBUG_ENABLED =
  CHAT_DEBUG_ENABLED ||
  import.meta.env?.VITE_INSPECTOR_CHAT_SEND_DEBUG === '1'

export const CHAT_REVIEW_DIFF_DEBUG_ENABLED =
  CHAT_DEBUG_ENABLED ||
  import.meta.env?.VITE_INSPECTOR_CHAT_REVIEW_DIFF_DEBUG === '1'

type ChatReviewDiffDebugFlagWindow = Window & {
  __BROWSER_SHELL_CHAT_REVIEW_DIFF_DEBUG_ENABLED__?: boolean
}

export function installChatReviewDiffDebugWindowFlag(): void {
  if (typeof window === 'undefined') return
  ;(window as ChatReviewDiffDebugFlagWindow).__BROWSER_SHELL_CHAT_REVIEW_DIFF_DEBUG_ENABLED__ =
    CHAT_REVIEW_DIFF_DEBUG_ENABLED
}
