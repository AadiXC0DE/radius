import type { BrowserShellDebugLogPayload } from '@shared/debug-log/contracts'
import { FOCUS_DEBUG_MAX_EVENTS, FOCUS_DEBUG_RUN_ID, type FocusDebugEvent } from '@shared/debug-log/focus-debug'

export function createFocusDebugRecorder(options: {
  sourceId: string
  now: () => number
  schedule: (flush: () => void) => void
  send: (payload: BrowserShellDebugLogPayload) => Promise<boolean> | null
}) {
  let sequence = 0
  let dropped = 0
  let scheduled = false
  let events: FocusDebugEvent[] = []
  const flush = () => {
    scheduled = false
    if (events.length === 0) return
    try {
      const sent = options.send({
        runId: FOCUS_DEBUG_RUN_ID,
        hypothesisId: 'FOCUS',
        location: 'focus-race',
        message: 'focus.events',
        data: { sourceId: options.sourceId, dropped, events },
      })
      if (!sent) return
      const count = events.length
      events = []
      dropped = 0
      void sent.then((accepted) => { if (!accepted) dropped += count }, () => { dropped += count })
    } catch {
      dropped += events.length
      events = []
    }
  }
  return {
    flush,
    record(event: string, data: Record<string, unknown> = {}) {
      try {
        events.push({ sequence: ++sequence, atMs: options.now(), event, data })
        if (events.length > FOCUS_DEBUG_MAX_EVENTS) {
          events.shift()
          dropped += 1
        }
        if (scheduled) return
        scheduled = true
        options.schedule(flush)
      } catch {
        scheduled = false
      }
    },
  }
}

let recorder: ReturnType<typeof createFocusDebugRecorder> | null = null

export function describeFocusDebugTarget(target: EventTarget | null): Record<string, unknown> | null {
  try {
    if (typeof Element === 'undefined' || !(target instanceof Element)) return null
    return {
      tag: target.tagName,
      editable: (target as HTMLElement).isContentEditable === true,
      boundWebContentsId: target.tagName === 'CONTENTVIEW'
        ? (target as ContentViewElement).getBoundWebContentsId?.() ?? null
        : null,
    }
  } catch { return null }
}

export function recordFocusDebug(event: string, data: Record<string, unknown> = {}): void {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    if ((window as Window & { __radiusFocusDebugEnabled?: boolean }).__radiusFocusDebugEnabled === false) return
    recorder ??= createFocusDebugRecorder({
      sourceId: `${window.performance.timeOrigin}:${Math.random().toString(36).slice(2)}`,
      now: () => window.performance.timeOrigin + window.performance.now(),
      schedule: (flush) => { window.setTimeout(flush, 50) },
      send: (payload) => window.browserShell?.debugLog?.(payload) ?? null,
    })
    recorder.record(event, {
      ...data,
      documentHasFocus: document.hasFocus(),
      visibility: document.visibilityState,
      activeElement: describeFocusDebugTarget(document.activeElement),
    })
  } catch { return }
}

export function observeFocusDebugDocument(
  surface: string,
  getContext: () => Record<string, unknown>,
): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  let recordedInput = false
  const context = () => {
    try { return getContext() } catch { return {} }
  }
  const observe = (event: Event) => {
    try {
      recordedInput = false
      const native = event as CustomEvent<{ webContentsId?: number }> & { webContentsId?: number }
      const nativeTabId = native.webContentsId ?? native.detail?.webContentsId
      recordFocusDebug(`dom.${event.type}`, {
        surface,
        ...context(),
        target: describeFocusDebugTarget(event.target),
        trusted: event.isTrusted,
        nativeTabId: typeof nativeTabId === 'number' ? nativeTabId : null,
      })
    } catch { return }
  }
  const shortcut = (event: KeyboardEvent) => {
    const key = typeof event.key === 'string' ? event.key.toLowerCase() : ''
    if (!(event.metaKey || event.ctrlKey) || !['t', 'e', 'l'].includes(key)) return
    recordedInput = false
    recordFocusDebug('dom.shortcut', {
      surface, ...context(), shortcut: key, repeat: event.repeat,
      shift: event.shiftKey, alt: event.altKey, defaultPrevented: event.defaultPrevented,
    })
  }
  const input = (event: Event) => {
    if (recordedInput) return
    recordedInput = true
    recordFocusDebug('dom.first-input', { surface, ...context(), target: describeFocusDebugTarget(event.target) })
  }
  const events = ['focus', 'blur', 'focusin', 'focusout', 'pointerdown', 'guest-focus', 'guest-blur', 'visibilitychange']
  for (const event of events) window.addEventListener(event, observe, true)
  window.addEventListener('keydown', shortcut, true)
  window.addEventListener('beforeinput', input, true)
  recordFocusDebug('dom.observe', { surface, ...context() })
  return () => {
    recordFocusDebug('dom.unobserve', { surface, ...context() })
    for (const event of events) window.removeEventListener(event, observe, true)
    window.removeEventListener('keydown', shortcut, true)
    window.removeEventListener('beforeinput', input, true)
    recorder?.flush()
  }
}
