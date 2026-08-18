import { parseChatPageUrl } from '@shared/chat/chat-url'
import {
  isNewtabUrl,
  parseTerminalPopoutPageUrl,
} from '@shared/internal-pages/urls'

export type ActiveGuestFocusMode = 'page' | 'preserve'

export type ActiveGuestFocusReason =
  | 'active-tab-create'
  | 'active-tab-navigation'
  | 'observed-active-tab-navigation'
  | 'tab-switch'

export interface ActiveGuestFocusPolicyOptions {
  activeTabId?: number | null
  focusMode?: ActiveGuestFocusMode
  targetTabId?: number | null
  targetUrl?: string | null
}

export function isTerminalPageUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false
  if (parseTerminalPopoutPageUrl(rawUrl)) return true

  try {
    const url = new URL(rawUrl)
    return (
      (url.protocol === 'radius:' || url.protocol === 'browser-shell:') &&
      url.hostname === 'terminal'
    )
  } catch {
    return false
  }
}

function isInternalInputSurfaceUrl(rawUrl: string | undefined | null): boolean {
  return isNewtabUrl(rawUrl) ||
    parseChatPageUrl(rawUrl) !== null
}

export function shouldFocusActiveGuest({
  activeTabId,
  focusMode,
  targetTabId,
  targetUrl,
}: ActiveGuestFocusPolicyOptions): boolean {
  if (focusMode === 'preserve') return false
  if (
    typeof activeTabId === 'number' &&
    typeof targetTabId === 'number' &&
    activeTabId !== targetTabId
  ) {
    return false
  }
  if (isTerminalPageUrl(targetUrl)) return true
  if (isInternalInputSurfaceUrl(targetUrl)) return false
  return true
}

export function focusContentViewGuest(
  element: Pick<ContentViewElement, 'focusGuest'> | null | undefined,
): boolean {
  if (!element || typeof element.focusGuest !== 'function') return false
  return element.focusGuest()
}

type BoundContentViewFocusElement = Pick<ContentViewElement, 'focusGuest'> & {
  getBoundWebContentsId?: () => number | undefined
}

/** Focus a guest only when the active and bound native tab both match it. */
export function focusContentViewGuestForTab(
  element: BoundContentViewFocusElement | null | undefined,
  activeTabId: number | null | undefined,
  targetTabId: number,
): boolean {
  if (activeTabId !== targetTabId || !element) return false
  const boundTabId = element.getBoundWebContentsId?.()
  if (boundTabId !== undefined && boundTabId !== targetTabId) return false
  return focusContentViewGuest(element)
}
