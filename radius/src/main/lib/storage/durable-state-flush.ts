import * as electron from 'electron'
import type { Session } from 'electron'
import { DURABLE_STATE_FLUSH_CHANNEL } from '@shared/storage/durable-state-flush'

type FlushableSession = Pick<Session, 'flushStorageData'>

/** Flushes each distinct session once; tolerates sessions that cannot flush. */
export function flushSessionsStorage(sessions: Iterable<FlushableSession | null | undefined>): number {
  const seen = new Set<FlushableSession>()
  for (const session of sessions) {
    if (!session || seen.has(session)) continue
    seen.add(session)
    try {
      session.flushStorageData()
    } catch {
      // A session mid-teardown cannot flush; nothing else to do.
    }
  }
  return seen.size
}

/** Every live BrowserWindow's session plus the default session. */
export function liveWindowSessions(): FlushableSession[] {
  const sessions: FlushableSession[] = []
  for (const window of electron.BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    try {
      sessions.push(window.webContents.session)
    } catch {
      // Destroying window.
    }
  }
  try {
    sessions.push(electron.session.defaultSession)
  } catch {
    // No default session (tests).
  }
  return sessions
}

export function registerDurableStateFlushHandler(): void {
  electron.ipcMain.handle(DURABLE_STATE_FLUSH_CHANNEL, (event) => {
    flushSessionsStorage([event.sender.session])
    return true
  })
}
