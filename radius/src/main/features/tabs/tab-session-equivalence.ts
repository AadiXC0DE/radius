import type { BrowserShellProfileTabSessionSnapshot } from '@shared/tabs/tab-session'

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
  actualValue: unknown
  expectedValue: unknown
}

export type TabSessionSnapshotComparison = {
  equivalent: boolean
  divergences: TabSessionSnapshotDivergence[]
  actualSummary: TabSessionSnapshotSummary
  expectedSummary: TabSessionSnapshotSummary
}

const MAX_DIVERGENCES = 32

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
  actualValue: unknown,
  expectedValue: unknown,
  path: string,
  divergences: TabSessionSnapshotDivergence[],
): void {
  if (divergences.length >= MAX_DIVERGENCES) return
  if (Object.is(actualValue, expectedValue)) return

  if (Array.isArray(actualValue) && Array.isArray(expectedValue)) {
    if (actualValue.length !== expectedValue.length) {
      divergences.push({
        path: `${path}.length`,
        actualValue: actualValue.length,
        expectedValue: expectedValue.length,
      })
    }
    const length = Math.min(actualValue.length, expectedValue.length)
    for (let index = 0; index < length && divergences.length < MAX_DIVERGENCES; index += 1) {
      collectDivergences(actualValue[index], expectedValue[index], `${path}[${index}]`, divergences)
    }
    return
  }

  if (
    actualValue &&
    expectedValue &&
    typeof actualValue === 'object' &&
    typeof expectedValue === 'object'
  ) {
    const actualRecord = actualValue as Record<string, unknown>
    const expectedRecord = expectedValue as Record<string, unknown>
    const keys = new Set([...Object.keys(actualRecord), ...Object.keys(expectedRecord)])
    for (const key of [...keys].sort()) {
      collectDivergences(
        actualRecord[key],
        expectedRecord[key],
        `${path}.${key}`,
        divergences,
      )
      if (divergences.length >= MAX_DIVERGENCES) return
    }
    return
  }

  divergences.push({ path, actualValue, expectedValue })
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
  actualSnapshot: BrowserShellProfileTabSessionSnapshot,
  expectedSnapshot: BrowserShellProfileTabSessionSnapshot,
): TabSessionSnapshotComparison {
  const divergences: TabSessionSnapshotDivergence[] = []
  collectDivergences(
    comparableValue(actualSnapshot),
    comparableValue(expectedSnapshot),
    '$',
    divergences,
  )
  return {
    equivalent: divergences.length === 0,
    divergences,
    actualSummary: summarizeTabSessionSnapshot(actualSnapshot),
    expectedSummary: summarizeTabSessionSnapshot(expectedSnapshot),
  }
}
