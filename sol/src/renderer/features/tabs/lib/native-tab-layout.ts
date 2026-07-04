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
}

export type NativeWebContentsNamespace = Pick<
  ElectronWebContentsNamespace,
  'getTabLayoutSnapshot' | 'setTabLayoutSnapshot'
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

export function evaluateNativeTabLayoutEvent(options: {
  currentLayout: TabSlotsState
  nextLayout: TabSlotsState
  eventRevision: unknown
  acceptedRevision: number
}): NativeTabLayoutDecision {
  const eventRevision = normalizeNativeTabLayoutRevision(options.eventRevision)
  const acceptedRevision = normalizeNativeTabLayoutRevision(options.acceptedRevision)
  const wouldChangeState = !tabSlotsStateEqual(options.currentLayout, options.nextLayout)
  if (eventRevision > 0 && eventRevision < acceptedRevision) {
    return {
      status: 'stale',
      eventRevision,
      acceptedRevision,
      nextAcceptedRevision: acceptedRevision,
      wouldChangeState,
    }
  }
  return {
    status: 'accepted',
    eventRevision,
    acceptedRevision,
    nextAcceptedRevision: Math.max(acceptedRevision, eventRevision),
    wouldChangeState,
  }
}
