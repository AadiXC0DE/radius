export type SidebarDragPerformanceCounterName =
  | 'commitWrites'
  | 'cssSuppressionFrames'
  | 'domRectReads'
  | 'nativeSnapshotGenerations'
  | 'pointerEvents'
  | 'reactPreviewUpdates'
  | 'runtimeProjectionFrames'
  | 'runtimeTransformClears'
  | 'runtimeTransformWrites'
  | 'structuralFallbacks'
  | 'targetTableHits'
  | 'targetTableMisses'
  | 'visualFrames'
  | 'waapiAnimationsStarted'

export type SidebarDragPerformanceSession = {
  counters: Record<SidebarDragPerformanceCounterName, number>
  kind: 'group' | 'tab' | 'unknown'
  startedAt: number
}

const COUNTER_NAMES: readonly SidebarDragPerformanceCounterName[] = [
  'commitWrites',
  'cssSuppressionFrames',
  'domRectReads',
  'nativeSnapshotGenerations',
  'pointerEvents',
  'reactPreviewUpdates',
  'runtimeProjectionFrames',
  'runtimeTransformClears',
  'runtimeTransformWrites',
  'structuralFallbacks',
  'targetTableHits',
  'targetTableMisses',
  'visualFrames',
  'waapiAnimationsStarted',
]

type SidebarDragPerformanceGlobal = typeof globalThis & {
  __browserShellSidebarDragPerformanceSession?: SidebarDragPerformanceSession | null
}

function emptySidebarDragPerformanceCounters(): Record<SidebarDragPerformanceCounterName, number> {
  return Object.fromEntries(COUNTER_NAMES.map((name) => [name, 0])) as Record<
    SidebarDragPerformanceCounterName,
    number
  >
}

export function isSidebarDragPerformanceTracingEnabled(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem('browser-shell:sidebar-drag-performance') === '1'
  } catch {
    return false
  }
}

export function beginSidebarDragPerformanceSession(kind: SidebarDragPerformanceSession['kind']) {
  if (!isSidebarDragPerformanceTracingEnabled()) return
  ;(globalThis as SidebarDragPerformanceGlobal).__browserShellSidebarDragPerformanceSession = {
    counters: emptySidebarDragPerformanceCounters(),
    kind,
    startedAt: performance.now(),
  }
}

export function recordSidebarDragPerformanceCounter(
  name: SidebarDragPerformanceCounterName,
  delta = 1,
) {
  const session = (globalThis as SidebarDragPerformanceGlobal).__browserShellSidebarDragPerformanceSession
  if (!session) return
  session.counters[name] += delta
}

export function endSidebarDragPerformanceSession(reason: string) {
  const global = globalThis as SidebarDragPerformanceGlobal
  const session = global.__browserShellSidebarDragPerformanceSession
  if (!session) return
  global.__browserShellSidebarDragPerformanceSession = null
  const durationMs = Math.round((performance.now() - session.startedAt) * 100) / 100
  console.debug('[browser-shell] sidebar drag performance', {
    counters: session.counters,
    durationMs,
    kind: session.kind,
    reason,
  })
}

export function readSidebarDragPerformanceSession(): SidebarDragPerformanceSession | null {
  return (globalThis as SidebarDragPerformanceGlobal).__browserShellSidebarDragPerformanceSession ?? null
}
