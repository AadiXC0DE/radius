export const SIDEBAR_ACCEPTED_TAB_CLOSE_EVENT = 'browser-shell:sidebar-accepted-tab-close'

export type SidebarAcceptedTabCloseDetail = {
  activeTabId: number | null
  closedTabIds: readonly number[]
  removedGroupIds: readonly string[]
}

export function presentAcceptedSidebarTabClose(detail: SidebarAcceptedTabCloseDetail): void {
  window.dispatchEvent(new CustomEvent<SidebarAcceptedTabCloseDetail>(
    SIDEBAR_ACCEPTED_TAB_CLOSE_EVENT,
    { detail },
  ))
}
