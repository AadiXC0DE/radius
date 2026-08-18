import {
  recordBenchmarkEvent,
  recordBenchmarkSample,
} from './benchmark-diagnostics'

type SidebarDragFrameBenchmarkWindow = Window & {
  __browserShellSidebarDragFrameBenchmarkEnabled?: boolean
  __browserShellSidebarDragFrameBenchmarkIteration?: number
  __browserShellSidebarDragFrameBenchmarkPinnedCount?: number
}

export type SidebarDragFrameBenchmarkSample = {
  clientX: number
  clientY: number
  pointerId: number
  receivedAtMs: number
  sequence: number
}

type ActiveDecision = SidebarDragFrameBenchmarkSample & {
  decisionStartedAtMs: number
}

type PendingReactFallback = ActiveDecision & {
  requestedAtMs: number
  targetIndex: number
}

let nextSequence = 1
let activeDecision: ActiveDecision | null = null
let pendingReactFallback: PendingReactFallback | null = null

function benchmarkWindow(): SidebarDragFrameBenchmarkWindow | null {
  if (typeof window === 'undefined') return null
  return window as SidebarDragFrameBenchmarkWindow
}

function enabled(): boolean {
  return benchmarkWindow()?.__browserShellSidebarDragFrameBenchmarkEnabled === true
}

function benchmarkDetail(sample: SidebarDragFrameBenchmarkSample | ActiveDecision) {
  const target = benchmarkWindow()
  return {
    clientX: sample.clientX,
    clientY: sample.clientY,
    iteration: target?.__browserShellSidebarDragFrameBenchmarkIteration ?? null,
    pinnedCount: target?.__browserShellSidebarDragFrameBenchmarkPinnedCount ?? null,
    pointerId: sample.pointerId,
    pointerReceivedAtMs: sample.receivedAtMs,
    sequence: sample.sequence,
  }
}

function schedulePresentedFrameSample(
  name: string,
  sample: ActiveDecision,
  detail: Record<string, unknown>,
) {
  if (!enabled()) return
  window.requestAnimationFrame((presentedAtMs) => {
    recordBenchmarkSample(name, presentedAtMs - sample.receivedAtMs, {
      ...benchmarkDetail(sample),
      ...detail,
      presentedAtMs,
    })
  })
}

export function beginSidebarDragFrameBenchmarkPointerSample(input: {
  clientX: number
  clientY: number
  pointerId: number
}): SidebarDragFrameBenchmarkSample | null {
  if (!enabled()) return null
  return {
    ...input,
    receivedAtMs: performance.now(),
    sequence: nextSequence++,
  }
}

export function beginSidebarDragFrameBenchmarkDecision(
  sample: SidebarDragFrameBenchmarkSample | null,
): void {
  if (!sample || !enabled()) {
    activeDecision = null
    return
  }
  const decisionStartedAtMs = performance.now()
  activeDecision = { ...sample, decisionStartedAtMs }
  recordBenchmarkSample(
    'sidebarDrag.pointerToDecision',
    decisionStartedAtMs - sample.receivedAtMs,
    benchmarkDetail(sample),
  )
}

export function endSidebarDragFrameBenchmarkDecision(): void {
  const sample = activeDecision
  if (!sample || !enabled()) return
  recordBenchmarkSample(
    'sidebarDrag.decision',
    performance.now() - sample.decisionStartedAtMs,
    benchmarkDetail(sample),
  )
}

export function markSidebarDragFrameBenchmarkPinnedSurfaceEntered(): void {
  const sample = activeDecision
  if (!sample || !enabled()) return
  recordBenchmarkEvent('sidebarDrag.pinnedSurfaceEntered', benchmarkDetail(sample))
}

export function markSidebarDragFrameBenchmarkPinnedSurfaceExited(): void {
  const sample = activeDecision
  if (!sample || !enabled()) return
  recordBenchmarkEvent('sidebarDrag.pinnedSurfaceExited', benchmarkDetail(sample))
}

export function markSidebarDragFrameBenchmarkRuntimeMiss(input: {
  sourcePinned: boolean
  targetIndex: number
}): void {
  const sample = activeDecision
  if (!sample || !enabled()) return
  recordBenchmarkEvent('sidebarDrag.pinnedRuntimeMiss', {
    ...benchmarkDetail(sample),
    ...input,
  })
}

export function markSidebarDragFrameBenchmarkVisualWrite(input: {
  path: 'pinned-runtime'
  targetIndex: number
}): void {
  const sample = activeDecision
  if (!sample || !enabled()) return
  const writtenAtMs = performance.now()
  const detail = {
    ...benchmarkDetail(sample),
    ...input,
    writtenAtMs,
  }
  recordBenchmarkSample(
    'sidebarDrag.pointerToVisualWrite',
    writtenAtMs - sample.receivedAtMs,
    detail,
  )
  recordBenchmarkEvent('sidebarDrag.visualWrite', detail)
  schedulePresentedFrameSample('sidebarDrag.pointerToPresentedFrame', sample, input)
}

export function markSidebarDragFrameBenchmarkReactFallbackRequest(targetIndex: number): void {
  const sample = activeDecision
  if (!sample || !enabled()) return
  const requestedAtMs = performance.now()
  pendingReactFallback = {
    ...sample,
    requestedAtMs,
    targetIndex,
  }
  recordBenchmarkEvent('sidebarDrag.reactFallbackRequest', {
    ...benchmarkDetail(sample),
    requestedAtMs,
    targetIndex,
  })
}

export function markSidebarDragFrameBenchmarkReactCommit(targetIndex: number | null): void {
  const pending = pendingReactFallback
  if (!pending || !enabled() || targetIndex !== pending.targetIndex) return
  pendingReactFallback = null
  const committedAtMs = performance.now()
  const detail = {
    ...benchmarkDetail(pending),
    committedAtMs,
    path: 'react-fallback',
    requestedAtMs: pending.requestedAtMs,
    targetIndex,
  }
  recordBenchmarkSample(
    'sidebarDrag.reactRequestToCommit',
    committedAtMs - pending.requestedAtMs,
    detail,
  )
  recordBenchmarkSample(
    'sidebarDrag.pointerToReactCommit',
    committedAtMs - pending.receivedAtMs,
    detail,
  )
  recordBenchmarkEvent('sidebarDrag.reactCommit', detail)
  schedulePresentedFrameSample(
    'sidebarDrag.pointerToPresentedFrame',
    pending,
    { path: 'react-fallback', targetIndex },
  )
}

export function resetSidebarDragFrameBenchmarkState(): void {
  activeDecision = null
  pendingReactFallback = null
}
