export interface ProjectedTabIdentity {
  tabId: number
  active: boolean
  highlighted: boolean
}

export interface CreatedTabProjection<T extends ProjectedTabIdentity> {
  tab: T
  index?: number
}

function withActiveState<T extends ProjectedTabIdentity>(tab: T, activeTabId: number | null): T {
  const active = tab.tabId === activeTabId
  if (tab.active === active && tab.highlighted === active) return tab
  return { ...tab, active, highlighted: active }
}

/**
 * Apply only the create delta while preserving object identity for unaffected
 * tabs. Indices are interpreted against the progressively updated list.
 */
export function projectCreatedTabs<T extends ProjectedTabIdentity>(
  currentTabs: readonly T[],
  created: readonly CreatedTabProjection<T>[],
  activeTabId: number | null,
): T[] {
  const createdIds = new Set(created.map(({ tab }) => tab.tabId))
  const nextTabs = currentTabs
    .filter((tab) => !createdIds.has(tab.tabId))
    .map((tab) => withActiveState(tab, activeTabId))

  for (const { tab, index } of created) {
    const projected = withActiveState(tab, activeTabId)
    const insertionIndex = typeof index === 'number' && Number.isFinite(index)
      ? Math.max(0, Math.min(nextTabs.length, Math.floor(index)))
      : nextTabs.length
    nextTabs.splice(insertionIndex, 0, projected)
  }
  return nextTabs
}

/** Apply only the close delta and activate the acknowledged successor. */
export function projectClosedTabs<T extends ProjectedTabIdentity>(
  currentTabs: readonly T[],
  closedTabIds: readonly number[],
  activeTabId: number | null,
): T[] {
  const closed = new Set(closedTabIds)
  return currentTabs
    .filter((tab) => !closed.has(tab.tabId))
    .map((tab) => withActiveState(tab, activeTabId))
}
