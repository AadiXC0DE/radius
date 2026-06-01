import * as React from 'react'

import {
  browserShellSolTurnStore,
  type BrowserShellSolTurnSnapshot,
} from '../browser-shell-sol-turn-store'

export function useBrowserShellSolTurnSnapshot(
  scopeId: string,
  sessionId: string,
): BrowserShellSolTurnSnapshot {
  return React.useSyncExternalStore(
    React.useCallback(
      (listener) => browserShellSolTurnStore.subscribe(scopeId, sessionId, listener),
      [scopeId, sessionId],
    ),
    React.useCallback(
      () => browserShellSolTurnStore.getSnapshot(scopeId, sessionId),
      [scopeId, sessionId],
    ),
    React.useCallback(
      () => browserShellSolTurnStore.getSnapshot(scopeId, sessionId),
      [scopeId, sessionId],
    ),
  )
}
