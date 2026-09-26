export type SidebarAcceptedTabCloseDetail = {
  activeTabId: number | null
  closedTabIds: readonly number[]
  removedGroupIds: readonly string[]
}

type SidebarAcceptedTabCloseListener = (detail: SidebarAcceptedTabCloseDetail) => void

const listeners = new Set<SidebarAcceptedTabCloseListener>()

export function subscribeAcceptedSidebarTabClose(
  listener: SidebarAcceptedTabCloseListener,
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function presentAcceptedSidebarTabClose(detail: SidebarAcceptedTabCloseDetail): void {
  for (const listener of [...listeners]) listener(detail)
}
