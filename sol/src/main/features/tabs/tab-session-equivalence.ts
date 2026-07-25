import type { BrowserShellProfileTabSessionSnapshot } from '@shared/tabs/tab-session'

export type TabSessionReadMode = 'legacy' | 'shadow' | 'bridge'

export type TabSessionSnapshotSummary = {
  revision: number | null
  windowCount: number
  tabCount: number
  groupCount: number
  splitCount: number
  navigationEntryCount: number
  activeWindowId: string | null
  activeTabIds: Array<{ windowId: string; tabId: string | null }>
}

export type TabSessionSnapshotDivergence = {
  path: string
  nativeValue: unknown
  legacyValue: unknown
}

export type TabSessionSnapshotComparison = {
  equivalent: boolean
  divergences: TabSessionSnapshotDivergence[]
  nativeSummary: TabSessionSnapshotSummary
  legacySummary: TabSessionSnapshotSummary
}

export type TabSessionReadSelection = {
  snapshot: BrowserShellProfileTabSessionSnapshot | null
  source: 'legacy' | 'native' | 'none'
  fallback: boolean
  trigger: string | null
  comparison: TabSessionSnapshotComparison | null
}

const MAX_DIVERGENCES = 32

export function resolveTabSessionReadMode(
  value = process.env['SOL_TAB_SESSION_READ_MODE'],
): TabSessionReadMode {
  if (value === 'legacy' || value === 'shadow' || value === 'bridge') return value
  return 'bridge'
}

function comparableValue(value: unknown, key = ''): unknown {
  if (key === 'updatedAt') return undefined
  if (Array.isArray(value)) {
    return value.map((item) => comparableValue(item))
  }
  if (!value || typeof value !== 'object') return value

  const record = value as Record<string, unknown>
  const result: Record<string, unknown> = {}
  for (const childKey of Object.keys(record).sort()) {
    if (
      childKey === 'updatedAt' ||
      childKey === 'preserveWhenEmpty' ||
      childKey === 'emptyGroupOrderIndex'
    ) {
      continue
    }
    const child = comparableValue(record[childKey], childKey)
    if (child !== undefined) result[childKey] = child
  }
  return result
}

function collectDivergences(
  nativeValue: unknown,
  legacyValue: unknown,
  path: string,
  divergences: TabSessionSnapshotDivergence[],
): void {
  if (divergences.length >= MAX_DIVERGENCES) return
  if (Object.is(nativeValue, legacyValue)) return

  if (Array.isArray(nativeValue) && Array.isArray(legacyValue)) {
    if (nativeValue.length !== legacyValue.length) {
      divergences.push({
        path: `${path}.length`,
        nativeValue: nativeValue.length,
        legacyValue: legacyValue.length,
      })
    }
    const length = Math.min(nativeValue.length, legacyValue.length)
    for (let index = 0; index < length && divergences.length < MAX_DIVERGENCES; index += 1) {
      collectDivergences(nativeValue[index], legacyValue[index], `${path}[${index}]`, divergences)
    }
    return
  }

  if (
    nativeValue &&
    legacyValue &&
    typeof nativeValue === 'object' &&
    typeof legacyValue === 'object'
  ) {
    const nativeRecord = nativeValue as Record<string, unknown>
    const legacyRecord = legacyValue as Record<string, unknown>
    const keys = new Set([...Object.keys(nativeRecord), ...Object.keys(legacyRecord)])
    for (const key of [...keys].sort()) {
      collectDivergences(
        nativeRecord[key],
        legacyRecord[key],
        `${path}.${key}`,
        divergences,
      )
      if (divergences.length >= MAX_DIVERGENCES) return
    }
    return
  }

  divergences.push({ path, nativeValue, legacyValue })
}

function splitCount(value: unknown): number {
  if (!value || typeof value !== 'object') return 0
  const record = value as Record<string, unknown>
  const own = record['kind'] === 'split' ? 1 : 0
  const children = Array.isArray(record['children']) ? record['children'] : []
  return own + children.reduce((count, child) => count + splitCount(child), 0)
}

export function summarizeTabSessionSnapshot(
  snapshot: BrowserShellProfileTabSessionSnapshot,
): TabSessionSnapshotSummary {
  return {
    revision: snapshot.windows.length > 0
      ? Math.max(...snapshot.windows.map((window) => window.updatedAt))
      : null,
    windowCount: snapshot.windows.length,
    tabCount: snapshot.windows.reduce((count, window) => count + window.tabs.length, 0),
    groupCount: snapshot.windows.reduce((count, window) => count + window.groups.length, 0),
    splitCount: snapshot.windows.reduce((count, window) => (
      count + (window.layout?.slots ?? []).reduce((slotCount, slot) => slotCount + splitCount(slot.root), 0)
    ), 0),
    navigationEntryCount: snapshot.windows.reduce((count, window) => (
      count + window.tabs.reduce((tabCount, tab) => (
        tabCount + (tab.navigationHistory?.entries.length ?? 0)
      ), 0)
    ), 0),
    activeWindowId: snapshot.lastActiveWindowId,
    activeTabIds: snapshot.windows.map((window) => ({
      windowId: window.id,
      tabId: window.activeTabId,
    })),
  }
}

export function compareTabSessionSnapshots(
  nativeSnapshot: BrowserShellProfileTabSessionSnapshot,
  legacySnapshot: BrowserShellProfileTabSessionSnapshot,
): TabSessionSnapshotComparison {
  const divergences: TabSessionSnapshotDivergence[] = []
  collectDivergences(
    comparableValue(nativeSnapshot),
    comparableValue(legacySnapshot),
    '$',
    divergences,
  )
  return {
    equivalent: divergences.length === 0,
    divergences,
    nativeSummary: summarizeTabSessionSnapshot(nativeSnapshot),
    legacySummary: summarizeTabSessionSnapshot(legacySnapshot),
  }
}

export function selectTabSessionRead(input: {
  mode: TabSessionReadMode
  nativeSnapshot: BrowserShellProfileTabSessionSnapshot | null
  legacySnapshot: BrowserShellProfileTabSessionSnapshot | null
}): TabSessionReadSelection {
  const { legacySnapshot, mode, nativeSnapshot } = input
  const comparison = nativeSnapshot && legacySnapshot
    ? compareTabSessionSnapshots(nativeSnapshot, legacySnapshot)
    : null

  if (mode === 'legacy' || mode === 'shadow') {
    if (legacySnapshot) {
      return {
        snapshot: legacySnapshot,
        source: 'legacy',
        fallback: false,
        trigger: mode === 'shadow' && comparison && !comparison.equivalent
          ? 'shadow-divergence'
          : null,
        comparison,
      }
    }
    if (nativeSnapshot) {
      return {
        snapshot: nativeSnapshot,
        source: 'native',
        fallback: true,
        trigger: 'legacy-snapshot-missing',
        comparison,
      }
    }
    return { snapshot: null, source: 'none', fallback: false, trigger: null, comparison }
  }

  if (nativeSnapshot && legacySnapshot) {
    if (comparison?.equivalent) {
      return {
        snapshot: nativeSnapshot,
        source: 'native',
        fallback: false,
        trigger: null,
        comparison,
      }
    }
    return {
      snapshot: legacySnapshot,
      source: 'legacy',
      fallback: true,
      trigger: 'snapshot-divergence',
      comparison,
    }
  }
  if (nativeSnapshot) {
    return {
      snapshot: nativeSnapshot,
      source: 'native',
      fallback: false,
      trigger: 'legacy-snapshot-missing',
      comparison,
    }
  }
  if (legacySnapshot) {
    return {
      snapshot: legacySnapshot,
      source: 'legacy',
      fallback: false,
      trigger: 'native-snapshot-missing',
      comparison,
    }
  }
  return { snapshot: null, source: 'none', fallback: false, trigger: null, comparison }
}
