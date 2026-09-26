import { BrowserShellStreamingSessionService } from './browser-shell-streaming-session'
import { browserShellRadiusTurnStore } from './browser-shell-radius-turn-store'

export function stopBrowserShellChatSession(
  scopeId: string,
  sessionId: string,
  cwdPath?: string,
  options: { showStoppedNotice?: boolean } = {},
): void {
  const { activeTurnId, activeRequestId } = browserShellRadiusTurnStore.getSnapshot(
    scopeId,
    sessionId,
  )
  if (activeTurnId || activeRequestId) {
    window.browserShell.chatTurnCancel({
      ...(activeTurnId ? { turnId: activeTurnId } : {}),
      ...(activeRequestId ? { requestId: activeRequestId } : {}),
    })
  }
  if (options.showStoppedNotice !== false) {
    browserShellRadiusTurnStore.markActiveTurnStopped(scopeId, sessionId)
  }
  BrowserShellStreamingSessionService.stop(scopeId, sessionId, cwdPath)
}
