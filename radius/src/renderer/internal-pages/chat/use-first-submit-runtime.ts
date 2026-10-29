import { useEffect, useState } from 'react'
import type { BrowserShellRuntimeSelection } from '@shared/chat/contracts'

export function runtimeSelectionValuesEqual(
  left: BrowserShellRuntimeSelection,
  right: BrowserShellRuntimeSelection,
): boolean {
  return (
    left.provider === right.provider
    && left.model === right.model
    && left.credentialSource === right.credentialSource
    && left.intelligenceLevel === right.intelligenceLevel
    && left.speed === right.speed
    && left.agentExecutionMode === right.agentExecutionMode
    && left.permissionMode === right.permissionMode
    && left.chatMode === right.chatMode
  )
}

/** Keep the submitted selection until the new conversation acknowledges it.
 * Start-page snapshots and conversation snapshots have separate revisions.
 */
export function useFirstSubmitRuntime(
  snapshotChatId: string | null,
  snapshotRuntime: BrowserShellRuntimeSelection | undefined,
) {
  const [runtime, setRuntime] = useState<BrowserShellRuntimeSelection | null>(null)
  useEffect(() => {
    if (!snapshotChatId || !snapshotRuntime) return
    setRuntime(current => current && runtimeSelectionValuesEqual(snapshotRuntime, current) ? null : current)
  }, [snapshotChatId, snapshotRuntime])
  return [runtime, setRuntime] as const
}
