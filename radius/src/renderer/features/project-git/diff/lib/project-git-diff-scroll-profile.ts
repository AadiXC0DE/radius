/**
 * Opt-in renderer instrumentation for diagnosing diff-list scroll jank.
 *
 * Enable with VITE_INSPECTOR_PROJECT_GIT_SCROLL_PROFILE=1. The collector is
 * intentionally silent (no console or IPC writes) and exposes a bounded,
 * serializable snapshot at window.__radiusProjectGitScrollProfile so a CDP
 * harness can correlate native React Profiler commits with virtual-list work.
 */

const PROFILE_ENABLED = import.meta.env?.VITE_INSPECTOR_PROJECT_GIT_SCROLL_PROFILE === '1'
const MAX_SAMPLES_PER_KIND = 10_000
const SCROLL_COMMIT_WINDOW_MS = 120

type ScrollSample = {
  at: number
  scrollTop: number
  rowCount: number
}

type LayoutSample = {
  at: number
  duration: number
  rowCount: number
  startIndex: number
  endIndex: number
  scrollTop: number
}

type AnchorSample = {
  at: number
  duration: number
  rowCount: number
  adjustedScrollTop: boolean
}

type CommitSample = {
  at: number
  id: string
  phase: string
  actualDuration: number
  baseDuration: number
  startTime: number
  commitTime: number
  scrollRelated: boolean
  msSinceScroll: number | null
}

type VisibleRangeSample = {
  at: number
  startIndex: number
  endIndex: number
  rowCount: number
}

type MeasurementSample = {
  at: number
  changedRows: number
  rows: Array<{
    key: string
    expectedHeight: number
    measuredHeight: number
    delta: number
  }>
}

type DiffScrollProfileState = {
  startedAt: number
  scrolls: ScrollSample[]
  layouts: LayoutSample[]
  anchors: AnchorSample[]
  commits: CommitSample[]
  visibleRanges: VisibleRangeSample[]
  measurements: MeasurementSample[]
  lastScrollAt: number | null
}

type DiffScrollProfileSnapshot = Omit<DiffScrollProfileState, 'lastScrollAt'> & {
  capturedAt: number
}

type DiffScrollProfileController = {
  enabled: true
  reset: () => void
  snapshot: () => DiffScrollProfileSnapshot
}

type ProfileWindow = Window & {
  __radiusProjectGitScrollProfile?: DiffScrollProfileController
}

function now(): number {
  return typeof performance === 'undefined' ? 0 : performance.now()
}

function makeState(): DiffScrollProfileState {
  return {
    startedAt: now(),
    scrolls: [],
    layouts: [],
    anchors: [],
    commits: [],
    visibleRanges: [],
    measurements: [],
    lastScrollAt: null,
  }
}

let state = makeState()

function appendBounded<T>(samples: T[], sample: T): void {
  if (samples.length >= MAX_SAMPLES_PER_KIND) samples.shift()
  samples.push(sample)
}

function snapshot(): DiffScrollProfileSnapshot {
  return {
    startedAt: state.startedAt,
    capturedAt: now(),
    scrolls: state.scrolls.slice(),
    layouts: state.layouts.slice(),
    anchors: state.anchors.slice(),
    commits: state.commits.slice(),
    visibleRanges: state.visibleRanges.slice(),
    measurements: state.measurements.slice(),
  }
}

if (PROFILE_ENABLED && typeof window !== 'undefined') {
  const profileWindow = window as ProfileWindow
  profileWindow.__radiusProjectGitScrollProfile = {
    enabled: true,
    reset: () => {
      state = makeState()
    },
    snapshot,
  }
}

export const PROJECT_GIT_DIFF_SCROLL_PROFILE_ENABLED = PROFILE_ENABLED

export function beginDiffVirtualListWork(): number {
  return PROFILE_ENABLED ? now() : 0
}

export function recordDiffScrollEvent(scrollTop: number, rowCount: number): void {
  if (!PROFILE_ENABLED) return
  const at = now()
  state.lastScrollAt = at
  appendBounded(state.scrolls, { at, scrollTop, rowCount })
}

export function recordDiffVirtualListLayout(details: {
  startedAt: number
  rowCount: number
  startIndex: number
  endIndex: number
  scrollTop: number
}): void {
  if (!PROFILE_ENABLED) return
  const at = now()
  appendBounded(state.layouts, {
    at,
    duration: at - details.startedAt,
    rowCount: details.rowCount,
    startIndex: details.startIndex,
    endIndex: details.endIndex,
    scrollTop: details.scrollTop,
  })
}

/**
 * Production-build-safe commit timing. React's built-in Profiler callback is
 * disabled by the standard production React bundle used by internal pages,
 * so this layout effect records the committed render wall time as a fallback.
 */
export function recordDiffVirtualListCommit(startedAt: number): void {
  if (!PROFILE_ENABLED) return
  const commitTime = now()
  const msSinceScroll = state.lastScrollAt === null ? null : commitTime - state.lastScrollAt
  appendBounded(state.commits, {
    at: commitTime,
    id: 'project-git-virtual-list',
    phase: 'layout-effect',
    actualDuration: commitTime - startedAt,
    baseDuration: 0,
    startTime: startedAt,
    commitTime,
    scrollRelated: msSinceScroll !== null && msSinceScroll >= 0 && msSinceScroll <= SCROLL_COMMIT_WINDOW_MS,
    msSinceScroll,
  })
}

export function recordDiffVirtualListAnchor(details: {
  startedAt: number
  rowCount: number
  adjustedScrollTop: boolean
}): void {
  if (!PROFILE_ENABLED) return
  const at = now()
  appendBounded(state.anchors, {
    at,
    duration: at - details.startedAt,
    rowCount: details.rowCount,
    adjustedScrollTop: details.adjustedScrollTop,
  })
}

export function recordDiffVisibleRange(
  startIndex: number,
  endIndex: number,
  rowCount: number,
): void {
  if (!PROFILE_ENABLED) return
  appendBounded(state.visibleRanges, { at: now(), startIndex, endIndex, rowCount })
}

export function recordDiffMeasurements(
  rows: Array<{ key: string; expectedHeight: number; measuredHeight: number }>,
): void {
  const changedRows = rows.length
  if (!PROFILE_ENABLED || changedRows <= 0) return
  appendBounded(state.measurements, {
    at: now(),
    changedRows,
    rows: rows.map(({ key, expectedHeight, measuredHeight }) => ({
      key,
      expectedHeight,
      measuredHeight,
      delta: Math.round((measuredHeight - expectedHeight) * 10) / 10,
    })),
  })
}

export function recordDiffReactCommit(
  id: string,
  phase: string,
  actualDuration: number,
  baseDuration: number,
  startTime: number,
  commitTime: number,
): void {
  if (!PROFILE_ENABLED) return
  const msSinceScroll = state.lastScrollAt === null ? null : commitTime - state.lastScrollAt
  appendBounded(state.commits, {
    at: now(),
    id,
    phase,
    actualDuration,
    baseDuration,
    startTime,
    commitTime,
    scrollRelated: msSinceScroll !== null && msSinceScroll >= 0 && msSinceScroll <= SCROLL_COMMIT_WINDOW_MS,
    msSinceScroll,
  })
}
