import type { BrowserShellTabSessionSnapshot } from '../../shared/tabs/tab-session.ts'

type Inspection = 'ok' | 'unavailable' | 'failed'
type NativeRestoreWindow = {
  getBrowserTabs?: () => readonly unknown[]
  getBrowserTabSessionRestoreDiagnostics?: () => unknown
}

const NATIVE_COUNTERS = ['requestedTabCount', 'restoredTabCount', 'skippedTabCount', 'skippedGroupCount', 'skippedOpenerCount'] as const
function boundedCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1_000_000 ? value : null
}

/** Why native restore left tabs out, as a count per reason. Reasons are the
 * engine's fixed identifiers (`maxTabs`, `invalidUrl`, ...); anything that is
 * not a short identifier is counted as `other`, so no URL or title can pass. */
function countSkippedTabReasons(tabs: unknown): Record<string, number> | undefined {
  if (!Array.isArray(tabs)) return undefined
  const counts: Record<string, number> = {}
  for (const tab of tabs) {
    const reason = tab && typeof tab === 'object' ? (tab as Record<string, unknown>).skippedReason : undefined
    if (typeof reason !== 'string' || !reason) continue
    const key = /^[A-Za-z]{1,48}$/.test(reason) ? reason : 'other'
    counts[key] = (counts[key] ?? 0) + 1
  }
  return Object.keys(counts).length ? counts : undefined
}

/** Evidence only: do not recreate tabs or consume the saved session here. */
export function inspectNativeStartupRestore(
  window: NativeRestoreWindow,
  snapshot: BrowserShellTabSessionSnapshot,
  options: { profilePersistentTabs?: boolean; maxTabs?: number },
) {
  let tabInspection: Inspection = 'unavailable'
  let nativeTabs: number | null = null
  if (window.getBrowserTabs) {
    try {
      const tabs = window.getBrowserTabs()
      if (!Array.isArray(tabs)) throw new Error('Invalid tab snapshot')
      nativeTabs = tabs.length
      tabInspection = 'ok'
    } catch { tabInspection = 'failed' }
  }
  let diagnosticInspection: Inspection = 'unavailable'
  const nativeCounters: Partial<Record<typeof NATIVE_COUNTERS[number], number | null>> = {}
  let skippedTabReasons: Record<string, number> | undefined
  if (window.getBrowserTabSessionRestoreDiagnostics) {
    try {
      const value = window.getBrowserTabSessionRestoreDiagnostics()
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid restore diagnostics')
      for (const key of NATIVE_COUNTERS) nativeCounters[key] = boundedCount((value as Record<string, unknown>)[key])
      skippedTabReasons = countSkippedTabReasons((value as Record<string, unknown>).tabs)
      diagnosticInspection = 'ok'
    } catch { diagnosticInspection = 'failed' }
  }
  // Persistent profile tabs can be merged into the restore request (or
  // duplicate session entries folded together) before native population.
  // Compare with that authoritative request while retaining the saved counts.
  const expectedNativeTabs = nativeCounters.requestedTabCount ?? snapshot.tabs.length
  const outcome = tabInspection !== 'ok' ? 'inspection-unavailable'
    : nativeTabs === 0 && snapshot.tabs.length > 0 ? 'empty-native-model'
      : nativeTabs !== expectedNativeTabs ? 'count-mismatch'
        : (nativeCounters.skippedTabCount ?? 0) > 0 ? 'native-skipped-tabs'
          : 'matched'
  return {
    stage: 'constructor' as const,
    outcome,
    expectedTabs: snapshot.tabs.length,
    expectedNativeTabs,
    comparisonSource: nativeCounters.requestedTabCount == null ? 'saved-snapshot' : 'native-request',
    expectedGroups: snapshot.groups.length,
    expectedPinnedTabs: snapshot.tabs.filter((tab) => tab.pinned).length,
    expectedFrozenTabs: snapshot.tabs.filter((tab) => tab.frozen).length,
    expectedInternalTabs: snapshot.tabs.filter((tab) => tab.url.startsWith('radius://')).length,
    expectedSplitSlots: snapshot.layout?.slots.length ?? 0,
    profilePersistentTabs: options.profilePersistentTabs === true,
    configuredMaxTabs: boundedCount(options.maxTabs),
    tabInspection, nativeTabs, diagnosticInspection, nativeCounters,
    ...(skippedTabReasons ? { skippedTabReasons } : {}),
  }
}
