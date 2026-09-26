import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import {
  pruneTabGroups,
  type TabGroup,
} from '../groups/tab-groups'
import { getBrowserTabChromeTitle } from '../lib/browser-tab-title'
import {
  cloneTabSlotsState,
  findLeaf,
  findLeafByTabId,
  findSlotContainingTab,
  orderTabSlotsByTabIds,
  removeTabFromSlots,
  tabToActivateAfterClosingTabSlot,
  visibleTabIds,
  type TabSlotsState,
} from '../lib/tab-slots'
import type { TabManager, WebContentsHandle } from './tab-manager'
import type { TabWorkspaceModel, WorkspaceSnapshot } from '../workspace/tab-workspace-model'
import type {
  BeginTearOutPreviewRequest,
  BeginTearOutPreviewResponse,
  CancelTearOutPreviewRequest,
  CommitTearOutPreviewRequest,
  PrimeTearOutPreviewRequest,
  ReturnTearOutToDockedReplicaRequest,
  ScreenPoint,
  ScreenRect,
  TabsOrientation,
  TearOutGroupSnapshot,
  TearOutTabLayoutState,
  TearOutTabSnapshot,
  UpdateTearOutPreviewRequest,
} from '@shared/tabs/tab-tearout'

const TEAR_OUT_IN_FLIGHT_CLEAR_MS = 15_000

type RendererTabTearOutManager = Pick<
  TabManager,
  'adopt' | 'list' | 'move' | 'removeWithoutDestroy'
>

type RendererTabTearOutHost = {
  beginTabTearOutLift: (
    request: { previewSessionId: string },
  ) => Promise<void>
  beginTabTearOutPreview: (
    request: BeginTearOutPreviewRequest,
  ) => Promise<BeginTearOutPreviewResponse>
  cancelTabTearOutPreview: (request: CancelTearOutPreviewRequest) => Promise<void>
  commitTabTearOut: (request: CommitTearOutPreviewRequest) => Promise<void>
  discardTabTearOutPrime: () => Promise<void>
  primeTabTearOutPreview: (request: PrimeTearOutPreviewRequest) => Promise<void>
  returnTabTearOutToDockedReplica: (
    request: ReturnTearOutToDockedReplicaRequest,
  ) => Promise<void>
  updateTabTearOutPreview: (request: UpdateTearOutPreviewRequest) => Promise<void>
}

export type RendererTabTearOutProjection = {
  activeTabId: number | null
  reason: 'tearout-source-detach' | 'tearout-source-rollback'
  snapshot: WorkspaceSnapshot
}

export interface RendererTabTearOutRuntimeBinding {
  source: Pick<NativeBrowserShellTabsSource, 'getSnapshot'>
  tabManager: RendererTabTearOutManager
  workspaceModel: Pick<TabWorkspaceModel, 'foldWorkspaceChange' | 'getLatest'>
  browserShell: RendererTabTearOutHost
  getAccentColor: () => string | undefined
  presentSourceProjection: (projection: RendererTabTearOutProjection) => void
  scheduleInFlightClear: (callback: () => void, delayMs: number) => void
}

type BeginPreviewOptions = {
  nativeDragOperationId?: string
  alphaOverride?: number
  debugRunId?: string
  initialPhase?: 'reordering' | 'lifting'
  tabSnapshotDataUrl?: string
  orientation?: TabsOrientation
}

type UpdatePreviewOptions = {
  alphaOverride?: number
  phase?: 'reordering' | 'lifting'
  tabRect?: ScreenRect
  tabSnapshotDataUrl?: string
}

/**
 * Window-lifetime source-side tab tear-out coordinator.
 *
 * AppKit or the legacy tab strip owns pointer tracking and preview geometry.
 * This service owns the transferable snapshots, source handle detachment,
 * source-close latch, reconcile exclusion, main-process handoff, and rollback.
 * Electron remains authoritative for the actual cross-window transfer.
 */
export class RendererTabTearOutService {
  private owner: object | null = null
  private binding: RendererTabTearOutRuntimeBinding | null = null
  private readonly inFlightTabIds = new Set<number>()
  private sourceClosePending = false

  bind(owner: object, binding: RendererTabTearOutRuntimeBinding): () => boolean {
    this.owner = owner
    this.binding = binding
    return () => this.release(owner)
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.owner = null
    this.binding = null
    this.resetSourceWindowState()
    return true
  }

  readonly isSourceClosePending = (): boolean => this.sourceClosePending

  readonly getInFlightTabIds = (): ReadonlySet<number> => new Set(this.inFlightTabIds)

  readonly markTabsAdopted = (tabIds: readonly number[]): void => {
    for (const tabId of tabIds) this.inFlightTabIds.delete(tabId)
    if (tabIds.length > 0) this.sourceClosePending = false
  }

  readonly resetSourceWindowState = (): void => {
    this.inFlightTabIds.clear()
    this.sourceClosePending = false
  }

  readonly beginTabTearOutPreview = async (
    tabId: number,
    pointer: ScreenPoint,
    tabRect: ScreenRect,
    options: BeginPreviewOptions = {},
  ): Promise<BeginTearOutPreviewResponse | null> => {
    const binding = this.binding
    if (!binding) return null
    const tab = this.buildTabSnapshot(binding, tabId)
    if (!tab) return null
    return binding.browserShell.beginTabTearOutPreview({
      accentColor: binding.getAccentColor(),
      alphaOverride: options.alphaOverride,
      debugRunId: options.debugRunId,
      nativeDragOperationId: options.nativeDragOperationId,
      initialPhase: options.initialPhase,
      orientation: options.orientation,
      pointer,
      tab,
      tabRect,
      tabSnapshotDataUrl: options.tabSnapshotDataUrl,
    })
  }

  readonly beginTabGroupTearOutPreview = async (
    groupId: string,
    pointer: ScreenPoint,
    groupRect: ScreenRect,
    options: BeginPreviewOptions = {},
  ): Promise<BeginTearOutPreviewResponse | null> => {
    const binding = this.binding
    if (!binding) return null
    const group = this.buildGroupSnapshot(binding, groupId)
    const representativeTab = group?.tabs[0] ?? null
    if (!group || !representativeTab) return null
    return binding.browserShell.beginTabTearOutPreview({
      accentColor: binding.getAccentColor(),
      alphaOverride: options.alphaOverride,
      debugRunId: options.debugRunId,
      group,
      initialPhase: options.initialPhase,
      orientation: options.orientation,
      pointer,
      tab: { ...representativeTab, active: false },
      tabRect: groupRect,
      tabSnapshotDataUrl: options.tabSnapshotDataUrl,
    })
  }

  readonly updateTabTearOutPreview = async (
    previewSessionId: string,
    pointer: ScreenPoint,
    options: UpdatePreviewOptions = {},
  ): Promise<void> => {
    const binding = this.binding
    if (!binding) return
    await binding.browserShell.updateTabTearOutPreview({
      alphaOverride: options.alphaOverride,
      phase: options.phase,
      pointer,
      previewSessionId,
      tabRect: options.tabRect,
      tabSnapshotDataUrl: options.tabSnapshotDataUrl,
    })
  }

  readonly beginTabTearOutLift = async (previewSessionId: string): Promise<void> => {
    await this.binding?.browserShell.beginTabTearOutLift({ previewSessionId })
  }

  readonly returnTabTearOutToDockedReplica = async (
    previewSessionId: string,
    pointer: ScreenPoint,
    options: { alphaOverride?: number } = {},
  ): Promise<void> => {
    await this.binding?.browserShell.returnTabTearOutToDockedReplica({
      alphaOverride: options.alphaOverride,
      pointer,
      previewSessionId,
    })
  }

  readonly cancelTabTearOutPreview = async (
    previewSessionId: string,
    options: { mode?: 'cancel' | 'discard' } = {},
  ): Promise<void> => {
    await this.binding?.browserShell.cancelTabTearOutPreview({
      mode: options.mode,
      previewSessionId,
    })
  }

  readonly primeTabTearOutPreview = async (
    options: PrimeTearOutPreviewRequest = {},
  ): Promise<void> => {
    await this.binding?.browserShell.primeTabTearOutPreview(options)
  }

  readonly discardTabTearOutPrime = async (): Promise<void> => {
    await this.binding?.browserShell.discardTabTearOutPrime()
  }

  readonly commitTabTearOut = async (
    previewSessionId: string,
    tabId: number,
  ): Promise<void> => {
    const binding = this.binding
    if (!binding) return
    const workspace = binding.workspaceModel.getLatest()
    const sourceHandle = binding.tabManager.list().find((candidate) => candidate.id === tabId)
    if (!sourceHandle) return
    const sourceSlot = findSlotContainingTab(workspace.splits, tabId)
    const liveTabIdSet = new Set(binding.tabManager.list().map((handle) => handle.id))
    const slotTabIds = (sourceSlot ? visibleTabIds(sourceSlot.root) : [tabId])
      .filter((candidate) => liveTabIdSet.has(candidate))
    const blockTabIds = slotTabIds.includes(tabId) ? slotTabIds : [tabId]
    const tabSnapshots = blockTabIds
      .map((blockTabId) => this.buildTabSnapshot(binding, blockTabId))
      .filter((snapshot): snapshot is TearOutTabSnapshot => Boolean(snapshot))
    const tabSnapshot = tabSnapshots.find((snapshot) => snapshot.tabId === tabId)
      ?? tabSnapshots[0]
    if (!tabSnapshot) return

    const originalHandles = binding.tabManager.list()
    const originalHandleIds = originalHandles.map((handle) => handle.id)
    const originalActiveTabId = workspace.activeTabId
    const originalGroups = workspace.groups
    const originalSplits = workspace.splits
    const focusedCellId = sourceSlot && workspace.splits.focusedCellId &&
      findLeaf(sourceSlot.root, workspace.splits.focusedCellId)
      ? workspace.splits.focusedCellId
      : sourceSlot
        ? findLeafByTabId(sourceSlot.root, tabId)?.id ?? null
        : null
    const transferLayout: TearOutTabLayoutState | undefined = sourceSlot && tabSnapshots.length > 1
      ? cloneTabSlotsState({
          slots: [sourceSlot],
          activeSlotId: sourceSlot.id,
          focusedCellId,
        })
      : undefined
    const blockTabIdSet = new Set(tabSnapshots.map((snapshot) => snapshot.tabId))
    const nextActiveTabId = originalActiveTabId !== null && blockTabIdSet.has(originalActiveTabId)
      ? (() => {
          const candidate = tabToActivateAfterClosingTabSlot(
            originalSplits,
            tabId,
            originalHandleIds,
          )
          if (candidate !== null && !blockTabIdSet.has(candidate)) return candidate
          return originalHandleIds.find((handleId) => !blockTabIdSet.has(handleId)) ?? null
        })()
      : originalActiveTabId
    const detachedEntries: Array<{ handle: WebContentsHandle; index: number }> = []
    for (const tab of tabSnapshots) {
      const handle = originalHandles.find((candidate) => candidate.id === tab.tabId)
      if (!handle) continue
      const detached = binding.tabManager.removeWithoutDestroy(handle)
      if (detached) detachedEntries.push({ handle: detached, index: originalHandles.indexOf(handle) })
    }
    if (detachedEntries.length === 0) return

    const departingTabIds = tabSnapshots.map((tab) => tab.tabId)
    this.markTabsInFlight(binding, departingTabIds)
    const remainingTabIds = binding.tabManager.list().map((handle) => handle.id)
    const closeSourceWindow = remainingTabIds.length === 0
    this.sourceClosePending = closeSourceWindow
    let nextSplits = originalSplits
    for (const tab of tabSnapshots) {
      nextSplits = removeTabFromSlots(nextSplits, tab.tabId).state
    }
    this.foldAndPresentSource(binding, {
      activeTabId: nextActiveTabId,
      groups: pruneTabGroups(originalGroups, remainingTabIds),
      reason: 'tearout-source-detach',
      splits: nextSplits,
    })

    try {
      await binding.browserShell.commitTabTearOut({
        closeSourceWindow,
        ...(transferLayout ? { layout: transferLayout } : {}),
        previewSessionId,
        sourceRevision: workspace.nativeRevision,
        tab: tabSnapshot,
        ...(tabSnapshots.length > 1 ? { tabs: tabSnapshots } : {}),
        transferToken: `tab:${tabId}:${Date.now()}`,
      })
    } catch (error) {
      this.sourceClosePending = false
      for (const tab of tabSnapshots) this.inFlightTabIds.delete(tab.tabId)
      for (const entry of detachedEntries) {
        binding.tabManager.adopt(entry.handle)
        binding.tabManager.move(entry.handle, entry.index)
      }
      this.foldAndPresentSource(binding, {
        activeTabId: originalActiveTabId,
        groups: originalGroups,
        reason: 'tearout-source-rollback',
        splits: originalSplits,
      })
      throw error
    }
  }

  readonly commitTabGroupTearOut = async (
    previewSessionId: string,
    groupId: string,
  ): Promise<void> => {
    const binding = this.binding
    if (!binding) return
    const workspace = binding.workspaceModel.getLatest()
    const group = this.buildGroupSnapshot(binding, groupId)
    if (!group) return
    const groupTabIds = new Set(group.tabs.map((tab) => tab.tabId))
    const closeSourceWindow = binding.tabManager.list()
      .every((handle) => groupTabIds.has(handle.id))
    this.sourceClosePending = closeSourceWindow
    try {
      await binding.browserShell.commitTabTearOut({
        closeSourceWindow,
        group,
        previewSessionId,
        sourceRevision: workspace.nativeRevision,
        transferToken: `group:${group.id}:${Date.now()}`,
      })
    } catch (error) {
      if (closeSourceWindow) this.sourceClosePending = false
      throw error
    }

    const handlesToDetach = binding.tabManager.list()
      .filter((handle) => groupTabIds.has(handle.id))
    for (const handle of handlesToDetach) binding.tabManager.removeWithoutDestroy(handle)
    this.markTabsInFlight(binding, handlesToDetach.map((handle) => handle.id))
    const remainingHandles = binding.tabManager.list()
    const remainingIds = remainingHandles.map((handle) => handle.id)
    let nextSplits = binding.workspaceModel.getLatest().splits
    for (const tabId of groupTabIds) {
      nextSplits = removeTabFromSlots(nextSplits, tabId).state
    }
    this.foldAndPresentSource(binding, {
      activeTabId: remainingHandles[0]?.id ?? null,
      groups: pruneTabGroups(
        binding.workspaceModel.getLatest().groups
          .filter((candidate) => candidate.id !== group.id),
        remainingIds,
      ),
      reason: 'tearout-source-detach',
      splits: orderTabSlotsByTabIds(nextSplits, remainingIds),
    })
  }

  private buildTabSnapshot(
    binding: RendererTabTearOutRuntimeBinding,
    tabId: number,
  ): TearOutTabSnapshot | null {
    const source = binding.source.getSnapshot()
    const tab = source.tabs.find((candidate) => candidate.tabId === tabId)
    if (!tab) return null
    const sourceSlot = findSlotContainingTab(source.splitLayout, tabId)
    return {
      active: tab.active || sourceSlot?.id === source.splitLayout.activeSlotId,
      favicons: tab.favicons,
      tabId: tab.tabId,
      title: getBrowserTabChromeTitle(tab),
      url: tab.url,
      webContentsId: tab.webContentsId,
    }
  }

  private buildGroupSnapshot(
    binding: RendererTabTearOutRuntimeBinding,
    groupId: string,
  ): TearOutGroupSnapshot | null {
    const source = binding.source.getSnapshot()
    const group = source.tabGroups.find((candidate) => candidate.id === groupId)
    if (!group) return null
    const tabs = binding.tabManager.list()
      .map((handle) => handle.id)
      .filter((tabId) => group.tabIds.includes(tabId))
      .map((tabId) => this.buildTabSnapshot(binding, tabId))
      .filter((tab): tab is TearOutTabSnapshot => Boolean(tab))
    if (tabs.length === 0) return null
    return {
      collapsed: group.collapsed,
      ...(group.color ? { color: group.color } : {}),
      id: group.id,
      name: group.name,
      ...(typeof group.nativeGroupId === 'number'
        ? { nativeGroupId: group.nativeGroupId }
        : {}),
      tabs,
    }
  }

  private markTabsInFlight(
    binding: RendererTabTearOutRuntimeBinding,
    tabIds: readonly number[],
  ): void {
    for (const tabId of tabIds) this.inFlightTabIds.add(tabId)
    const clearIds = [...tabIds]
    binding.scheduleInFlightClear(() => {
      for (const tabId of clearIds) this.inFlightTabIds.delete(tabId)
    }, TEAR_OUT_IN_FLIGHT_CLEAR_MS)
  }

  private foldAndPresentSource(
    binding: RendererTabTearOutRuntimeBinding,
    input: {
      activeTabId: number | null
      groups: readonly TabGroup[]
      reason: RendererTabTearOutProjection['reason']
      splits: TabSlotsState
    },
  ): void {
    binding.workspaceModel.foldWorkspaceChange({
      groups: input.groups,
      splits: input.splits,
    }, { source: 'radius', label: input.reason })
    binding.presentSourceProjection({
      activeTabId: input.activeTabId,
      reason: input.reason,
      snapshot: binding.workspaceModel.getLatest(),
    })
  }
}
