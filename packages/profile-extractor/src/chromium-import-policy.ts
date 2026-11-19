import type { ExtractedTabsSnapshot, ProfileExtractorWarning } from './types.js'

const importable = (value: string): boolean => {
  try { return ['http:', 'https:', 'file:'].includes(new URL(value).protocol) } catch { return false }
}

/** Destination policy, separate from the lossless source parser. Never resurrect
 * an older navigation or older session when the selected page is unsupported. */
export function chromiumSessionForImport(source: ExtractedTabsSnapshot | null): {
  snapshot: ExtractedTabsSnapshot | null; warnings: ProfileExtractorWarning[]
} {
  if (!source) return { snapshot: null, warnings: [] }
  const warnings: ProfileExtractorWarning[] = []
  const warn = (message: string): void => { warnings.push({ code: 'chromium_destination_url_unsupported', surface: 'tabs', message }) }
  const indexes = new Map<number, number>()
  const tabs = source.tabs.flatMap((tab, index) => {
    if (!importable(tab.url)) { warn('A source tab uses an unsupported destination URL scheme and was not restored. Its older navigation was not substituted.'); return [] }
    indexes.set(index, indexes.size)
    if (!tab.navigationHistory) return [{ ...tab }]
    const entries = tab.navigationHistory.entries.filter(entry => importable(entry.url))
    const activeIndex = tab.navigationHistory.entries.slice(0, tab.navigationHistory.activeIndex).filter(entry => importable(entry.url)).length
    if (entries.length !== tab.navigationHistory.entries.length) warn('Unsupported destination URL schemes were omitted from an imported tab navigation history.')
    return [{ ...tab, navigationHistory: { activeIndex, entries: entries.map(entry => ({ ...entry })) } }]
  })
  if (!tabs.length) return { snapshot: null, warnings }
  const groups = source.groups.flatMap(group => {
    const tabIndexes = group.tabIndexes.flatMap(index => indexes.has(index) ? [indexes.get(index)!] : [])
    return tabIndexes.length ? [{ ...group, tabIndexes }] : []
  })
  const splits = source.splits?.flatMap(split => {
    const retained = split.tabIndexes.flatMap((index, position) => indexes.has(index) ? [{ index: indexes.get(index)!, position }] : [])
    if (retained.length < 2) return []
    const activeTabIndex = typeof split.activeTabIndex === 'number' ? indexes.get(split.activeTabIndex) ?? null : split.activeTabIndex
    return [{ ...split, tabIndexes: retained.map(entry => entry.index),
      ...(split.sizes ? { sizes: retained.map(entry => split.sizes![entry.position]) } : {}), activeTabIndex }]
  })
  const activeTabIndex = source.activeTabIndex === null ? null : indexes.get(source.activeTabIndex) ?? 0
  return { snapshot: { version: 1, tabs, groups, ...(splits ? { splits } : {}), activeTabIndex }, warnings }
}
