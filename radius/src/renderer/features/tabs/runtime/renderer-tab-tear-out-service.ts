import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import { getBrowserTabChromeTitle } from '../lib/browser-tab-title'
import {
  cloneTabSlotsState,
  findLeaf,
  findLeafByTabId,
  findSlotContainingTab,
  visibleTabIds,
} from '../lib/tab-slots'
import { nativeMetadataForGroup } from '../groups/tab-groups'
import type { TabManager } from './tab-manager'
import type { TabWorkspaceModel, WorkspaceSnapshot } from '../workspace/tab-workspace-model'
import type {
  BeginTearOutPreviewRequest,
  BeginTearOutPreviewResponse,
  CancelTearOutPreviewRequest,
  CommitTearOutPreviewRequest,
  ReturnTearOutToDockedReplicaRequest,
  ScreenPoint,
  ScreenRect,
  TabsOrientation,
  TearOutGroupSnapshot,
  TearOutTabLayoutState,
  TearOutTabSnapshot,
  UpdateTearOutPreviewRequest,
} from '@shared/tabs/tab-tearout'

type RendererTabTearOutManager = Pick<
  TabManager,
  'adopt' | 'list' | 'move' | 'removeWithoutDestroy'
>

type RendererTabTearOutHost = {
  beginTabTearOutLift: (
    request: { previewSessionId: string },
  ) => Promise<boolean | void>
  beginTabTearOutPreview: (
    request: BeginTearOutPreviewRequest,
  ) => Promise<BeginTearOutPreviewResponse>
  cancelTabTearOutPreview: (request: CancelTearOutPreviewRequest) => Promise<void>
  commitTabTearOut: (request: CommitTearOutPreviewRequest) => Promise<void>
  returnTabTearOutToDockedReplica: (
    request: ReturnTearOutToDockedReplicaRequest,
  ) => Promise<boolean | void>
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
 * This service owns transferable snapshots and the source-close latch while
 * the destination accepts them. Native snapshots own handle removal/layout.
 * Electron remains authoritative for the actual cross-window transfer.
 */
export class RendererTabTearOutService {
  private owner: object | null = null
  private binding: RendererTabTearOutRuntimeBinding | null = null
  private readonly inFlightTabIds = new Set<number>()
  private sourceClosePending = false
  private readonly previewTabIds = new Map<string, readonly number[]>()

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
    this.previewTabIds.clear()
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
    const preview = await binding.browserShell.beginTabTearOutPreview({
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
    if (preview.cancelled) return null
    if (preview.sourceTabIds) this.previewTabIds.set(preview.previewSessionId, [...preview.sourceTabIds])
    return preview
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
    this.previewTabIds.delete(previewSessionId)
    await this.binding?.browserShell.cancelTabTearOutPreview({
      mode: options.mode,
      previewSessionId,
    })
  }

  readonly moveToSpace = async (
    target: { tabId: number } | { groupId: string },
    spaceId: string,
    pointer: ScreenPoint,
    rect: ScreenRect,
    expectedRevision?: number,
  ): Promise<void> => {
    const binding = this.binding
    const owner = this.owner
    const options: BeginPreviewOptions = { alphaOverride: 0, initialPhase: 'lifting' }
    const preview = 'tabId' in target
      ? await this.beginTabTearOutPreview(target.tabId, pointer, rect, options)
      : await this.beginTabGroupTearOutPreview(target.groupId, pointer, rect, options)
    if (!preview) throw new Error('The tab or group is no longer available for a Space transfer')
    try {
      if (!binding || this.binding?.workspaceModel !== binding.workspaceModel
        || this.binding?.tabManager !== binding.tabManager || this.owner !== owner
        || (expectedRevision !== undefined && binding.workspaceModel.getLatest().nativeRevision !== expectedRevision)) {
        throw Object.assign(new Error('The workspace changed before the Space transfer could run'), { code: 'REVISION_CONFLICT' })
      }
      const sourceAvailable = 'tabId' in target
        ? binding.tabManager.list().some(tab => tab.id === target.tabId) && this.buildTabSnapshot(binding, target.tabId)
        : this.buildGroupSnapshot(binding, target.groupId)
      if (!sourceAvailable) throw new Error('The tab or group disappeared before the Space transfer')
      if ('tabId' in target) await this.commitTabTearOut(preview.previewSessionId, target.tabId, spaceId)
      else await this.commitTabGroupTearOut(preview.previewSessionId, target.groupId, spaceId)
    } catch (error) {
      await binding?.browserShell.cancelTabTearOutPreview({ previewSessionId: preview.previewSessionId })
      throw error
    }
  }

  readonly commitTabTearOut = async (
    previewSessionId: string,
    tabId: number,
    targetSpaceId?: string,
  ): Promise<void> => {
    const binding = this.binding
    const owner = this.owner
    if (!binding) return
    const workspace = binding.workspaceModel.getLatest()
    const sourceHandle = binding.tabManager.list().find((candidate) => candidate.id === tabId)
    if (!sourceHandle) return
    const sourceSlot = findSlotContainingTab(workspace.splits, tabId)
    const liveTabIdSet = new Set(binding.tabManager.list().map((handle) => handle.id))
    const nativeTabIds = this.previewTabIds.get(previewSessionId)
    if (nativeTabIds && (!nativeTabIds.includes(tabId) || nativeTabIds.some(id => !liveTabIdSet.has(id)))) {
      throw new Error('The native drag payload is no longer available')
    }
    const slotTabIds = (nativeTabIds ?? (sourceSlot ? visibleTabIds(sourceSlot.root) : [tabId]))
      .filter((candidate) => liveTabIdSet.has(candidate))
    const blockTabIds = slotTabIds.includes(tabId) ? slotTabIds : [tabId]
    const tabSnapshots = blockTabIds
      .map((blockTabId) => this.buildTabSnapshot(binding, blockTabId))
      .filter((snapshot): snapshot is TearOutTabSnapshot => Boolean(snapshot))
    const tabSnapshot = tabSnapshots.find((snapshot) => snapshot.tabId === tabId)
      ?? tabSnapshots[0]
    if (!tabSnapshot) return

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
        }) as TearOutTabLayoutState
      : undefined
    const blockTabIdSet = new Set(tabSnapshots.map((snapshot) => snapshot.tabId))
    const closeSourceWindow = !targetSpaceId && binding.tabManager.list()
      .every((handle) => blockTabIdSet.has(handle.id))
    this.sourceClosePending = closeSourceWindow
    // Keep the live handle, layout and shortcut target until Chromium emits
    // the accepted transfer. Main resolves only after the destination ACK.
    // An allocation receipt is not a native ownership change, and filtering
    // an in-flight tab out of reconciliation would prematurely detach it too.
    try {
      await binding.browserShell.commitTabTearOut({
        closeSourceWindow,
        ...(targetSpaceId ? { targetSpaceId } : {}),
        ...(transferLayout ? { layout: transferLayout } : {}),
        previewSessionId,
        sourceRevision: workspace.nativeRevision,
        tab: tabSnapshot,
        ...(tabSnapshots.length > 1 ? { tabs: tabSnapshots } : {}),
        transferToken: `tab:${tabId}:${Date.now()}`,
      })
    } finally {
      this.previewTabIds.delete(previewSessionId)
      if (this.owner === owner) this.sourceClosePending = false
    }
  }

  readonly commitTabGroupTearOut = async (
    previewSessionId: string,
    groupId: string,
    targetSpaceId?: string,
  ): Promise<void> => {
    const binding = this.binding
    const owner = this.owner
    if (!binding) return
    const workspace = binding.workspaceModel.getLatest()
    const group = this.buildGroupSnapshot(binding, groupId)
    if (!group) return
    const groupTabIds = new Set(group.tabs.map((tab) => tab.tabId))
    const groupSlots = workspace.splits.slots.filter(slot => visibleTabIds(slot.root).every(id => groupTabIds.has(id)))
    const activeSlot = groupSlots.find(slot => slot.id === workspace.splits.activeSlotId) ?? groupSlots[0]
    const layout = targetSpaceId && activeSlot ? cloneTabSlotsState({
      slots: groupSlots,
      activeSlotId: activeSlot.id,
      focusedCellId: workspace.splits.focusedCellId && findLeaf(activeSlot.root, workspace.splits.focusedCellId)
        ? workspace.splits.focusedCellId
        : findLeafByTabId(activeSlot.root, visibleTabIds(activeSlot.root)[0])?.id ?? null,
    }) as TearOutTabLayoutState : undefined
    const closeSourceWindow = !targetSpaceId && binding.tabManager.list()
      .every((handle) => groupTabIds.has(handle.id))
    this.sourceClosePending = closeSourceWindow
    try {
      await binding.browserShell.commitTabTearOut({
        closeSourceWindow,
        ...(targetSpaceId ? { targetSpaceId } : {}),
        group,
        ...(layout ? { layout } : {}),
        previewSessionId,
        sourceRevision: workspace.nativeRevision,
        transferToken: `group:${group.id}:${Date.now()}`,
      })
    } finally {
      if (this.owner === owner) this.sourceClosePending = false
    }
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
      metadata: nativeMetadataForGroup(group, source.tabGroups),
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

}
