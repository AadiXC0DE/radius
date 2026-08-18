import * as React from 'react'

import {
  browserShellRadiusTurnStore,
  type BrowserShellRadiusTurnSnapshot,
} from '../browser-shell-radius-turn-store'

export function useBrowserShellRadiusTurnSnapshot(
  scopeId: string,
  sessionId: string,
): BrowserShellRadiusTurnSnapshot {
  return React.useSyncExternalStore(
    React.useCallback(
      (listener) => browserShellRadiusTurnStore.subscribe(scopeId, sessionId, listener),
      [scopeId, sessionId],
    ),
    React.useCallback(
      () => browserShellRadiusTurnStore.getSnapshot(scopeId, sessionId),
      [scopeId, sessionId],
    ),
    React.useCallback(
      () => browserShellRadiusTurnStore.getSnapshot(scopeId, sessionId),
      [scopeId, sessionId],
    ),
  )
}
