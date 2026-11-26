import { traceClose } from '../../../windows/close-diagnostic-events'
import type { BrowserWindow } from 'electron'
import type { EventEmitter } from 'node:events'
import { WINDOW_CLOSE_STALL_MS, forgetWindowUnloadPrompts, windowHasCloseTransaction, windowUnloadPrompts } from '../../../windows/window-close-stall'

export type ProfileWindowCloseStall = {
  elapsedMs: number
  /** Unload questions still open on a tab of this window, where the user may
   * not be able to see them while the window closes. */
  tabPrompts: number
}

export type ProfileWindowCloseOptions = {
  stallMs?: number
  /** Whether a question the user can see is open, so the close is waiting on
   * them, and when the last such question was answered. */
  userQuestion?: () => { open: boolean; answeredAt: number | null }
  onStalled?: (stall: ProfileWindowCloseStall) => void
}

/** Await Electron's real close decision. A cancelled close is not a timeout
 * and must never be retried with destroy() or forcefully bypass beforeunload.
 *
 * Electron can also report nothing at all: the window accepts the close and
 * then neither closes nor cancels (a page's unload answer that never arrives).
 * Every later close of that window is then ignored, so waiting forever leaves
 * its whole surface closing for the rest of the session. Such a close settles
 * as not closed once the stall limit passes with nothing for the user to
 * answer. The window is left exactly as it is. */
export function requestProfileWindowClose(window: BrowserWindow, options: ProfileWindowCloseOptions = {}): Promise<boolean> {
  if (window.isDestroyed()) return Promise.resolve(true)
  // BrowserWindow.webContents throws once the native window has been destroyed.
  // Retain the event emitter while it is alive so closed-event cleanup is safe.
  const contents = window.webContents
  const windowId = window.id
  // EventEmitter is the native event contract, not a fallback close path.
  const nativeCloseEvents: EventEmitter = window
  const stallMs = options.stallMs ?? WINDOW_CLOSE_STALL_MS
  const userQuestion = options.userQuestion ?? (() => {
    const prompts = windowUnloadPrompts(windowId)
    return { open: prompts.window > 0, answeredAt: prompts.answeredAt }
  })
  return new Promise((resolve, reject) => {
    let settled = false
    let stallTimer: ReturnType<typeof setTimeout> | undefined
    const started = Date.now()
    const finish = (accepted: boolean, reason: string, error?: unknown) => {
      if (settled) return
      traceClose('window-result', { windowId, accepted, reason, pending: false, elapsedMs: Date.now() - started })
      settled = true
      clearTimeout(stallTimer)
      window.removeListener('closed', closed)
      window.removeListener('close', close)
      nativeCloseEvents.removeListener('browser-window-close-cancelled', cancelled)
      contents.removeListener('will-prevent-unload', prevented)
      if (error) reject(error); else resolve(accepted)
    }
    const closed = () => { forgetWindowUnloadPrompts(windowId); finish(true, 'closed') }
    const cancelled = () => finish(false, 'native-cancelled')
    const close = (event: { defaultPrevented: boolean }) => {
      queueMicrotask(() => { if (event.defaultPrevented) finish(false, 'application-veto') })
    }
    // Electron reverses the usual meaning here: preventDefault permits unload.
    const prevented = (event: { defaultPrevented: boolean }) => {
      queueMicrotask(() => { if (!event.defaultPrevented) finish(false, 'beforeunload-veto') })
    }
    const watchForStall = (delayMs = stallMs) => {
      stallTimer = setTimeout(() => {
        if (settled) return
        // All-window voting retains early approvals. The shared deadline
        // observes prompts on every participant and cancels the whole quorum.
        if (windowHasCloseTransaction(windowId)) { watchForStall(); return }
        const question = userQuestion()
        // The user is looking at a question. However long they take is not a
        // stall.
        if (question.open) { watchForStall(); return }
        // Their answer gets the full limit to take effect, whenever it came:
        // Electron goes on to ask the window's remaining pages after each one.
        const quietMs = Date.now() - Math.max(started, question.answeredAt ?? started)
        if (quietMs < stallMs) { watchForStall(stallMs - quietMs); return }
        const stall = { elapsedMs: Date.now() - started, tabPrompts: windowUnloadPrompts(windowId).tab }
        finish(false, 'missing-close-result-timeout')
        try { options.onStalled?.(stall) }
        catch (error) { console.warn('[spaces] Could not report a stalled window close', error) }
      }, delayMs)
    }
    window.once('closed', closed)
    window.on('close', close)
    nativeCloseEvents.on('browser-window-close-cancelled', cancelled)
    contents.on('will-prevent-unload', prevented)
    try { window.close() }
    catch (error) { finish(false, 'close-threw', error) }
    if (!settled) watchForStall()
  })
}
