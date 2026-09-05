const MAX_DIAGNOSTIC_EVENTS = 10_000
const TAB_PERFORMANCE_DEBUG_LOG_RUN_ID = 'radius-tab-performance'
const TAB_PERFORMANCE_DEBUG_LOG_HYPOTHESIS_ID = 'TABPERF'
const TAB_PERFORMANCE_DEBUG_LOG_FLUSH_DELAY_MS = 25

type SplitDebugWindow = Window & {
  __browserShellSplitDebugLogEnabled?: boolean
  __browserShellSplitDebugLogRunId?: string
}

type BenchmarkDebugWindow = Window & {
  __browserShellBenchmarkDebugLogEnabled?: boolean
  __browserShellBenchmarkDebugLogRunId?: string
}

let nextInteractionTraceSeq = 1
const interactionTraceStarts = new Map<string, {
  label: string
  startedAtMs: number
}>()
let pendingTabPerformanceDebugLogEvents: Array<{
  atMs: number
  detail?: BrowserShellBenchmarkDiagnosticDetail
  durationMs?: number
  name: string
}> = []
let pendingTabPerformanceDebugLogTimer: number | null = null

const IS_DEV_BUILD = (() => {
  try {
    // `import.meta.env` only exists under Vite; treat its absence as diagnostics-off.
    return import.meta.env.DEV === true
  } catch {
    return false
  }
})()

if (
  typeof window !== 'undefined' &&
  IS_DEV_BUILD &&
  window.__browserShellBenchmarkProfilerEnabled === undefined
) {
  window.__browserShellBenchmarkProfilerEnabled = true
}

function nowMs(): number {
  return typeof window !== 'undefined' && window.performance
    ? window.performance.now()
    : Date.now()
}

export function diagnosticsEnabled(): boolean {
  return typeof window !== 'undefined' && (
    IS_DEV_BUILD ||
    window.browserShell?.isTestBridgeEnabled === true ||
    window.__browserShellBenchmarkDiagnosticsEnabled === true
  )
}

function tabPerformanceDebugLogEnabled(): boolean {
  if (typeof window === 'undefined') return false
  const target = window as BenchmarkDebugWindow
  if (target.__browserShellBenchmarkDebugLogEnabled === false) return false
  return (
    target.__browserShellBenchmarkDebugLogEnabled === true ||
    IS_DEV_BUILD ||
    window.browserShell?.isTestBridgeEnabled === true
  )
}

function shouldRecordTabPerformanceDebugLog(name: string): boolean {
  return (
    name.startsWith('tabs.interaction.') ||
    name.startsWith('shortcut.tabs.') ||
    name.startsWith('createActiveTab.') ||
    name.startsWith('closeActiveTab.') ||
    name.startsWith('tabManager.createActiveTab.') ||
    name.startsWith('tabManager.closeActiveTab.') ||
    name.startsWith('tabManager.webContents.lifecycle.') ||
    name.startsWith('switchTab.') ||
    name.startsWith('switchAdjacentTabSlot.') ||
    name.startsWith('activeWebContents.observeState.') ||
    name.startsWith('syncTabs.syncNativeHighlightedTab.') ||
    name.startsWith('nativeHighlight.') ||
    name.startsWith('nativeWindowSnapshot.') ||
    name.startsWith('nativeWindowLayout.') ||
    name.startsWith('reconcileNativeWindowHandles.') ||
    name.startsWith('addressBar.') ||
    name.startsWith('contentViewport.') ||
    name.startsWith('contentViewportPane.') ||
    name.startsWith('permissionPrompt.') ||
    name.startsWith('activeContentViewRegistry.') ||
    name.startsWith('newtabCommand.') ||
    name.startsWith('instantTabPreview.') ||
    name.startsWith('activeGuestFocus.') ||
    name.startsWith('browserFrame.render.cause.') ||
    name.startsWith('browserCellTopBar.render.cause.') ||
    name.startsWith('browserSplitCell.render.cause.') ||
    name.startsWith('tabsBar.render.beforeReturn') ||
    name.startsWith('tabsBar.render.cause.') ||
    name.startsWith('reactProfiler.')
  )
}

function recordTabPerformanceDebugLog(
  name: string,
  atMs: number,
  detail?: BrowserShellBenchmarkDiagnosticDetail,
  durationMs?: number,
): void {
  if (!tabPerformanceDebugLogEnabled()) return
  if (!shouldRecordTabPerformanceDebugLog(name)) return
  pendingTabPerformanceDebugLogEvents.push({
    atMs: Math.round(atMs),
    ...(typeof durationMs === 'number' ? { durationMs } : {}),
    ...(detail ? { detail } : {}),
    name,
  })
  if (pendingTabPerformanceDebugLogTimer !== null) return
  pendingTabPerformanceDebugLogTimer = window.setTimeout(() => {
    pendingTabPerformanceDebugLogTimer = null
    const events = pendingTabPerformanceDebugLogEvents
    pendingTabPerformanceDebugLogEvents = []
    if (events.length === 0) return
    const target = window as BenchmarkDebugWindow
    void window.browserShell?.debugLog?.({
      runId: target.__browserShellBenchmarkDebugLogRunId || TAB_PERFORMANCE_DEBUG_LOG_RUN_ID,
      hypothesisId: TAB_PERFORMANCE_DEBUG_LOG_HYPOTHESIS_ID,
      location: 'tab-performance',
      message: 'tab-performance.events',
      data: { events },
    }).catch(() => {})
  }, TAB_PERFORMANCE_DEBUG_LOG_FLUSH_DELAY_MS)
}

function diagnosticsStore(): BrowserShellBenchmarkDiagnosticsStore | null {
  if (!diagnosticsEnabled()) return null
  if (!window.__browserShellBenchmarkDiagnostics) {
    window.__browserShellBenchmarkDiagnostics = {
      events: [],
    }
  }
  return window.__browserShellBenchmarkDiagnostics
}

function enrichedDetail(
  store: BrowserShellBenchmarkDiagnosticsStore | null,
  detail?: BrowserShellBenchmarkDiagnosticDetail,
): BrowserShellBenchmarkDiagnosticDetail | undefined {
  if (!store?.activeInteraction) return detail
  if (detail && typeof detail.traceId === 'string') return detail
  return {
    ...(detail ?? {}),
    traceId: store.activeInteraction.traceId,
    interactionLabel: store.activeInteraction.label,
    interactionAgeMs: nowMs() - store.activeInteraction.startedAtMs,
  }
}

export function clearBenchmarkDiagnostics(): void {
  const store = diagnosticsStore()
  if (!store) return
  store.events.length = 0
  delete store.activeInteraction
  interactionTraceStarts.clear()
}

export function getBenchmarkDiagnostics(): BrowserShellBenchmarkDiagnosticsSnapshot {
  const store = diagnosticsStore()
  return {
    events: store ? store.events.slice() : [],
  }
}

export function beginBenchmarkInteractionTrace(
  label: string,
  detail?: BrowserShellBenchmarkDiagnosticDetail,
): string {
  const startedAtMs = nowMs()
  const traceId = `${label}:${nextInteractionTraceSeq++}:${Math.round(startedAtMs)}`
  interactionTraceStarts.set(traceId, { label, startedAtMs })
  const store = diagnosticsStore()
  if (store) {
    store.activeInteraction = { label, startedAtMs, traceId }
  }
  recordBenchmarkEvent('tabs.interaction.begin', {
    ...(detail ?? {}),
    interactionLabel: label,
    traceId,
  })
  return traceId
}

export function endBenchmarkInteractionTrace(
  traceId: string,
  detail?: BrowserShellBenchmarkDiagnosticDetail,
): void {
  const trace = interactionTraceStarts.get(traceId)
  if (trace) {
    recordBenchmarkDuration('tabs.interaction.total', trace.startedAtMs, {
      ...(detail ?? {}),
      interactionLabel: trace.label,
      traceId,
    })
    interactionTraceStarts.delete(traceId)
  } else {
    recordBenchmarkEvent('tabs.interaction.end', {
      ...(detail ?? {}),
      traceId,
    })
  }
  const store = diagnosticsStore()
  if (store?.activeInteraction?.traceId === traceId) {
    delete store.activeInteraction
  }
}

export function recordBenchmarkEvent(
  name: string,
  detail?: BrowserShellBenchmarkDiagnosticDetail,
): void {
  const store = diagnosticsStore()
  if (!store) return
  const eventDetail = enrichedDetail(store, detail)
  recordSplitDebugLog(name, eventDetail)
  const atMs = nowMs()
  recordTabPerformanceDebugLog(name, atMs, eventDetail)
  store.events.push({
    name,
    atMs,
    ...(eventDetail ? { detail: eventDetail } : {}),
  })
  if (store.events.length > MAX_DIAGNOSTIC_EVENTS) {
    store.events.splice(0, store.events.length - MAX_DIAGNOSTIC_EVENTS)
  }
}

function recordSplitDebugLog(
  name: string,
  detail?: BrowserShellBenchmarkDiagnosticDetail,
): void {
  if (!name.includes('[CV]')) return
  const target = window as SplitDebugWindow
  if (
    target.__browserShellSplitDebugLogEnabled !== true &&
    window.browserShell?.isTestBridgeEnabled !== true
  ) {
    return
  }
  void window.browserShell?.debugLog?.({
    runId: target.__browserShellSplitDebugLogRunId || 'manual-radius-split-dropdown',
    hypothesisId: name.match(/\[(H\d+)\]/)?.[1] ?? 'H8',
    location: 'benchmark-diagnostics',
    message: name,
    data: {
      nowMs: Math.round(nowMs()),
      ...(detail ?? {}),
    },
  }).catch(() => {})
}

export function recordBenchmarkDuration(
  name: string,
  startedAtMs: number,
  detail?: BrowserShellBenchmarkDiagnosticDetail,
): void {
  const store = diagnosticsStore()
  if (!store) return
  const eventDetail = enrichedDetail(store, detail)
  const durationMs = nowMs() - startedAtMs
  recordTabPerformanceDebugLog(name, startedAtMs, eventDetail, durationMs)
  store.events.push({
    name,
    atMs: startedAtMs,
    durationMs,
    ...(eventDetail ? { detail: eventDetail } : {}),
  })
  if (store.events.length > MAX_DIAGNOSTIC_EVENTS) {
    store.events.splice(0, store.events.length - MAX_DIAGNOSTIC_EVENTS)
  }
}

export function recordBenchmarkSample(
  name: string,
  durationMs: number,
  detail?: BrowserShellBenchmarkDiagnosticDetail,
): void {
  const store = diagnosticsStore()
  if (!store) return
  const eventDetail = enrichedDetail(store, detail)
  const atMs = nowMs()
  recordTabPerformanceDebugLog(name, atMs, eventDetail, durationMs)
  store.events.push({
    name,
    atMs,
    durationMs,
    ...(eventDetail ? { detail: eventDetail } : {}),
  })
  if (store.events.length > MAX_DIAGNOSTIC_EVENTS) {
    store.events.splice(0, store.events.length - MAX_DIAGNOSTIC_EVENTS)
  }
}

export function benchmarkTime<T>(
  name: string,
  operation: () => T,
  detail?: BrowserShellBenchmarkDiagnosticDetail,
): T {
  if (!diagnosticsEnabled()) return operation()
  const startedAtMs = nowMs()
  try {
    return operation()
  } finally {
    recordBenchmarkDuration(name, startedAtMs, detail)
  }
}
