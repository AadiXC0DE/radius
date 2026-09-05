import { isTerminalPageUrl } from './active-guest-focus'
import { recordFocusDebug } from '@renderer/features/navigation/lib/focus-debug-log'

type TerminalInternalPageTarget = {
  internalPages?: {
    postMessage?: (channel: string, payload?: unknown) => void
    send?: (channel: string, payload?: unknown) => void
  }
  send?: (channel: string, payload?: unknown) => void
  sendToInternalPage?: (channel: string, payload?: unknown) => void
}

type TerminalContentViewFocusTarget = TerminalInternalPageTarget & {
  focus?: () => void
  focusGuest?: () => boolean
  getBoundWebContentsId?: () => number | undefined
  webContents?: TerminalInternalPageTarget | null
  whenReady?: () => Promise<void>
}

interface TerminalContentViewFocusOptions {
  expectedWebContentsId?: number | null
}

interface TerminalContentViewReadyFocusOptions extends TerminalContentViewFocusOptions {
  isCurrent?: () => boolean
}

function boundContentViewMatches(
  target: TerminalContentViewFocusTarget,
  expectedWebContentsId: number | null | undefined,
): boolean {
  if (typeof expectedWebContentsId !== 'number') return true
  const boundWebContentsId = target.getBoundWebContentsId?.()
  return boundWebContentsId === undefined || boundWebContentsId === expectedWebContentsId
}

function postTerminalFocusMessage(
  target: TerminalInternalPageTarget | null | undefined,
  options: { includeLegacySend?: boolean } = {},
): boolean {
  if (!target) return false
  try {
    if (typeof target.sendToInternalPage === 'function') {
      target.sendToInternalPage('terminal:focus', {})
      return true
    }
    if (typeof target.internalPages?.postMessage === 'function') {
      target.internalPages.postMessage('terminal:focus', {})
      return true
    }
    if (typeof target.internalPages?.send === 'function') {
      target.internalPages.send('terminal:focus', {})
      return true
    }
    if (options.includeLegacySend && typeof target.send === 'function') {
      target.send('terminal:focus', {})
      return true
    }
  } catch {
    return false
  }
  return false
}

export function focusNativeContentView(
  target: Pick<TerminalContentViewFocusTarget, 'focus' | 'focusGuest'> | null | undefined,
): boolean {
  if (!target) return false

  recordFocusDebug('native-contentview.focus-before', { hasFocusGuest: typeof target.focusGuest === 'function' })
  let focused = false
  try {
    if (typeof target.focus === 'function') {
      target.focus()
      focused = true
    }
  } catch {
    recordFocusDebug('native-contentview.element-focus-error')
    // Keep the compatibility fallback below available if the native focus call throws.
  }

  try {
    if (typeof target.focusGuest === 'function') {
      const focusedGuest = target.focusGuest()
      recordFocusDebug('native-contentview.focusGuest-result', { focusedGuest })
      focused = focusedGuest || focused
    }
  } catch {
    recordFocusDebug('native-contentview.focus-error', { focused })
    return focused
  }

  recordFocusDebug('native-contentview.focus-after', { focused })
  return focused
}

export function focusTerminalContentView(
  target: TerminalContentViewFocusTarget | null | undefined,
  targetUrl: string | null | undefined,
  options: TerminalContentViewFocusOptions = {},
): boolean {
  if (!target || !isTerminalPageUrl(targetUrl)) return false
  if (!boundContentViewMatches(target, options.expectedWebContentsId)) return false

  const focusedNative = focusNativeContentView(target)
  const postedFocus =
    postTerminalFocusMessage(target) ||
    postTerminalFocusMessage(target.webContents, { includeLegacySend: true }) ||
    postTerminalFocusMessage(target, { includeLegacySend: true })
  return focusedNative || postedFocus
}

export async function focusTerminalContentViewWhenReady(
  target: TerminalContentViewFocusTarget | null | undefined,
  targetUrl: string | null | undefined,
  options: TerminalContentViewReadyFocusOptions = {},
): Promise<boolean> {
  if (!target || !isTerminalPageUrl(targetUrl)) return false
  if (!boundContentViewMatches(target, options.expectedWebContentsId)) return false

  try {
    await target.whenReady?.()
  } catch {
    return false
  }

  if (options.isCurrent && !options.isCurrent()) return false
  return focusTerminalContentView(target, targetUrl, options)
}
