import type { WorkspaceSnapshot } from '../workspace/tab-workspace-model'

/** Close selection is native workspace state, never layout/DOM focus memory. */
export function activeTabCloseTarget<T extends { readonly id: number; readonly isDestroyed: boolean }>(
  workspace: Pick<WorkspaceSnapshot, 'activeTabId' | 'orderedTabIds'>,
  handles: readonly T[],
): T | null {
  const { activeTabId, orderedTabIds } = workspace
  if (activeTabId === null || !orderedTabIds.includes(activeTabId)) return null
  return handles.find((handle) => handle.id === activeTabId && !handle.isDestroyed) ?? null
}
