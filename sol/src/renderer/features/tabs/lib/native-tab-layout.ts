import {
  cloneTabSlotsState,
  tabSlotsStateEqual,
  type TabSlotsState,
} from './tab-slots'

export type NativeTabLayoutSnapshot = {
  layout: TabSlotsState
  revision: number
}

export type NativeTabLayoutDecision = {
  status: 'accepted' | 'stale'
  eventRevision: number
  acceptedRevision: number
  nextAcceptedRevision: number
  wouldChangeState: boolean
  /**
   * True when the event's revision skips at least one revision past the
   * accepted high-water (`eventRevision > acceptedRevision + 1`), meaning
   * one or more layout events were missed (dropped IPC, coalescing bug).
   * The event itself still carries a full layout so it is applied, but
   * callers should treat the gap as a resync signal for derived state.
   */
  gapDetected: boolean
}

export type NativeWebContentsNamespace = Pick<
  ElectronWebContentsNamespace,
  'getTabLayoutSnapshot' | 'setTabLayoutSnapshot' | 'setTabLayoutSnapshotAsync'
>

function toElectronTabLayoutState(layout: TabSlotsState): BrowserShellElectronWebContentsTabLayoutState {
  return layout as BrowserShellElectronWebContentsTabLayoutState
}

export function normalizeNativeTabLayoutRevision(value: unknown): number {
  const revision = typeof value === 'number'
    ? value
    : typeof value === 'string'
      ? Number(value)
      : 0
  return Number.isFinite(revision) && revision > 0 ? Math.trunc(revision) : 0
}

export function cloneNativeTabLayoutSnapshot(
  snapshot: BrowserShellElectronWebContentsTabLayoutSnapshot | null | undefined,
): NativeTabLayoutSnapshot {
  return {
    layout: cloneTabSlotsState(snapshot?.layout as TabSlotsState | null | undefined),
    revision: normalizeNativeTabLayoutRevision(snapshot?.revision),
  }
}

export function getNativeTabLayoutSnapshot(
  namespace: NativeWebContentsNamespace,
  anchor?: BrowserShellElectronWebContentsRef | null,
): NativeTabLayoutSnapshot {
  return cloneNativeTabLayoutSnapshot(namespace.getTabLayoutSnapshot(anchor ?? undefined))
}

export function getNativeTabLayout(
  namespace: NativeWebContentsNamespace,
  anchor?: BrowserShellElectronWebContentsRef | null,
): TabSlotsState {
  return getNativeTabLayoutSnapshot(namespace, anchor).layout
}

export function setNativeTabLayoutSnapshot(
  namespace: NativeWebContentsNamespace,
  layout: TabSlotsState,
  anchor?: BrowserShellElectronWebContentsRef | null,
): NativeTabLayoutSnapshot {
  return cloneNativeTabLayoutSnapshot(namespace.setTabLayoutSnapshot(
    toElectronTabLayoutState(layout),
    anchor ?? undefined,
  ))
}

/**
 * Fire the native layout write without blocking the caller. Returns null when
 * the fork binary does not expose the async write (callers fall back to the
 * sync call). The resolved snapshot carries the authoritative revision used
 * to anchor the renderer's accepted-layout fence.
 */
export function setNativeTabLayoutSnapshotAsync(
  namespace: NativeWebContentsNamespace,
  layout: TabSlotsState,
  anchor?: BrowserShellElectronWebContentsRef | null,
): Promise<NativeTabLayoutSnapshot> | null {
  if (typeof namespace.setTabLayoutSnapshotAsync !== 'function') return null
  return namespace
    .setTabLayoutSnapshotAsync(toElectronTabLayoutState(layout), anchor ?? undefined)
    .then((snapshot) => cloneNativeTabLayoutSnapshot(snapshot))
}

export function evaluateNativeTabLayoutEvent(options: {
  currentLayout: TabSlotsState
  nextLayout: TabSlotsState
  eventRevision: unknown
  acceptedRevision: number
}): NativeTabLayoutDecision {
  const eventRevision = normalizeNativeTabLayoutRevision(options.eventRevision)
  const acceptedRevision = normalizeNativeTabLayoutRevision(options.acceptedRevision)
  const wouldChangeState = !tabSlotsStateEqual(options.currentLayout, options.nextLayout)
  const gapDetected =
    eventRevision > 0 &&
    acceptedRevision > 0 &&
    eventRevision > acceptedRevision + 1
  if (eventRevision > 0 && eventRevision < acceptedRevision) {
    return {
      status: 'stale',
      eventRevision,
      acceptedRevision,
      nextAcceptedRevision: acceptedRevision,
      wouldChangeState,
      gapDetected,
    }
  }
  return {
    status: 'accepted',
    eventRevision,
    acceptedRevision,
    nextAcceptedRevision: Math.max(acceptedRevision, eventRevision),
    wouldChangeState,
    gapDetected,
  }
}
