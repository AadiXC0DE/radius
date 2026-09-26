import type { BrowserShellPersistedNavigationHistory } from '@shared/tabs/tab-session'
import {
  benchmarkTime,
  recordBenchmarkDuration,
  recordBenchmarkEvent,
} from '../lib/benchmark-diagnostics'
import { pruneTabThumbnails } from '../lib/tab-thumbnails'
import { pruneTabPreviewSources } from '../lib/web-contents-preview'
import { pruneProjectGitDiffTabStats } from '../state/project-git-diff-tab-stats-store'
import {
  rendererTabDisplayMetadataStore,
  type RendererTabDisplayMetadataSnapshot,
} from '../state/renderer-tab-display-metadata-store'
import type { TabWorkspaceModel } from '../workspace/tab-workspace-model'
import type { BrowserTab } from './browser-tab-model'
import {
  type RendererBrowserPresentationPort,
  type RendererBrowserPresentationProjectionResult,
} from './renderer-browser-presentation-store'
import {
  observedStateWithNativeSnapshotSeed,
  tabFromNativeSnapshotState,
  tabFromWebContents,
} from './renderer-browser-tab-projector'
import type {
  TabManager,
  TabManagerSnapshot,
  WebContentsObservedState,
} from './tab-manager'

const BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS = 250

type RendererBrowserPresentationManager = Pick<
  TabManager,
  'getSnapshot' | 'list' | 'observedState' | 'subscribe'
>

type RendererBrowserPresentationWorkspace = Pick<
  TabWorkspaceModel,
  'getLatest' | 'subscribe'
>

type RendererBrowserPresentationDisplayMetadataStore = {
  get: (tabId: number) => RendererTabDisplayMetadataSnapshot[number]
  prune: (liveTabIds: ReadonlySet<number>) => boolean
  subscribe: (listener: () => void) => () => void
}

export interface RendererBrowserPresentationRefreshOptions {
  nativeSnapshot?: BrowserShellElectronWebContentsCurrentWindowSnapshot
  reason?: string
  syncNativeHighlight?: boolean
}

export interface RendererBrowserPresentationRuntimeBinding {
  acceptNativeWindowSnapshot: (
    snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot,
  ) => boolean
  compatibilityEnabled: boolean
  logSelectionDebug?: (event: string, detail?: Record<string, unknown>) => void
  manager: RendererBrowserPresentationManager
  presentation: RendererBrowserPresentationPort
  readAcceptedProjection: () => {
    ids: readonly number[]
    revision: number
  }
  workspaceModel: RendererBrowserPresentationWorkspace
}

interface RendererBrowserPresentationScheduler {
  delay: (callback: () => void, delayMs: number) => () => void
  frame: (callback: () => void) => () => void
}

interface RendererBrowserPresentationRecord {
  navigationHistoryByTabId: Map<number, BrowserShellPersistedNavigationHistory>
}

function defaultFrame(callback: () => void): () => void {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    const frameId = window.requestAnimationFrame(callback)
    return () => window.cancelAnimationFrame(frameId)
  }
  const timeoutId = setTimeout(callback, 0)
  return () => clearTimeout(timeoutId)
}

function defaultDelay(callback: () => void, delayMs: number): () => void {
  const timeoutId = setTimeout(callback, delayMs)
  return () => clearTimeout(timeoutId)
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

function tabSnapshotOrderEqual(
  left: readonly { id: number }[],
  right: readonly { id: number }[],
): boolean {
  return left.length === right.length &&
    left.every((handle, index) => handle === right[index])
}

function orderedNumberListsEqual(
  left: readonly number[],
  right: readonly number[],
): boolean {
  return left.length === right.length &&
    left.every((value, index) => value === right[index])
}

export function shouldSyncBrowserPresentationImmediately(
  previous: TabManagerSnapshot | null,
  next: TabManagerSnapshot,
  activeTabId: number | null,
): boolean {
  if (!previous) return true
  if (!tabSnapshotOrderEqual(previous.tabs, next.tabs)) return true
  if (activeTabId === null) return false

  const activeHandle = next.tabs.find((handle) => handle.id === activeTabId)
  if (!activeHandle) return true

  return previous.observedStates.get(activeHandle) !== next.observedStates.get(activeHandle)
}

/**
 * Window-lifetime orchestration for the legacy renderer BrowserState view.
 *
 * Electron and TabWorkspaceModel remain authoritative. This service only
 * materializes and publishes the compatibility projection, owns its cache
 * cleanup, and observes manager/workspace/display inputs without a React
 * effect. Compact mutation callers may still stage state directly and invoke
 * `refresh` at their existing explicit frame fences.
 */
export class RendererBrowserPresentationService {
  private owner: object | null = null
  private binding: RendererBrowserPresentationRuntimeBinding | null = null
  private generation = 0
  private previousManagerSnapshot: TabManagerSnapshot | null = null
  private cancelFrame: (() => void) | null = null
  private cancelDelayedRefresh: (() => void) | null = null
  private unsubscribeManager: (() => void) | null = null
  private unsubscribeWorkspace: (() => void) | null = null
  private unsubscribeDisplayMetadata: (() => void) | null = null
  private readonly records = new WeakMap<object, RendererBrowserPresentationRecord>()

  constructor(
    private readonly displayMetadata: RendererBrowserPresentationDisplayMetadataStore = (
      rendererTabDisplayMetadataStore
    ),
    private readonly pruneDiffStats: (liveTabIds: ReadonlySet<number>) => void = (
      pruneProjectGitDiffTabStats
    ),
    private readonly pruneThumbnails: (liveTabIds: ReadonlySet<number>) => void = (
      pruneTabThumbnails
    ),
    private readonly prunePreviewSources: (liveTabIds: ReadonlySet<number>) => void = (
      pruneTabPreviewSources
    ),
    private readonly scheduler: RendererBrowserPresentationScheduler = {
      delay: defaultDelay,
      frame: defaultFrame,
    },
  ) {}

  bind(owner: object, binding: RendererBrowserPresentationRuntimeBinding): void {
    const sourcesChanged = this.owner !== owner ||
      this.binding?.manager !== binding.manager ||
      this.binding.workspaceModel !== binding.workspaceModel ||
      this.binding.compatibilityEnabled !== binding.compatibilityEnabled

    this.owner = owner
    this.binding = binding
    if (!this.records.has(owner)) {
      this.records.set(owner, { navigationHistoryByTabId: new Map() })
    }
    if (!sourcesChanged) return

    this.generation += 1
    this.clearSubscriptionsAndSchedules()
    this.previousManagerSnapshot = null
    const generation = this.generation
    if (!binding.compatibilityEnabled) {
      const pruneFromWorkspace = () => {
        if (!this.isCurrent(owner, generation)) return
        this.pruneCaches(
          owner,
          new Set(binding.workspaceModel.getLatest().displayTabIds),
        )
      }
      this.unsubscribeWorkspace = binding.workspaceModel.subscribe(pruneFromWorkspace)
      pruneFromWorkspace()
      return
    }
    this.unsubscribeManager = binding.manager.subscribe(() => {
      if (!this.isCurrent(owner, generation)) return
      this.handleManagerSnapshot(owner, generation)
    })
    this.unsubscribeWorkspace = binding.workspaceModel.subscribe(() => {
      if (!this.isCurrent(owner, generation)) return
      this.scheduleFrameRefresh(owner, generation, 'workspace-model')
    })
    if (binding.compatibilityEnabled) {
      this.unsubscribeDisplayMetadata = this.displayMetadata.subscribe(() => {
        if (!this.isCurrent(owner, generation)) return
        this.scheduleFrameRefresh(owner, generation, 'tab-display-metadata-version')
      })
    }
    this.handleManagerSnapshot(owner, generation)
  }

  refresh(
    owner: object,
    overrides: Partial<Pick<BrowserTab, 'loading' | 'canGoBack' | 'canGoForward'>> = {},
    activeTabIdOverride?: number | null,
    options: RendererBrowserPresentationRefreshOptions = {},
  ): RendererBrowserPresentationProjectionResult | null {
    const binding = this.currentBinding(owner)
    if (!binding || !binding.compatibilityEnabled) return null
    const startedAtMs = nowMs()
    if (options.nativeSnapshot && !binding.acceptNativeWindowSnapshot(options.nativeSnapshot)) {
      return null
    }

    const workspace = binding.workspaceModel.getLatest()
    const displayTabIds = workspace.displayTabIds
    const activeTabId = workspace.activeTabId
    const handles = binding.manager.list()
    if (activeTabIdOverride !== undefined && activeTabIdOverride !== activeTabId) {
      recordBenchmarkEvent('refreshTabPresentation.activeOverrideIgnored', {
        activeTabIdOverride,
        modelActiveTabId: activeTabId,
        reason: options.reason ?? 'unspecified',
      })
    }
    binding.logSelectionDebug?.('refreshTabPresentation.read-model', {
      activeTabIdOverride: activeTabIdOverride ?? null,
      currentActiveId: activeTabId,
      displayIds: displayTabIds,
      reason: options.reason ?? 'unspecified',
    })

    const navigationHistoryByTabId = this.recordFor(owner).navigationHistoryByTabId
    const projection = benchmarkTime(
      'refreshTabPresentation.projectAndPublish',
      () => binding.presentation.reconcile({
        activeTabId,
        displayTabIds,
        handles,
        overrides,
        projectHandle: (handle, projectedActiveTabId, nativeState) => tabFromWebContents(
          handle,
          projectedActiveTabId,
          observedStateWithNativeSnapshotSeed(
            binding.manager.observedState(handle),
            nativeState,
          ),
          nativeState?.pinned ?? false,
          this.displayMetadata.get(handle.id),
          {
            allowNativeFallback: false,
            suppliedNavigationHistory: {
              snapshot: navigationHistoryByTabId.get(handle.id),
            },
          },
        ),
        projectSnapshotState: (nativeState, projectedActiveTabId) => (
          tabFromNativeSnapshotState(
            nativeState,
            projectedActiveTabId,
            nativeState.pinned ?? false,
            this.displayMetadata.get(nativeState.id),
          )
        ),
        statesById: workspace.statesById as ReadonlyMap<number, WebContentsObservedState>,
      }),
      {
        activeTabId,
        handleCount: handles.length,
        tabCount: displayTabIds.length,
      },
    )
    if (!projection) return null

    benchmarkTime(
      'refreshTabPresentation.pruneCaches',
      () => this.pruneCaches(owner, new Set(projection.orderedTabs.map((tab) => tab.tabId))),
      { activeTabId, tabCount: projection.orderedTabs.length },
    )
    recordBenchmarkDuration('refreshTabPresentation.total', startedAtMs, {
      activeTabId,
      handleCount: handles.length,
      nativeSnapshotStateCount: workspace.statesById.size,
      rawTabCount: handles.length,
      reason: options.reason ?? 'unspecified',
      tabCount: projection.orderedTabs.length,
    })
    return projection
  }

  schedule(
    owner: object,
    delayMs: number,
    options: RendererBrowserPresentationRefreshOptions,
  ): boolean {
    const binding = this.currentBinding(owner)
    if (!binding || !binding.compatibilityEnabled) return false
    const generation = this.generation
    const scheduledProjection = binding.readAcceptedProjection()
    const scheduledIds = [...scheduledProjection.ids]
    const scheduledRevision = scheduledProjection.revision
    this.cancelDelayedRefresh?.()
    this.cancelDelayedRefresh = this.scheduler.delay(() => {
      this.cancelDelayedRefresh = null
      const currentBinding = this.currentBinding(owner)
      if (!currentBinding || this.generation !== generation) return
      const currentProjection = currentBinding.readAcceptedProjection()
      const deferredSnapshot = options.nativeSnapshot
      if (
        currentProjection.revision > scheduledRevision ||
        !orderedNumberListsEqual(scheduledIds, currentProjection.ids) ||
        (deferredSnapshot && (
          deferredSnapshot.revision < currentProjection.revision ||
          (
            currentProjection.ids.length > 0 &&
            !orderedNumberListsEqual(deferredSnapshot.ids, currentProjection.ids)
          )
        ))
      ) {
        recordBenchmarkEvent('refreshTabPresentation.deferredNativeSnapshotSuperseded', {
          currentCount: currentProjection.ids.length,
          currentRevision: currentProjection.revision,
          deferredCount: deferredSnapshot?.ids.length ?? null,
          deferredRevision: deferredSnapshot?.revision ?? null,
          reason: options.reason ?? 'unspecified',
          scheduledCount: scheduledIds.length,
          scheduledRevision,
        })
        return
      }
      this.refresh(owner, {}, undefined, options)
    }, delayMs)
    return true
  }

  getNavigationHistory(
    owner: object,
    tabId: number,
  ): BrowserShellPersistedNavigationHistory | undefined {
    if (this.owner !== owner) return undefined
    return this.records.get(owner)?.navigationHistoryByTabId.get(tabId)
  }

  setNavigationHistory(
    owner: object,
    tabId: number,
    snapshot: BrowserShellPersistedNavigationHistory | undefined,
  ): boolean {
    if (this.owner !== owner) return false
    const navigationHistoryByTabId = this.recordFor(owner).navigationHistoryByTabId
    if (snapshot) navigationHistoryByTabId.set(tabId, snapshot)
    else navigationHistoryByTabId.delete(tabId)
    return true
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.generation += 1
    this.clearSubscriptionsAndSchedules()
    this.previousManagerSnapshot = null
    this.owner = null
    this.binding = null
    return true
  }

  private currentBinding(owner: object): RendererBrowserPresentationRuntimeBinding | null {
    return this.owner === owner ? this.binding : null
  }

  private recordFor(owner: object): RendererBrowserPresentationRecord {
    const current = this.records.get(owner)
    if (current) return current
    const created = { navigationHistoryByTabId: new Map() }
    this.records.set(owner, created)
    return created
  }

  private handleManagerSnapshot(owner: object, generation: number): void {
    const binding = this.currentBinding(owner)
    if (!binding || this.generation !== generation) return
    const next = binding.manager.getSnapshot()
    const immediate = shouldSyncBrowserPresentationImmediately(
      this.previousManagerSnapshot,
      next,
      binding.workspaceModel.getLatest().activeTabId,
    )
    const previous = this.previousManagerSnapshot
    this.previousManagerSnapshot = next
    binding.logSelectionDebug?.('managerSnapshot.service', {
      nextIds: next.tabs.map((handle) => handle.id),
      previousIds: previous?.tabs.map((handle) => handle.id) ?? null,
      syncImmediately: immediate,
    })
    if (immediate) {
      this.cancelDelayedRefresh?.()
      this.cancelDelayedRefresh = null
      this.scheduleFrameRefresh(owner, generation, 'manager-snapshot')
      return
    }
    this.schedule(owner, BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS, {
      reason: 'background-manager-snapshot',
      syncNativeHighlight: false,
    })
  }

  private scheduleFrameRefresh(
    owner: object,
    generation: number,
    reason: string,
  ): void {
    this.cancelFrame?.()
    this.cancelFrame = this.scheduler.frame(() => {
      this.cancelFrame = null
      if (!this.isCurrent(owner, generation)) return
      this.refresh(owner, {}, undefined, { reason })
    })
  }

  private pruneCaches(owner: object, liveTabIds: ReadonlySet<number>): void {
    const record = this.recordFor(owner)
    this.displayMetadata.prune(liveTabIds)
    for (const tabId of [...record.navigationHistoryByTabId.keys()]) {
      if (!liveTabIds.has(tabId)) record.navigationHistoryByTabId.delete(tabId)
    }
    this.pruneDiffStats(liveTabIds)
    this.pruneThumbnails(liveTabIds)
    this.prunePreviewSources(liveTabIds)
  }

  private isCurrent(owner: object, generation: number): boolean {
    return this.owner === owner && this.generation === generation
  }

  private clearSubscriptionsAndSchedules(): void {
    this.cancelFrame?.()
    this.cancelDelayedRefresh?.()
    this.unsubscribeManager?.()
    this.unsubscribeWorkspace?.()
    this.unsubscribeDisplayMetadata?.()
    this.cancelFrame = null
    this.cancelDelayedRefresh = null
    this.unsubscribeManager = null
    this.unsubscribeWorkspace = null
    this.unsubscribeDisplayMetadata = null
  }
}

export const rendererBrowserPresentationService = new RendererBrowserPresentationService()
