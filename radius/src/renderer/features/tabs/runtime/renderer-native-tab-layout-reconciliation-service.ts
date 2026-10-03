import {
  cloneTabSlotsState,
  flattenLeaves,
  type TabSlotsState,
} from '../lib/tab-slots'
import { evaluateNativeTabLayoutEvent } from '../lib/native-tab-layout'
import { recordBenchmarkEvent } from '../lib/benchmark-diagnostics'

export interface RendererNativeTabLayoutReconciliationBinding {
  applyLayout: (layout: TabSlotsState) => void
  enabled: boolean
  getCurrentLayout: () => TabSlotsState
  getWorkspaceLayoutRevision: () => number
  logSelectionDebug?: (event: string, detail?: Record<string, unknown>) => void
  reconcileWindow: () => void
}

interface RendererNativeTabLayoutReconciliationServiceDependencies {
  subscribe?: (
    listener: (layout: unknown, revision?: number) => void,
  ) => (() => void) | null | undefined
}

function defaultSubscribe(
  listener: (layout: unknown, revision?: number) => void,
): (() => void) | null | undefined {
  if (
    typeof window === 'undefined'
    || !window.webContents
    || typeof window.webContents.onCurrentWindowLayoutChanged !== 'function'
  ) {
    return null
  }
  return window.webContents.onCurrentWindowLayoutChanged(listener)
}

function summarizeLayout(layout: TabSlotsState) {
  return {
    activeSlotId: layout.activeSlotId,
    focusedCellId: layout.focusedCellId,
    slots: layout.slots.map((slot) => ({
      id: slot.id,
      tabIds: flattenLeaves(slot.root).map((leaf) => leaf.tabId),
    })),
  }
}

/**
 * Owns the accepted native-layout revision and the Electron layout stream.
 *
 * The service never invents split state. It validates each complete Electron
 * layout snapshot, advances one revision high-water mark, and asks the window
 * runtime to fold only accepted layouts into TabWorkspaceModel.
 */
export class RendererNativeTabLayoutReconciliationService {
  private owner: object | null = null
  private binding: RendererNativeTabLayoutReconciliationBinding | null = null
  private generation = 0
  private acceptedRevision = 0
  private unsubscribe: (() => void) | null = null
  private readonly subscribe: NonNullable<
    RendererNativeTabLayoutReconciliationServiceDependencies['subscribe']
  >

  constructor(
    dependencies: RendererNativeTabLayoutReconciliationServiceDependencies = {},
  ) {
    this.subscribe = dependencies.subscribe ?? defaultSubscribe
  }

  bind(
    owner: object,
    binding: RendererNativeTabLayoutReconciliationBinding,
  ): void {
    if (this.owner === owner) {
      this.binding = binding
      this.syncSubscription(owner, this.generation)
      return
    }

    this.clear()
    this.owner = owner
    this.binding = binding
    this.generation += 1
    this.acceptedRevision = 0
    this.syncSubscription(owner, this.generation)
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.clear()
    this.owner = null
    this.binding = null
    this.generation += 1
    this.acceptedRevision = 0
    return true
  }

  getAcceptedRevision(): number {
    return this.acceptedRevision
  }

  noteAcceptedRevision(...revisions: Array<number | null | undefined>): number {
    for (const revision of revisions) {
      if (typeof revision === 'number' && Number.isFinite(revision)) {
        this.acceptedRevision = Math.max(this.acceptedRevision, revision)
      }
    }
    return this.acceptedRevision
  }

  private syncSubscription(owner: object, generation: number): void {
    const binding = this.currentBinding(owner, generation)
    if (!binding?.enabled) {
      this.unsubscribe?.()
      this.unsubscribe = null
      return
    }
    if (this.unsubscribe) return
    this.unsubscribe = this.subscribe((layout, revision = 0) => {
      this.handleLayout(owner, generation, layout as TabSlotsState, revision)
    }) ?? null
  }

  private handleLayout(
    owner: object,
    generation: number,
    layout: TabSlotsState,
    revision: number,
  ): void {
    const binding = this.currentBinding(owner, generation)
    if (!binding?.enabled) return
    recordBenchmarkEvent('nativeWindowLayout.event', {
      focusedCellId: layout?.focusedCellId ?? null,
      revision,
    })
    const nextLayout = cloneTabSlotsState(layout)
    const decision = evaluateNativeTabLayoutEvent({
      currentLayout: binding.getCurrentLayout(),
      nextLayout,
      eventRevision: revision,
      acceptedRevision: Math.max(
        this.acceptedRevision,
        binding.getWorkspaceLayoutRevision(),
      ),
    })
    binding.logSelectionDebug?.('native.layoutChanged.event', {
      decisionStatus: decision.status,
      gapDetected: decision.gapDetected,
      nextAcceptedRevision: decision.nextAcceptedRevision,
      nextLayout: summarizeLayout(nextLayout),
      revision,
      wouldChangeState: decision.wouldChangeState,
    })
    if (decision.gapDetected) {
      recordBenchmarkEvent('nativeWindowLayout.revisionGap', {
        acceptedRevision: decision.acceptedRevision,
        eventRevision: decision.eventRevision,
      })
      binding.reconcileWindow()
    }
    if (decision.status === 'stale') return
    this.acceptedRevision = decision.nextAcceptedRevision
    if (!decision.wouldChangeState) return
    binding.logSelectionDebug?.('native.layoutChanged.apply', {
      nextLayout: summarizeLayout(nextLayout),
      revision,
    })
    binding.applyLayout(nextLayout)
  }

  private currentBinding(
    owner: object,
    generation: number,
  ): RendererNativeTabLayoutReconciliationBinding | null {
    return this.owner === owner && this.generation === generation ? this.binding : null
  }

  private clear(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
  }
}

export const rendererNativeTabLayoutReconciliationService =
  new RendererNativeTabLayoutReconciliationService()
