import { browserShellRadiusTurnStore, type BrowserShellRadiusTurnSnapshot } from './browser-shell-radius-turn-store'
import { BrowserShellStreamingSessionService } from './browser-shell-streaming-session'

/** Wait for the in-flight send to acquire its turn IDs, without starting a turn. */
export function waitForBrowserShellSteerTarget(
  scopeId: string,
  sessionId: string,
): Promise<BrowserShellRadiusTurnSnapshot | null> {
  const initial = browserShellRadiusTurnStore.getSnapshot(scopeId, sessionId)
  if (initial.isStreaming && initial.activeTurnId && initial.activeRequestId) return Promise.resolve(initial)
  if (!BrowserShellStreamingSessionService.isStreaming(scopeId, sessionId)) return Promise.resolve(null)

  return new Promise((resolve) => {
    let settled = false
    const cleanups: Array<() => void> = []
    const finish = (snapshot: BrowserShellRadiusTurnSnapshot | null) => {
      if (settled) return
      settled = true
      for (const cleanup of cleanups) cleanup()
      resolve(snapshot)
    }
    const check = () => {
      const snapshot = browserShellRadiusTurnStore.getSnapshot(scopeId, sessionId)
      if (snapshot.isStreaming && snapshot.activeTurnId && snapshot.activeRequestId) {
        finish(snapshot)
      } else if (!BrowserShellStreamingSessionService.isStreaming(scopeId, sessionId)) {
        finish(null)
      }
    }
    const subscribe = (cleanup: () => void) => {
      // StreamingSessionService invokes its listener during subscription.
      if (settled) cleanup()
      else cleanups.push(cleanup)
    }
    subscribe(browserShellRadiusTurnStore.subscribe(scopeId, sessionId, check))
    subscribe(BrowserShellStreamingSessionService.subscribe(scopeId, sessionId, check))
    check()
  })
}
