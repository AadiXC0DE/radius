import type { BrowserTabFaviconStatus } from './browser-tab-display-metadata'

/**
 * Chat tabs hold a native discard-protection lease only while a turn is live
 * or its completed response has not been acknowledged. The `done` favicon
 * state is the chat-bubble blue dot; clearing it marks the conversation read.
 */
export function chatTabRequiresDiscardProtection(
  faviconStatus: BrowserTabFaviconStatus | null | undefined,
  active: boolean,
): boolean {
  return faviconStatus === 'streaming' || (faviconStatus === 'done' && !active)
}

export type TabDiscardProtectionReason =
  | 'pinned-tab'
  | 'terminal-running'
  | 'chat-streaming'
  | 'chat-unread'

/**
 * Radius contributes only product-specific protection signals. Chromium still
 * owns the final eligibility decision (visibility/recent use, media capture,
 * audio, form edits, DevTools, and memory-pressure ranking).
 */
export function tabDiscardProtectionReason(input: {
  active: boolean
  chatFaviconStatus?: BrowserTabFaviconStatus | null
  pinned: boolean
  terminalCommandRunning: boolean
}): TabDiscardProtectionReason | null {
  if (input.pinned) return 'pinned-tab'
  if (input.terminalCommandRunning) return 'terminal-running'
  if (input.chatFaviconStatus === 'streaming') return 'chat-streaming'
  if (input.chatFaviconStatus === 'done' && !input.active) return 'chat-unread'
  return null
}
