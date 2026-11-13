import type { ImportCandidate, ImportJob } from './flow'
import type { SettingsImportKind } from '@shared/settings/import-data'
/** The selected plan is also the preview's source of truth. One account job per source profile. */
export function buildImportPlan(input: {
  kind: SettingsImportKind
  candidates: readonly ImportCandidate[]
  selected: ReadonlySet<string>
  destination: string
  includeOpenTabs: boolean
}): ImportJob[] {
  const jobs = new Map<string, ImportJob>()
  for (const candidate of input.candidates) {
    if (!input.selected.has(candidate.id)) continue
    const grouped = input.kind === 'browser' || input.kind === 'tabs'
    const key = grouped
      ? `${candidate.source}\0${candidate.profilePath}`
      : candidate.id
    const existing = jobs.get(key)
    if (existing) {
      existing.spaces?.push(candidate)
      continue
    }
    jobs.set(key, {
      id: candidate.id,
      kind: input.kind,
      candidate,
      destination: input.destination,
      includeOpenTabs: input.includeOpenTabs,
      ...(input.kind === 'tabs' ? { spaces: [candidate] } : {}),
    })
  }
  return [...jobs.values()]
}

export function tabsForImport(
  snapshot:
    | import('@shared/profiles/contracts').BrowserShellImportedTabsSnapshot
    | undefined,
  includeOpen: boolean,
) {
  if (!snapshot) return undefined
  const indexes = new Map<number, number>()
  const tabs = snapshot.tabs
    .filter((tab, index) => {
      if (!includeOpen && !tab.pinned && !tab.groupId) return false
      indexes.set(index, indexes.size)
      return true
    })
    .map((tab) => ({ ...tab, ...(tab.pinned ? {} : { discarded: true }) }))
  return {
    ...snapshot,
    tabs,
    groups: snapshot.groups
      .map((group) => ({
        ...group,
        tabIndexes: group.tabIndexes.flatMap((i) =>
          indexes.has(i) ? [indexes.get(i) ?? 0] : [],
        ),
      }))
      .filter((group) => group.tabIndexes.length || snapshot.groups.find(source => source.id === group.id)?.tabIndexes.length === 0),
    splits: snapshot.splits
      ?.filter((split) => split.tabIndexes.every((i) => indexes.has(i)))
      .map((split) => ({
        ...split,
        tabIndexes: split.tabIndexes.map((i) => indexes.get(i) ?? 0),
        activeTabIndex:
          split.activeTabIndex == null
            ? split.activeTabIndex
            : (indexes.get(split.activeTabIndex) ?? null),
      })),
    activeTabIndex:
      snapshot.activeTabIndex == null
        ? tabs.length
          ? 0
          : null
        : (indexes.get(snapshot.activeTabIndex) ?? (tabs.length ? 0 : null)),
  }
}
