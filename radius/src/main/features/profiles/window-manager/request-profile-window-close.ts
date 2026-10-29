import type { BrowserWindow } from 'electron'
import type { EventEmitter } from 'node:events'

/** Await Electron's real close decision. A cancelled close is not a timeout
 * and must never be retried with destroy() or forcefully bypass beforeunload. */
export function requestProfileWindowClose(window: BrowserWindow): Promise<boolean> {
  if (window.isDestroyed()) return Promise.resolve(true)
  // BrowserWindow.webContents throws once the native window has been destroyed.
  // Retain the event emitter while it is alive so closed-event cleanup is safe.
  const contents = window.webContents
  // The fork documents this event in the incoming release; the currently
  // pinned Electron types do not include it yet. EventEmitter is the runtime
  // contract, not a fallback close implementation.
  const nativeCloseEvents: EventEmitter = window
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (accepted: boolean, error?: unknown) => {
      if (settled) return
      settled = true
      window.removeListener('closed', closed)
      window.removeListener('close', close)
      nativeCloseEvents.removeListener('browser-window-close-cancelled', cancelled)
      contents.removeListener('will-prevent-unload', prevented)
      if (error) reject(error); else resolve(accepted)
    }
    const closed = () => finish(true)
    const cancelled = () => finish(false)
    const close = (event: { defaultPrevented: boolean }) => {
      queueMicrotask(() => { if (event.defaultPrevented) finish(false) })
    }
    // Electron reverses the usual meaning here: preventDefault permits unload.
    const prevented = (event: { defaultPrevented: boolean }) => {
      queueMicrotask(() => { if (!event.defaultPrevented) finish(false) })
    }
    window.once('closed', closed)
    window.on('close', close)
    nativeCloseEvents.on('browser-window-close-cancelled', cancelled)
    contents.on('will-prevent-unload', prevented)
    try { window.close() }
    catch (error) { finish(false, error) }
  })
}
