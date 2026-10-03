import type { BrowserShellTerminalStopSessionRequest } from '@shared/terminal/contracts'
import { registerTabDestroyedCleanup, unregisterTabDestroyedCleanup } from '@renderer/features/tabs/state/tab-destroyed-cleanup'
import { disposeRetainedTerminalView } from './terminal-view-retention'

interface TerminalViewOwnership {
  sessionKey: string
  retainKey: string
  terminalId: string | null
  request: BrowserShellTerminalStopSessionRequest & { ownerId: string }
  browserTabs: Set<number>
}

// Local entries retain UI and subscribe to tab destruction. Main owns the
// cross-renderer lease count, so closing a popout cannot kill another view's PTY.
const viewsByOwner = new Map<string, TerminalViewOwnership>()
const cleanupKey = (ownerId: string) => 'terminal-view:' + ownerId

export function registerTerminalSessionOwner(
  sessionKey: string,
  browserTabId: number | undefined,
  request: BrowserShellTerminalStopSessionRequest & { ownerId: string },
  retainKey: string,
): void {
  let record = viewsByOwner.get(request.ownerId)
  if (!record) {
    record = { sessionKey, retainKey, terminalId: null, request, browserTabs: new Set() }
    viewsByOwner.set(request.ownerId, record)
  }
  if (browserTabId === undefined || record.browserTabs.has(browserTabId)) return
  record.browserTabs.add(browserTabId)
  registerTabDestroyedCleanup(browserTabId, cleanupKey(request.ownerId), () => {
    record.browserTabs.delete(browserTabId)
    if (record.browserTabs.size === 0) killTerminalSession(sessionKey, request.ownerId)
  })
}

export function setTerminalSessionTerminalId(sessionKey: string, terminalId: string, ownerId: string): boolean {
  const record = viewsByOwner.get(ownerId)
  if (!record || record.sessionKey !== sessionKey) return false
  record.terminalId = terminalId
  return true
}

/** Release one view. Main terminates the process only after the final lease. */
export function killTerminalSession(sessionKey: string, ownerId: string): void {
  const record = viewsByOwner.get(ownerId)
  if (!record || record.sessionKey !== sessionKey) return
  viewsByOwner.delete(ownerId)
  for (const tab of record.browserTabs) unregisterTabDestroyedCleanup(tab, cleanupKey(ownerId))
  if (record.terminalId) {
    void window.browserShell.terminal.stop({ terminalId: record.terminalId, ownerId })
  } else {
    void window.browserShell.terminal.stopSession(record.request)
  }
  disposeRetainedTerminalView(record.retainKey)
}
