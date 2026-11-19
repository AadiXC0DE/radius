import type { ExtractedTabsSnapshot } from './types.js'

/** Overlay a browser-owned sidebar onto a Chromium session. The sidebar owns
 * ordering and identities; URL matching is only a one-to-one legacy fallback. */
export function mergeImportedTabSnapshots<T extends ExtractedTabsSnapshot>(
  session: T,
  sidebar: ExtractedTabsSnapshot | null,
): T {
  if (!sidebar || (!sidebar.sourceIsAuthoritative && !sidebar.tabs.length && !sidebar.groups.length)) return session
  const used = new Set<number>()
  const originalToMerged = new Map<number, number>()
  const sidebarToMerged = new Map<number, number>()
  const tabs: T['tabs'] = []
  for (const [index, tab] of sidebar.tabs.entries()) {
    let found = tab.sourceId ? session.tabs.findIndex((candidate, i) => !used.has(i) && candidate.sourceId === tab.sourceId) : -1
    if (found < 0 && tab.sourceSessionId != null) found = session.tabs.findIndex((candidate, i) => !used.has(i) && candidate.sourceSessionId === tab.sourceSessionId)
    if (found < 0) found = session.tabs.findIndex((candidate, i) =>
      !used.has(i) && candidate.url.trim() === tab.url.trim()
      && (!candidate.sourceId || !tab.sourceId)
      && (candidate.sourceSessionId == null || tab.sourceSessionId == null)
      && (!candidate.groupId || candidate.groupId === tab.groupId)
      && (!candidate.pinned || tab.pinned === true),
    )
    const merged = tabs.length
    sidebarToMerged.set(index, merged)
    if (found >= 0) {
      used.add(found)
      originalToMerged.set(found, merged)
    }
    const entry = { ...(found >= 0 ? session.tabs[found] : {}), ...tab }
    // An authoritative grouped row must not retain a stale Chromium pin.
    if (tab.groupId && !tab.pinned) delete entry.pinned
    tabs.push(entry)
  }
  for (const [index, tab] of session.tabs.entries()) {
    if (used.has(index) || sidebar.sourceIsAuthoritative) continue
    originalToMerged.set(index, tabs.length)
    tabs.push({ ...tab })
  }
  const mapIndexes = (indexes: number[], mapping: Map<number, number>) =>
    indexes.flatMap(index => mapping.has(index) ? [mapping.get(index)!] : [])
  const groups = sidebar.groups.map(group => ({ ...group, tabIndexes: mapIndexes(group.tabIndexes, sidebarToMerged) }))
  for (const group of sidebar.sourceIsAuthoritative ? [] : session.groups) {
    const indexes = mapIndexes(group.tabIndexes, originalToMerged).filter(index => tabs[index].groupId === group.id && !tabs[index].pinned)
    const existing = groups.find(candidate => candidate.id === group.id)
    if (existing) existing.tabIndexes.push(...indexes.filter(index => !existing.tabIndexes.includes(index)))
    else groups.push({ ...group, tabIndexes: indexes })
  }
  const splits = (sidebar.splits ?? []).map(split => ({
    ...split, tabIndexes: mapIndexes(split.tabIndexes, sidebarToMerged),
    ...(split.activeTabIndex != null ? { activeTabIndex: sidebarToMerged.get(split.activeTabIndex) ?? null } : {}),
  }))
  for (const split of sidebar.sourceIsAuthoritative ? [] : session.splits ?? []) {
    if (splits.some(candidate => candidate.id === split.id)) continue
    if (split.tabIndexes.some(index => splits.some(candidate => candidate.tabIndexes.includes(originalToMerged.get(index) ?? -1)))) continue
    splits.push({ ...split, tabIndexes: mapIndexes(split.tabIndexes, originalToMerged),
      ...(split.activeTabIndex != null ? { activeTabIndex: originalToMerged.get(split.activeTabIndex) ?? null } : {}) })
  }
  const result = { ...session, ...sidebar, tabs, groups, splits,
    activeTabIndex: (session.activeTabIndex != null ? originalToMerged.get(session.activeTabIndex) : undefined)
      ?? (sidebar.activeTabIndex != null ? sidebarToMerged.get(sidebar.activeTabIndex) : undefined) ?? null,
  }
  if (!splits.length) delete (result as ExtractedTabsSnapshot).splits
  return result
}
