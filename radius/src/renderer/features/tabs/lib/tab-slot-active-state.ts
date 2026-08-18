export type TabSlotActiveState = {
  readonly activeCellId: string | null
  readonly activeTabId: number | null
}

export type TabSlotVisibleActiveState = TabSlotActiveState & {
  readonly draggingTabId?: number | null
  readonly isTabDragInProgress?: boolean
}

export type TabSlotActiveLeaf = {
  readonly id?: string | null
  readonly tabId: number
}

export function findActiveTabSlotLeaf<T extends TabSlotActiveLeaf>(
  leaves: readonly T[],
  state: TabSlotActiveState,
): T | null {
  if (state.activeTabId !== null) {
    return leaves.find((leaf) => leaf.tabId === state.activeTabId) ?? null
  }
  if (state.activeCellId !== null) {
    return leaves.find((leaf) => leaf.id === state.activeCellId) ?? null
  }
  return null
}

export function isTabSlotLeafActive(
  leaf: TabSlotActiveLeaf,
  state: TabSlotActiveState,
): boolean {
  if (state.activeTabId !== null) {
    return leaf.tabId === state.activeTabId
  }
  return state.activeCellId !== null && leaf.id === state.activeCellId
}

export function isTabSlotEntryActive(
  leaves: readonly TabSlotActiveLeaf[],
  state: TabSlotActiveState,
): boolean {
  return findActiveTabSlotLeaf(leaves, state) !== null
}

export function getTabSlotVisibleActiveState(
  leaves: readonly TabSlotActiveLeaf[],
  state: TabSlotVisibleActiveState,
): TabSlotActiveState {
  const activeLeaf = findActiveTabSlotLeaf(leaves, state)
  if (
    activeLeaf &&
    state.isTabDragInProgress === true &&
    state.draggingTabId === activeLeaf.tabId
  ) {
    return {
      activeCellId: null,
      activeTabId: null,
    }
  }

  return {
    activeCellId: state.activeCellId,
    activeTabId: state.activeTabId,
  }
}

export function isTabSlotEntryVisiblyActive(
  leaves: readonly TabSlotActiveLeaf[],
  state: TabSlotVisibleActiveState,
): boolean {
  return isTabSlotEntryActive(leaves, getTabSlotVisibleActiveState(leaves, state))
}

export function isTabGroupVisiblyActive(
  tabIds: readonly number[],
  state: TabSlotVisibleActiveState,
): boolean {
  if (state.activeTabId === null) return false
  if (
    state.isTabDragInProgress === true &&
    state.draggingTabId === state.activeTabId
  ) {
    return false
  }
  return tabIds.includes(state.activeTabId)
}
