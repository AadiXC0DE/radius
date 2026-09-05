export type BrowserFocusTarget = 'address-bar' | 'browser-chrome' | 'chat-composer' | 'page' | 'sidechat'

export interface BrowserFocusIntent {
  requestId: number
  targetTabId: number | null
  target: BrowserFocusTarget
}

export function isBrowserFocusIntent(value: unknown): value is BrowserFocusIntent {
  if (!value || typeof value !== 'object') return false
  const intent = value as BrowserFocusIntent
  return Number.isSafeInteger(intent.requestId) && intent.requestId > 0 &&
    (intent.targetTabId === null || (Number.isInteger(intent.targetTabId) && intent.targetTabId > 0)) &&
    ['address-bar', 'browser-chrome', 'chat-composer', 'page', 'sidechat'].includes(intent.target)
}
