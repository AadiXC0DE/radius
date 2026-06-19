import type { BrowserShellTerminalStopSessionRequest } from '@shared/terminal/contracts'

import {
  registerTabDestroyedCleanup,
  unregisterTabDestroyedCleanup,
} from '@renderer/features/tabs/state/tab-destroyed-cleanup'

import { disposeRetainedTerminalViewsForSession } from './terminal-view-retention'

/**
 * Ownership ledger for pty sessions: which browser tabs reference each
 * session key. The main-process terminal service keeps ptys alive
 * across renderer unmounts (that's what makes tab switches non-lossy),
 * so something must say when a pty is no longer reachable from any UI.
 * The rule: a session dies when the last browser tab that started or
 * attached it is destroyed. A session shared between a chat tab's dock
 * and a popout tab survives until both close.
 */
interface TerminalSessionRecord {
  terminalId: string | null
  stopSessionRequest: BrowserShellTerminalStopSessionRequest
  owners: Set<number>
}

const sessionsByKey = new Map<string, TerminalSessionRecord>()

function terminalSessionCleanupKey(sessionKey: string): string {
  return `terminal-session:${sessionKey}`
}

export function registerTerminalSessionOwner(
  sessionKey: string,
  browserTabId: number,
  stopSessionRequest: BrowserShellTerminalStopSessionRequest,
): void {
  let record = sessionsByKey.get(sessionKey)
  if (!record) {
    record = { terminalId: null, stopSessionRequest, owners: new Set() }
    sessionsByKey.set(sessionKey, record)
  } else {
    record.stopSessionRequest = stopSessionRequest
  }
  if (record.owners.has(browserTabId)) return
  record.owners.add(browserTabId)
  registerTabDestroyedCleanup(
    browserTabId,
    terminalSessionCleanupKey(sessionKey),
    () => releaseTerminalSessionOwner(sessionKey, browserTabId),
  )
}

export function setTerminalSessionTerminalId(
  sessionKey: string,
  terminalId: string,
): boolean {
  const record = sessionsByKey.get(sessionKey)
  if (!record) return false
  record.terminalId = terminalId
  return true
}

function releaseTerminalSessionOwner(sessionKey: string, browserTabId: number): void {
  const record = sessionsByKey.get(sessionKey)
  if (!record) return
  record.owners.delete(browserTabId)
  if (record.owners.size === 0) killTerminalSession(sessionKey)
}

/** Stop the pty and drop every retained xterm view for the session. */
export function killTerminalSession(sessionKey: string): void {
  const record = sessionsByKey.get(sessionKey)
  sessionsByKey.delete(sessionKey)
  if (record) {
    for (const owner of record.owners) {
      unregisterTabDestroyedCleanup(owner, terminalSessionCleanupKey(sessionKey))
    }
  }
  const terminalId = record?.terminalId
  if (terminalId) {
    void window.browserShell.terminal.stop({ terminalId })
  } else if (record?.stopSessionRequest) {
    void window.browserShell.terminal.stopSession(record.stopSessionRequest)
  }
  disposeRetainedTerminalViewsForSession(sessionKey)
}
