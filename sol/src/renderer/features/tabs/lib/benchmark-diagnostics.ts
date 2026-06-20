const MAX_DIAGNOSTIC_EVENTS = 2_000

type SplitDebugWindow = Window & {
  __browserShellSplitDebugLogEnabled?: boolean
  __browserShellSplitDebugLogRunId?: string
}

function nowMs(): number {
  return typeof window !== 'undefined' && window.performance
    ? window.performance.now()
    : Date.now()
}

function diagnosticsEnabled(): boolean {
  return typeof window !== 'undefined' && window.browserShell?.isTestBridgeEnabled === true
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

export function clearBenchmarkDiagnostics(): void {
  const store = diagnosticsStore()
  if (!store) return
  store.events.length = 0
}

export function getBenchmarkDiagnostics(): BrowserShellBenchmarkDiagnosticsSnapshot {
  const store = diagnosticsStore()
  return {
    events: store ? store.events.slice() : [],
  }
}

export function recordBenchmarkEvent(
  name: string,
  detail?: BrowserShellBenchmarkDiagnosticDetail,
): void {
  const store = diagnosticsStore()
  if (!store) return
  recordSplitDebugLog(name, detail)
  store.events.push({
    name,
    atMs: nowMs(),
    ...(detail ? { detail } : {}),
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
    runId: target.__browserShellSplitDebugLogRunId || 'manual-sol-split-dropdown',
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
  store.events.push({
    name,
    atMs: startedAtMs,
    durationMs: nowMs() - startedAtMs,
    ...(detail ? { detail } : {}),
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
  store.events.push({
    name,
    atMs: nowMs(),
    durationMs,
    ...(detail ? { detail } : {}),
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
