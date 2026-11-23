import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import {
  RendererTabTearOutService,
  type RendererTabTearOutProjection,
  type RendererTabTearOutRuntimeBinding,
} from '../../src/renderer/features/tabs/runtime/renderer-tab-tear-out-service.ts'
import type { BrowserTab } from '../../src/renderer/features/tabs/runtime/browser-tab-model.ts'
import type { WebContentsHandle } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'
import type { WorkspaceSnapshot } from '../../src/renderer/features/tabs/workspace/tab-workspace-model.ts'
import type { CommitTearOutPreviewRequest } from '../../src/shared/tabs/tab-tearout.ts'

function tab(tabId: number, overrides: Partial<BrowserTab> = {}): BrowserTab {
  return {
    tabId,
    openerTabId: -1,
    webContentsId: tabId,
    browserTabId: tabId,
    browserOpenerTabId: -1,
    browserWindowId: 1,
    url: `https://example.com/${tabId}`,
    title: `Tab ${tabId}`,
    active: tabId === 1,
    pinned: false,
    highlighted: tabId === 1,
    groupId: -1,
    frozen: false,
    discarded: false,
    needsAttention: false,
    autoDiscardable: true,
    audible: false,
    muted: false,
    mediaCapture: {
      capturingAudio: false,
      capturingVideo: false,
      capturingTab: false,
      capturingWindow: false,
      capturingDisplay: false,
      beingMirrored: false,
      beingCaptured: false,
    },
    loading: false,
    loadProgress: 1,
    canGoBack: false,
    canGoForward: false,
    devToolsOpened: false,
    favicons: [],
    ...overrides,
  }
}

function snapshot(
  overrides: Partial<NativeBrowserShellTabsSourceSnapshot> = {},
): NativeBrowserShellTabsSourceSnapshot {
  const tabs = [tab(1), tab(2, { active: false, highlighted: false })]
  return {
    workspaceRevision: 1,
    nativeRevision: 10,
    nativeLayoutRevision: 20,
    tabs,
    tabGroups: [],
    tabGroupSections: [],
    tabSlots: [],
    splitLayout: {
      slots: [
        {
          id: 'slot-split',
          metadata: { slot: 'preserved' },
          root: {
            kind: 'split',
            id: 'split-1',
            axis: 'horizontal',
            metadata: { split: 'preserved' },
            children: [
              { kind: 'leaf', id: 'cell-1', tabId: 1, metadata: { pane: 'left' } },
              { kind: 'leaf', id: 'cell-2', tabId: 2, metadata: { pane: 'right' } },
            ],
            sizes: [0.5, 0.5],
          },
        },
      ],
      activeSlotId: 'slot-split',
      focusedCellId: 'cell-1',
    },
    activeTabId: 1,
    ...overrides,
  } as NativeBrowserShellTabsSourceSnapshot
}

function handle(id: number): WebContentsHandle {
  return { id, isDestroyed: false } as unknown as WebContentsHandle
}

test('native pane payload transfers only that pane, not its split siblings', async () => {
  const service = new RendererTabTearOutService()
  const h = createBinding(snapshot())
  h.binding.browserShell.beginTabTearOutPreview = async () => ({ previewSessionId: 'pane', sourceTabIds: [2] })
  service.bind({}, h.binding)
  const before = h.binding.workspaceModel.getLatest().splits
  await service.beginTabTearOutPreview(2, { x: 1200, y: 100 }, { x: 1100, y: 80, width: 200, height: 30 })
  await service.commitTabTearOut('pane', 2)
  const request = h.hostCalls.find(call => call[0] === 'commit')![1] as CommitTearOutPreviewRequest
  assert.equal(request.tab.tabId, 2)
  assert.equal(request.tabs, undefined)
  assert.equal(request.layout, undefined)
  assert.equal(request.closeSourceWindow, false)
  assert.deepEqual(h.binding.workspaceModel.getLatest().splits, before, 'no speculative source extraction')
})

test('retired native preparation is a normal null preview', async () => {
  const service = new RendererTabTearOutService()
  const h = createBinding(snapshot())
  h.binding.browserShell.beginTabTearOutPreview = async () => ({ previewSessionId: '', cancelled: true })
  service.bind({}, h.binding)
  assert.equal(await service.beginTabTearOutPreview(1, { x: 0, y: 0 }, { x: 0, y: 0, width: 200, height: 30 }), null)
})

function createBinding(
  sourceSnapshot: NativeBrowserShellTabsSourceSnapshot,
  options: {
    commit?: RendererTabTearOutRuntimeBinding['browserShell']['commitTabTearOut']
  } = {},
) {
  let handles = sourceSnapshot.tabs.map((entry) => handle(entry.tabId))
  let workspace: WorkspaceSnapshot = {
    workspaceRevision: sourceSnapshot.workspaceRevision,
    nativeRevision: sourceSnapshot.nativeRevision,
    nativeLayoutRevision: sourceSnapshot.nativeLayoutRevision,
    orderedTabIds: sourceSnapshot.tabs.map((entry) => entry.tabId),
    displayTabIds: sourceSnapshot.tabs.map((entry) => entry.tabId),
    statesById: new Map(),
    activeTabId: sourceSnapshot.activeTabId,
    groups: [...sourceSnapshot.tabGroups],
    sections: [],
    splits: sourceSnapshot.splitLayout,
    cause: null,
  }
  const hostCalls: unknown[][] = []
  const projections: RendererTabTearOutProjection[] = []
  const scheduled: Array<() => void> = []
  const binding: RendererTabTearOutRuntimeBinding = {
    source: { getSnapshot: () => sourceSnapshot },
    tabManager: {
      adopt: (target) => {
        if (!handles.some((candidate) => candidate.id === target.id)) handles.push(target)
      },
      list: () => handles,
      move: (target, index) => {
        handles = handles.filter((candidate) => candidate.id !== target.id)
        handles.splice(Math.max(0, Math.min(handles.length, index)), 0, target)
      },
      removeWithoutDestroy: (target) => {
        if (!handles.some((candidate) => candidate.id === target.id)) return null
        handles = handles.filter((candidate) => candidate.id !== target.id)
        return target
      },
    },
    workspaceModel: {
      foldWorkspaceChange: (containers, cause) => {
        workspace = {
          ...workspace,
          ...containers,
          workspaceRevision: workspace.workspaceRevision + 1,
          cause,
        }
      },
      getLatest: () => workspace,
    },
    browserShell: {
      beginTabTearOutLift: async (request) => { hostCalls.push(['lift', request]) },
      beginTabTearOutPreview: async (request) => {
        hostCalls.push(['begin', request])
        return { previewSessionId: 'preview-1', windowId: 1 }
      },
      cancelTabTearOutPreview: async (request) => { hostCalls.push(['cancel', request]) },
      commitTabTearOut: options.commit ?? (async (request) => {
        hostCalls.push(['commit', request])
      }),
      discardTabTearOutPrime: async () => { hostCalls.push(['discard-prime']) },
      primeTabTearOutPreview: async (request) => { hostCalls.push(['prime', request]) },
      returnTabTearOutToDockedReplica: async (request) => { hostCalls.push(['return', request]) },
      updateTabTearOutPreview: async (request) => { hostCalls.push(['update', request]) },
    },
    getAccentColor: () => '#123456',
    presentSourceProjection: (projection) => projections.push(projection),
    scheduleInFlightClear: (callback) => scheduled.push(callback),
  }
  return {
    binding,
    handles: () => handles,
    hostCalls,
    projections,
    runScheduled: () => scheduled.splice(0).forEach((callback) => callback()),
    workspace: () => workspace,
  }
}

test('preview snapshots come from the latest source and preserve split-slot activity', async () => {
  const sourceSnapshot = snapshot({
    tabs: [tab(1, { active: false, title: 'Visible title' }), tab(2, { active: false })],
  })
  const harness = createBinding(sourceSnapshot)
  const service = new RendererTabTearOutService()
  service.bind({}, harness.binding)

  assert.deepEqual(await service.beginTabTearOutPreview(
    1,
    { x: 12, y: 18 },
    { x: 1, y: 2, width: 180, height: 32 },
    { orientation: 'vertical' },
  ), { previewSessionId: 'preview-1', windowId: 1 })

  assert.deepEqual(harness.hostCalls, [[
    'begin',
    {
      accentColor: '#123456',
      alphaOverride: undefined,
      debugRunId: undefined,
      nativeDragOperationId: undefined,
      initialPhase: undefined,
      orientation: 'vertical',
      pointer: { x: 12, y: 18 },
      tab: {
        active: true,
        favicons: [],
        tabId: 1,
        title: 'Visible title',
        url: 'https://example.com/1',
        webContentsId: 1,
      },
      tabRect: { x: 1, y: 2, width: 180, height: 32 },
      tabSnapshotDataUrl: undefined,
    },
  ]])
})

test('tab commit leaves handles and split geometry owned by native snapshots', async () => {
  const harness = createBinding(snapshot())
  const service = new RendererTabTearOutService()
  service.bind({}, harness.binding)

  await service.commitTabTearOut('preview-split', 2)

  assert.deepEqual(harness.handles().map((entry) => entry.id), [1, 2])
  assert.deepEqual([...service.getInFlightTabIds()], [])
  assert.equal(service.isSourceClosePending(), false)
  assert.equal(harness.projections.length, 0)
  assert.deepEqual(harness.workspace().splits, snapshot().splitLayout)
  const request = harness.hostCalls[0]?.[1] as CommitTearOutPreviewRequest
  assert.equal(harness.hostCalls[0]?.[0], 'commit')
  assert.deepEqual(request.tabs?.map((entry) => entry.tabId), [1, 2])
  assert.equal(request.tab?.tabId, 2)
  assert.equal(request.sourceRevision, 10)
  assert.deepEqual(request.layout, {
    slots: [{
      id: 'slot-split',
      metadata: { slot: 'preserved' },
      root: {
        kind: 'split',
        id: 'split-1',
        axis: 'horizontal',
        metadata: { split: 'preserved' },
        children: [
          { kind: 'leaf', id: 'cell-1', tabId: 1, metadata: { pane: 'left' } },
          { kind: 'leaf', id: 'cell-2', tabId: 2, metadata: { pane: 'right' } },
        ],
        sizes: [0.5, 0.5],
      },
    }],
    activeSlotId: 'slot-split',
    focusedCellId: 'cell-1',
  })

  harness.runScheduled()
  assert.deepEqual([...service.getInFlightTabIds()], [])
})

test('failed tab commit leaves handles, groups, geometry and shortcut target intact', async () => {
  const original = snapshot({
    tabGroups: [{
      id: 'group-1',
      name: 'Group',
      collapsed: false,
      pinned: false,
      tabIds: [1, 2],
    }],
  })
  const harness = createBinding(original, {
    commit: async () => {
      throw new Error('commit failed')
    },
  })
  const service = new RendererTabTearOutService()
  service.bind({}, harness.binding)

  await assert.rejects(service.commitTabTearOut('preview-fail', 1), /commit failed/)

  assert.deepEqual(harness.handles().map((entry) => entry.id), [1, 2])
  assert.deepEqual([...service.getInFlightTabIds()], [])
  assert.equal(service.isSourceClosePending(), false)
  assert.equal(harness.projections.length, 0)
  assert.deepEqual(harness.workspace().groups, original.tabGroups)
  assert.deepEqual(harness.workspace().splits, original.splitLayout)
  assert.equal(harness.workspace().activeTabId, 1)
})

test('group commit never detaches source handles ahead of the native observer', async () => {
  let resolveCommit!: () => void
  const commitPromise = new Promise<void>((resolve) => {
    resolveCommit = resolve
  })
  const sourceSnapshot = snapshot({
    activeTabId: 1,
    splitLayout: {
      slots: [
        { id: 'slot-1', root: { kind: 'leaf', id: 'cell-1', tabId: 1 } },
        { id: 'slot-2', root: { kind: 'leaf', id: 'cell-2', tabId: 2 } },
        { id: 'slot-3', root: { kind: 'leaf', id: 'cell-3', tabId: 3 } },
      ],
      activeSlotId: 'slot-1',
      focusedCellId: 'cell-1',
    },
    tabs: [tab(1), tab(2, { active: false }), tab(3, { active: false })],
    tabGroups: [{
      id: 'group-1',
      name: 'Group',
      collapsed: false,
      pinned: false,
      tabIds: [1, 2],
    }],
  })
  const harness = createBinding(sourceSnapshot, { commit: async () => commitPromise })
  const service = new RendererTabTearOutService()
  service.bind({}, harness.binding)

  const resultPromise = service.commitTabGroupTearOut('preview-group', 'group-1')
  assert.deepEqual(harness.handles().map((entry) => entry.id), [1, 2, 3])
  resolveCommit()
  await resultPromise

  assert.deepEqual(harness.handles().map((entry) => entry.id), [1, 2, 3])
  assert.deepEqual([...service.getInFlightTabIds()], [])
  assert.equal(service.isSourceClosePending(), false)
  assert.deepEqual(harness.workspace().groups, sourceSnapshot.tabGroups)
  assert.deepEqual(
    harness.workspace().splits.slots.map((entry) => entry.id),
    ['slot-1', 'slot-2', 'slot-3'],
  )
  assert.equal(harness.projections.length, 0)
})

test('release disables preview commands and clears source reconcile guards', async () => {
  const harness = createBinding(snapshot())
  const service = new RendererTabTearOutService()
  const owner = {}
  service.bind(owner, harness.binding)
  await service.commitTabTearOut('preview-release', 1)
  assert.equal(service.getInFlightTabIds().size, 0)

  assert.equal(service.release(owner), true)
  assert.equal(service.getInFlightTabIds().size, 0)
  assert.equal(service.isSourceClosePending(), false)
  assert.equal(await service.beginTabTearOutPreview(
    1,
    { x: 0, y: 0 },
    { x: 0, y: 0, width: 10, height: 10 },
  ), null)
})

test('a delayed destination keeps the last tab usable and clears the close latch after a binding refresh', async () => {
  let rejectCommit!: (error: Error) => void
  const harness = createBinding(snapshot(), {
    commit: () => new Promise<void>((_resolve, reject) => { rejectCommit = reject }),
  })
  const service = new RendererTabTearOutService()
  const owner = {}
  service.bind(owner, harness.binding)
  const pending = service.commitTabTearOut('slow-destination', 1)
  assert.equal(service.isSourceClosePending(), true)
  assert.deepEqual(harness.handles().map((entry) => entry.id), [1, 2])
  assert.equal(harness.workspace().activeTabId, 1)
  assert.equal(harness.workspace().splits.slots.length, 1)
  assert.deepEqual([...service.getInFlightTabIds()], [])
  service.bind(owner, { ...harness.binding })
  rejectCommit(new Error('destination rejected transfer'))
  await assert.rejects(pending, /destination rejected/)
  assert.equal(service.isSourceClosePending(), false)
  assert.deepEqual(harness.handles().map((entry) => entry.id), [1, 2])
})

test('Move to Space transfers split tabs and groups without closing the source Space', async () => {
  for (const target of [{ tabId: 2 }, { groupId: 'group-1' }]) {
    const original = snapshot({ tabGroups: [{ id: 'group-1', name: 'Research', color: 'blue',
      nativeGroupId: 42, collapsed: true, pinned: true, kind: 'project-chat', managed: true, projectId: 'project', tabIds: [1, 2] }] })
    const harness = createBinding(original)
    const service = new RendererTabTearOutService()
    service.bind({}, harness.binding)
    await service.moveToSpace(target, 'work', { x: 10, y: 20 }, { x: 0, y: 0, width: 100, height: 30 })
    const request = harness.hostCalls.find(call => call[0] === 'commit')?.[1] as CommitTearOutPreviewRequest
    assert.equal(request.targetSpaceId, 'work')
    assert.equal(request.closeSourceWindow, false)
    assert.equal(request.sourceRevision, 10)
    assert.deepEqual(request.layout, original.splitLayout)
    if ('groupId' in target) {
      assert.equal(request.group?.name, 'Research')
      assert.equal(request.group?.nativeGroupId, 42)
      assert.equal(request.group?.collapsed, true)
      const metadata = request.group?.metadata as { radius: { group: { pinned: boolean; projectId: string; managed: boolean } } }
      assert.equal(metadata.radius.group.pinned, true)
      assert.equal(metadata.radius.group.projectId, 'project')
      assert.equal(metadata.radius.group.managed, true)
      assert.deepEqual(request.group?.tabs.map(tab => tab.tabId), [1, 2])
    } else assert.deepEqual(request.tabs?.map(tab => tab.tabId), [1, 2])
    assert.deepEqual(harness.handles().map(handle => handle.id), [1, 2])
    assert.equal(service.isSourceClosePending(), false)
  }
})

test('failed Space moves clean up their hidden preview and retain source tabs', async () => {
  const harness = createBinding(snapshot(), { commit: async () => { throw Error('Space deleted') } })
  const service = new RendererTabTearOutService()
  service.bind({}, harness.binding)
  await assert.rejects(service.moveToSpace({ tabId: 1 }, 'deleted', { x: 0, y: 0 },
    { x: 0, y: 0, width: 100, height: 30 }), /Space deleted/)
  assert.equal(harness.hostCalls.at(-1)?.[0], 'cancel')
  assert.deepEqual(harness.handles().map(handle => handle.id), [1, 2])
  assert.equal(service.isSourceClosePending(), false)
})

test('automation Space moves reject missing sources and stale revision fences', async () => {
  const service = new RendererTabTearOutService()
  await assert.rejects(service.moveToSpace({ tabId: 1 }, 'work', { x: 0, y: 0 },
    { x: 0, y: 0, width: 1, height: 1 }), /no longer available/)
  const harness = createBinding(snapshot())
  service.bind({}, harness.binding)
  await assert.rejects(service.moveToSpace({ tabId: 1 }, 'work', { x: 0, y: 0 },
    { x: 0, y: 0, width: 1, height: 1 }, 9), { code: 'REVISION_CONFLICT' })
  assert.equal(harness.hostCalls.some(call => call[0] === 'commit'), false)
  assert.equal(harness.hostCalls.at(-1)?.[0], 'cancel')
})
