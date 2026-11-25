import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererTabCloseService,
  type RendererTabCloseRuntimeBinding,
} from '../../src/renderer/features/tabs/runtime/renderer-tab-close-service.ts'
import type { WebContentsHandle } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'
import type { NativeActiveTabCloseCommittedPayload } from '../../src/shared/tabs/native-active-close.ts'
import { TabCloseDiagnostics } from '../../src/renderer/features/tabs/runtime/tab-close-diagnostics.ts'
import type {
  WorkspaceCloseOutcome,
  WorkspaceSnapshot,
} from '../../src/renderer/features/tabs/workspace/tab-workspace-model.ts'

test('close diagnostics distinguish unbound, missing-tab, missing-handle and unavailable-workspace failures', async () => {
  const diagnostics = new TabCloseDiagnostics()
  const service = new RendererTabCloseService(diagnostics)
  assert.equal(await service.closeTab(2), false)
  service.bind({}, binding({ resolveHandles: () => null }))
  assert.equal(await service.closeTab(99), false)
  assert.equal(await service.closeTab(2), false)
  service.bind({}, binding())
  assert.equal(await service.closeTab(2), false)
  assert.deepEqual(diagnostics.snapshot().map((attempt) => attempt.status), [
    'runtime-unbound', 'tab-not-in-workspace', 'handle-unavailable', 'workspace-close-unavailable',
  ])
})

test('close diagnostics retain native blocked reasons, revisions, timings and the original thrown stack', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const diagnostics = new TabCloseDiagnostics()
  const service = new RendererTabCloseService(diagnostics)
  const runtime = binding()
  const before = runtime.workspaceModel.getLatest()
  const blocked = closeOutcome(before, before, [])
  blocked.closeResult.blockedTabIds = [2]
  blocked.closeResult.results = { 2: { closed: false, reason: 'beforeunload-cancelled' } }
  blocked.closeResult.timing = { queueWaitMs: 12, totalMs: 400 }
  runtime.workspaceModel.closeTabs = async () => blocked
  service.bind({}, runtime)
  assert.equal(await service.closeTab(2, { expectedRevision: 6 }), false)
  const first = diagnostics.snapshot()[0]!
  assert.equal(first.status, 'native-blocked')
  assert.equal(first.expectedRevision, 6)
  assert.equal(first.before?.nativeRevision, 7)
  assert.equal(first.result?.acceptedRevision, 7)
  assert.deepEqual(first.result?.results, [{ tabId: 2, closed: false, reason: 'beforeunload-cancelled' }])
  assert.equal(first.result?.timing?.queueWaitMs, 12)
  assert.deepEqual(first.handles, [{ webContentsId: 2, destroyed: false, pageKind: 'https' }])

  runtime.workspaceModel.closeTabs = async () => { throw new Error('stale native revision') }
  assert.equal(await service.closeTab(2), false)
  const thrown = diagnostics.snapshot().at(-1)!
  assert.equal(thrown.status, 'exception')
  assert.equal(thrown.phase, 'native-close-tabs')
  assert.equal(thrown.error?.message, 'stale native revision')
  assert.match(thrown.error?.stack ?? '', /renderer-tab-close-service.test.ts/)
  assert.equal(service.isClosing(2), false)
})

test('overlapping closes expose the in-flight reservation without changing the accepted close', async () => {
  const diagnostics = new TabCloseDiagnostics()
  const service = new RendererTabCloseService(diagnostics)
  const runtime = binding()
  const before = runtime.workspaceModel.getLatest()
  let finish!: (outcome: WorkspaceCloseOutcome) => void
  runtime.workspaceModel.closeTabs = () => new Promise((resolve) => { finish = resolve })
  service.bind({}, runtime)
  const first = service.closeTab(2)
  assert.equal(await service.closeTab(2), false)
  const atPopup = diagnostics.snapshot()
  assert.equal(atPopup[0]?.status, 'pending')
  assert.equal(atPopup[1]?.status, 'deduplicated')
  assert.deepEqual(atPopup[1]?.closingTabIds, [2])
  finish(closeOutcome(before, workspaceSnapshot([1, 3], 8), [2]))
  assert.equal(await first, true)
  assert.equal(atPopup[0]?.status, 'pending', 'previous report must not mutate after capture')
  assert.equal(diagnostics.snapshot()[0]?.status, 'closed')
})

test('last-tab failures record beforeunload retry and release reservations', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const diagnostics = new TabCloseDiagnostics()
  const service = new RendererTabCloseService(diagnostics)
  const runtime = binding()
  runtime.workspaceModel.getLatest = () => workspaceSnapshot([2], 8)
  runtime.workspaceModel.closeActiveTab = async (options) => {
    options?.beforeClose?.(2, { phase: 'beforeunload-retry', tabIndex: 0, orderedTabIds: [2] })
    throw new Error('native retry failed')
  }
  service.bind({}, runtime)
  assert.equal(await service.closeTab(2), false)
  assert.equal(diagnostics.snapshot()[0]?.phase, 'beforeunload-retry')
  assert.equal(diagnostics.snapshot()[0]?.status, 'exception')
  assert.equal(service.isClosing(2), false)
})

test('diagnostic inspection of a disappearing native handle cannot block a successful close', async () => {
  const diagnostics = new TabCloseDiagnostics()
  const service = new RendererTabCloseService(diagnostics)
  const runtime = binding()
  const before = runtime.workspaceModel.getLatest()
  const disappearing = handle(2)
  Object.defineProperty(disappearing, 'url', { get: () => { throw new Error('handle disappeared') } })
  runtime.resolveHandles = () => [disappearing]
  runtime.prepareRecentlyClosed = () => null
  runtime.workspaceModel.closeTabs = async () => closeOutcome(before, workspaceSnapshot([1, 3], 8), [2])
  service.bind({}, runtime)
  assert.equal(await service.closeTab(2), true)
  assert.deepEqual(diagnostics.snapshot()[0]?.handles, [{ unavailable: true }])
})

function workspaceSnapshot(
  orderedTabIds: readonly number[],
  nativeRevision = 1,
  groups: readonly TabGroup[] = [],
): WorkspaceSnapshot {
  return {
    workspaceRevision: nativeRevision,
    nativeRevision,
    nativeLayoutRevision: nativeRevision,
    orderedTabIds,
    displayTabIds: orderedTabIds,
    statesById: new Map(),
    activeTabId: orderedTabIds[0] ?? null,
    groups,
    sections: groups,
    splits: { slots: [], activeSlotId: null, focusedCellId: null },
    cause: null,
  }
}

function closeOutcome(
  before: WorkspaceSnapshot,
  after: WorkspaceSnapshot,
  closedTabIds: readonly number[],
  lastTabDisposition: WorkspaceCloseOutcome['lastTabDisposition'] = 'none',
): WorkspaceCloseOutcome {
  const closeResult = {
    acceptedRevision: after.nativeRevision,
    acceptedLayoutRevision: after.nativeLayoutRevision,
    activeTabId: after.activeTabId,
    blockedTabIds: before.orderedTabIds.filter((tabId) => (
      !closedTabIds.includes(tabId) && !after.orderedTabIds.includes(tabId)
    )),
    closedTabIds,
    ids: after.orderedTabIds,
  } as BrowserShellElectronWebContentsCloseTabsResult
  return {
    closeResult,
    closedTabIds,
    orderedTabIdsBeforeClose: before.orderedTabIds,
    plannedSuccessorTabId: after.activeTabId,
    lastTabDisposition,
    snapshot: after,
  }
}

function handle(id: number): WebContentsHandle {
  return {
    id,
    isDestroyed: false,
    title: `Tab ${id}`,
    url: `https://example.com/${id}`,
  } as unknown as WebContentsHandle
}

for (const accepted of [[2, 3], [3, 2], [2], [3], []]) {
  test(`close-other-tabs preserves each group record only when all members actually close: ${accepted}`, async () => {
    const service = new RendererTabCloseService()
    const group: TabGroup = { id: 'research', name: 'Research', color: 'blue',
      collapsed: true, createdAt: 1, tabIds: [2, 3] }
    const before = workspaceSnapshot([1, 2, 3], 7, [group])
    const surviving = [1, 2, 3].filter(id => !accepted.includes(id))
    const after = workspaceSnapshot(surviving, 8,
      accepted.length === 2 ? [] : [{ ...group, tabIds: group.tabIds.filter(id => !accepted.includes(id)) }])
    const records: Array<Parameters<RendererTabCloseRuntimeBinding['recordRecentlyClosed']>[0]> = []
    const runtime = binding({
      prepareRecentlyClosed: (tab, tabIndex) => ({ url: tab.url, tabIndex, groupId: group.id }),
      recordRecentlyClosed: request => { records.push(request) },
    })
    runtime.workspaceModel.getLatest = () => before
    runtime.workspaceModel.closeTabs = async () => closeOutcome(before, after, accepted)
    service.bind({}, runtime)
    await service.closeOtherTabs(1)
    assert.equal(records.length, accepted.length)
    assert.equal(records.filter(r => r?.closingGroup).length, accepted.length === 2 ? 2 : 0)
    if (accepted.length === 2) {
      for (const record of records) {
        assert.deepEqual(record?.closingGroup, {
          groupId: 'research', title: 'Research', color: 'blue', collapsed: true,
        })
      }
    }
  })
}

function binding(
  overrides: Partial<RendererTabCloseRuntimeBinding> = {},
): RendererTabCloseRuntimeBinding {
  const before = workspaceSnapshot([1, 2, 3], 7)
  return {
    workspaceModel: {
      adoptCommittedClose: () => null,
      getLatest: () => before,
      closeActiveTab: async () => null,
      closeTabs: async () => null,
      dissolveGroup: () => null,
      markAutoLastTabReplacement: () => {},
      publishCoherent: () => {},
    },
    getNativeRevision: () => 7,
    resolveHandles: (tabIds) => tabIds.map(handle),
    prepareRecentlyClosed: (tab, tabIndex) => ({
      url: tab.url,
      tabIndex,
    }),
    stashRecentlyClosed: () => {},
    recordRecentlyClosed: () => {},
    prepareRecentlyClosedGroup: () => null,
    recordRecentlyClosedGroup: () => {},
    onCommitted: () => {},
    activateRetainedTab: async () => {},
    afterDerivedClose: () => {},
    canAdoptNativeActiveClose: () => true,
    closeWindow: () => {},
    closeWindowOnLastTab: () => false,
    createLastTabReplacement: async () => ({ outcome: 'created', tabId: null }),
    subscribeNativeActiveClose: () => null,
    ...overrides,
  }
}

test('native active-close events fold one compact authoritative acknowledgement before presentation', () => {
  const service = new RendererTabCloseService()
  const owner = {}
  const before = workspaceSnapshot([1, 2, 3], 70)
  const after = {
    ...workspaceSnapshot([1, 3], 71),
    activeTabId: 3,
  }
  const outcome = closeOutcome(before, after, [2])
  const events: string[] = []
  let listener: ((payload: NativeActiveTabCloseCommittedPayload) => void) | null = null
  let cleanupCount = 0

  service.bind(owner, binding({
    workspaceModel: {
      getLatest: () => before,
      closeActiveTab: async () => null,
      closeTabs: async () => null,
      dissolveGroup: () => null,
      markAutoLastTabReplacement: () => {},
      adoptCommittedClose: (closeResult, options) => {
        events.push('adopt')
        assert.deepEqual(closeResult.ids, [1, 3])
        assert.equal(closeResult.activeTabId, 3)
        assert.equal(closeResult.snapshotDeferred, true)
        assert.equal(closeResult.acceptedRevision, 71)
        assert.equal(closeResult.acceptedLayoutRevision, 72)
        assert.deepEqual(options.cause, {
          source: 'radius',
          label: 'main-native-close-shortcut',
        })
        return outcome
      },
      publishCoherent: () => {
        events.push('publish')
      },
    },
    onCommitted: ({ causeLabel, closedTabIds, outcome: committedOutcome }) => {
      events.push('committed')
      assert.equal(causeLabel, 'main-native-close-shortcut')
      assert.deepEqual(closedTabIds, [2])
      assert.equal(committedOutcome, outcome)
    },
    onNativeActiveCloseCommitted: (payload, committedOutcome) => {
      events.push('native-callback')
      assert.equal(payload.request.tabId, 2)
      assert.equal(committedOutcome, outcome)
    },
    subscribeNativeActiveClose: (nextListener) => {
      listener = nextListener
      return () => {
        cleanupCount += 1
      }
    },
  }))

  assert.ok(listener)
  listener({
    request: {
      tabId: 2,
      activateTabId: 3,
      causeJson: '{"source":"radius"}',
    },
    result: {
      closed: true,
      activeTabId: 3,
      revision: 71,
      layoutRevision: 72,
      serviceTotalMs: 4,
      restoreRegistrationMs: 1,
      nativeMutationMs: 2,
      ackStateMs: 1,
    },
  })
  assert.deepEqual(events, ['adopt', 'publish', 'committed', 'native-callback'])

  listener({
    request: {
      tabId: 2,
      activateTabId: 99,
      causeJson: '{"source":"radius"}',
    },
    result: {
      closed: true,
      activeTabId: 99,
      revision: 72,
      layoutRevision: 73,
    },
  })
  assert.deepEqual(events, ['adopt', 'publish', 'committed', 'native-callback'])
  assert.equal(service.release(owner), true)
  assert.equal(cleanupCount, 1)
})

test('batch close uses authoritative order, fences the revision, and records only accepted closes', async () => {
  const service = new RendererTabCloseService()
  const owner = {}
  const before = workspaceSnapshot([11, 22, 33], 14)
  const after = workspaceSnapshot([11, 33], 15)
  const outcome = closeOutcome(before, after, [22])
  const events: string[] = []
  const closeCalls: Array<{
    tabIds: readonly number[]
    options: Parameters<RendererTabCloseRuntimeBinding['workspaceModel']['closeTabs']>[1]
  }> = []
  const recorded: number[] = []
  const committed: number[][] = []

  service.bind(owner, binding({
    workspaceModel: {
      getLatest: () => before,
      closeTabs: async (tabIds, options) => {
        events.push('close')
        closeCalls.push({ tabIds, options })
        return outcome
      },
    },
    getNativeRevision: () => 14,
    prepareRecentlyClosed: (tab, tabIndex) => {
      events.push(`prepare:${tab.id}:${tabIndex}`)
      return { url: tab.url, tabIndex, title: `Tab ${tab.id}` }
    },
    stashRecentlyClosed: (tab) => events.push(`stash:${tab.id}`),
    recordRecentlyClosed: (request) => {
      if (request) recorded.push(request.tabIndex)
    },
    onCommitted: ({ closedTabIds }) => committed.push([...closedTabIds]),
  }))

  const result = await service.closeTabs([33, 22, 22, 404], {
    causeLabel: 'native.close-selected',
  })

  assert.equal(result, outcome.closeResult)
  assert.deepEqual(closeCalls, [{
    tabIds: [22, 33],
    options: {
      cause: { source: 'radius', label: 'native.close-selected' },
      expectedRevision: 14,
    },
  }])
  assert.deepEqual(events, [
    'prepare:22:1',
    'stash:22',
    'prepare:33:2',
    'stash:33',
    'close',
  ])
  assert.deepEqual(recorded, [1])
  assert.deepEqual(committed, [[22]])
  assert.equal(service.isClosing(22), false)
  assert.equal(service.isClosing(33), false)
})

test('placeholder cancellation carries its original pane through the native close service', async () => {
  const service = new RendererTabCloseService()
  const before = workspaceSnapshot([1, 2, 3], 20)
  const after = { ...workspaceSnapshot([1, 2], 21), activeTabId: 2 }
  const outcome = closeOutcome(before, after, [3])
  const calls: unknown[] = []
  service.bind({}, binding({
    workspaceModel: {
      ...binding().workspaceModel,
      getLatest: () => before,
      closeTabs: async (ids, options) => { calls.push({ ids, options }); return outcome },
    },
  }))
  assert.equal(await service.closeTabs([3], {
    causeLabel: 'native-shell.cancel-split-placeholder', expectedRevision: 20, nextActiveTabId: 2,
  }), outcome.closeResult)
  assert.deepEqual(calls, [{
    ids: [3], options: { cause: { source: 'radius', label: 'native-shell.cancel-split-placeholder' },
      expectedRevision: 20, nextActiveTabId: 2 },
  }])
})

test('layout-fenced close does not add a conflicting global revision fence', async () => {
  const service = new RendererTabCloseService()
  const owner = {}
  const before = workspaceSnapshot([11, 22], 42)
  const after = workspaceSnapshot([11], 47)
  const outcome = closeOutcome(before, after, [22])
  const closeCalls: Array<{
    tabIds: readonly number[]
    options: Parameters<RendererTabCloseRuntimeBinding['workspaceModel']['closeTabs']>[1]
  }> = []

  service.bind(owner, binding({
    workspaceModel: {
      getLatest: () => before,
      closeTabs: async (tabIds, options) => {
        closeCalls.push({ tabIds, options })
        return outcome
      },
    },
    getNativeRevision: () => {
      throw new Error('layout-fenced close must not read the renderer revision')
    },
  }))

  assert.equal(await service.closeTab(22, {
    causeLabel: 'runtime.close-split-cell',
    expectedLayoutRevision: 26,
  }), true)
  assert.deepEqual(closeCalls, [{
    tabIds: [22],
    options: {
      cause: { source: 'radius', label: 'runtime.close-split-cell' },
      expectedLayoutRevision: 26,
    },
  }])
})

test('overlapping close commands are deduplicated until the native transaction settles', async () => {
  const service = new RendererTabCloseService()
  const owner = {}
  const before = workspaceSnapshot([1, 2], 4)
  const after = workspaceSnapshot([1], 5)
  const outcome = closeOutcome(before, after, [2])
  const deduplicated: number[][] = []
  let finishClose: ((outcome: WorkspaceCloseOutcome) => void) | null = null
  let nativeCloseCount = 0

  service.bind(owner, binding({
    workspaceModel: {
      getLatest: () => before,
      closeTabs: async () => {
        nativeCloseCount += 1
        return new Promise<WorkspaceCloseOutcome>((resolve) => {
          finishClose = resolve
        })
      },
    },
    onDeduplicated: (tabIds) => deduplicated.push([...tabIds]),
  }))

  const firstClose = service.closeTabs([2])
  assert.equal(service.isClosing(2), true)
  assert.equal(await service.closeTabs([2]), null)
  assert.deepEqual(deduplicated, [[2]])
  assert.equal(nativeCloseCount, 1)

  assert.ok(finishClose)
  finishClose(outcome)
  assert.equal(await firstClose, outcome.closeResult)
  assert.equal(service.isClosing(2), false)
})

test('derived close commands select tabs from workspace order and retain the semantic anchor', async () => {
  const service = new RendererTabCloseService()
  const owner = {}
  let latest = workspaceSnapshot([10, 20, 30, 40], 9)
  const closedBatches: number[][] = []
  const expectedRevisions: number[] = []
  const activated: number[] = []
  let cleanupCount = 0

  service.bind(owner, binding({
    workspaceModel: {
      getLatest: () => latest,
      closeTabs: async (tabIds, options) => {
        const before = latest
        const closed = [...tabIds]
        latest = workspaceSnapshot(
          before.orderedTabIds.filter((tabId) => !closed.includes(tabId)),
          before.nativeRevision + 1,
        )
        closedBatches.push(closed)
        expectedRevisions.push(options.expectedRevision ?? -1)
        return closeOutcome(before, latest, closed)
      },
    },
    getNativeRevision: () => latest.nativeRevision,
    activateRetainedTab: async (tabId) => {
      activated.push(tabId)
    },
    afterDerivedClose: () => {
      cleanupCount += 1
    },
  }))

  await service.closeTabsToRight(20)
  assert.deepEqual(closedBatches, [[30, 40]])
  assert.deepEqual(expectedRevisions, [9])
  assert.deepEqual(activated, [20])
  assert.equal(cleanupCount, 1)

  latest = workspaceSnapshot([10, 20, 30, 40], 20)
  await service.closeTabsOutsideGroup([20, 30])
  assert.deepEqual(closedBatches[1], [10, 40])
  assert.equal(expectedRevisions[1], 20)
  assert.equal(activated[1], 20)

  latest = workspaceSnapshot([10, 20, 30, 40], 30)
  await service.closeTabsToRightOfGroup([20, 30])
  assert.deepEqual(closedBatches[2], [40])
  assert.equal(expectedRevisions[2], 30)
  assert.equal(activated[2], 20)

  latest = workspaceSnapshot([10, 20, 30], 40)
  await service.closeOtherTabs(20)
  assert.deepEqual(closedBatches[3], [10, 30])
  assert.equal(expectedRevisions[3], 40)
  assert.equal(activated[3], 20)
  assert.equal(cleanupCount, 4)
})

test('stale runtime owners cannot publish presentation after an in-flight close', async () => {
  const service = new RendererTabCloseService()
  const oldOwner = {}
  const currentOwner = {}
  const before = workspaceSnapshot([1, 2], 2)
  const after = workspaceSnapshot([1], 3)
  const outcome = closeOutcome(before, after, [2])
  let finishClose: ((outcome: WorkspaceCloseOutcome) => void) | null = null
  let oldCommitCount = 0
  let currentCommitCount = 0

  service.bind(oldOwner, binding({
    workspaceModel: {
      getLatest: () => before,
      closeTabs: async () => new Promise<WorkspaceCloseOutcome>((resolve) => {
        finishClose = resolve
      }),
    },
    onCommitted: () => {
      oldCommitCount += 1
    },
  }))
  const close = service.closeTabs([2])

  service.bind(currentOwner, binding({
    onCommitted: () => {
      currentCommitCount += 1
    },
  }))
  assert.ok(finishClose)
  finishClose(outcome)
  await close

  assert.equal(oldCommitCount, 0)
  assert.equal(currentCommitCount, 0)
  assert.equal(service.release(oldOwner), false)
  assert.equal(service.release(currentOwner), true)
})

test('same-owner rebinds adopt the newest presentation callback during a close', async () => {
  const service = new RendererTabCloseService()
  const owner = {}
  const before = workspaceSnapshot([1, 2], 8)
  const after = workspaceSnapshot([1], 9)
  const outcome = closeOutcome(before, after, [2])
  let finishClose: ((outcome: WorkspaceCloseOutcome) => void) | null = null
  let oldCommitCount = 0
  let currentCommitCount = 0

  service.bind(owner, binding({
    workspaceModel: {
      getLatest: () => before,
      closeTabs: async () => new Promise<WorkspaceCloseOutcome>((resolve) => {
        finishClose = resolve
      }),
    },
    onCommitted: () => {
      oldCommitCount += 1
    },
  }))
  const close = service.closeTabs([2])

  service.bind(owner, binding({
    onCommitted: () => {
      currentCommitCount += 1
    },
  }))
  assert.ok(finishClose)
  finishClose(outcome)
  await close

  assert.equal(oldCommitCount, 0)
  assert.equal(currentCommitCount, 1)
})

test('whole-group close records one group and removes a retained empty project record', async () => {
  const service = new RendererTabCloseService()
  const owner = {}
  const group: TabGroup = {
    id: 'project-group',
    name: 'Project',
    tabIds: [2, 3],
    collapsed: false,
    createdAt: 1,
    kind: 'project',
    managed: true,
    projectId: 'project-1',
  }
  const before = workspaceSnapshot([1, 2, 3], 10, [group])
  const afterClose = workspaceSnapshot([1], 11, [{ ...group, tabIds: [] }])
  const afterDissolve = workspaceSnapshot([1], 11, [])
  let latest = before
  const closeCalls: unknown[][] = []
  const stashed: number[] = []
  const recordedGroups: string[] = []
  const recordedTabs: number[] = []
  const committedGroups: string[][] = []
  let dissolveCount = 0
  let cleanupCount = 0
  let closeWindowCount = 0

  service.bind(owner, binding({
    workspaceModel: {
      getLatest: () => latest,
      closeTabs: async (tabIds, options) => {
        closeCalls.push([tabIds, options])
        latest = afterClose
        return closeOutcome(before, afterClose, [2, 3])
      },
      dissolveGroup: (groupId) => {
        assert.equal(groupId, group.id)
        dissolveCount += 1
        latest = afterDissolve
        return { groups: [] }
      },
    },
    getNativeRevision: () => 10,
    prepareRecentlyClosedGroup: (candidate, handles, orderedTabIds) => ({
      groupId: candidate.id,
      title: candidate.name,
      tabs: handles.map((tab) => ({
        url: tab.url,
        tabIndex: orderedTabIds.indexOf(tab.id),
        groupId: candidate.id,
      })),
    }),
    stashRecentlyClosed: (tab) => stashed.push(tab.id),
    recordRecentlyClosed: (request) => {
      if (request?.tabIndex !== undefined) recordedTabs.push(request.tabIndex)
    },
    recordRecentlyClosedGroup: (request) => recordedGroups.push(request.groupId),
    onCommitted: ({ outcome }) => committedGroups.push(
      outcome.snapshot.groups.map((candidate) => candidate.id),
    ),
    afterDerivedClose: () => {
      cleanupCount += 1
    },
    closeWindow: () => {
      closeWindowCount += 1
    },
  }))

  await service.deleteTabGroup(group.id)

  assert.deepEqual(closeCalls, [[
    [2, 3],
    {
      cause: { source: 'radius', label: 'runtime.delete-tab-group.close-tabs' },
      expectedRevision: 10,
    },
  ]])
  assert.deepEqual(stashed, [2, 3])
  assert.deepEqual(recordedGroups, [group.id])
  assert.deepEqual(recordedTabs, [])
  assert.deepEqual(committedGroups, [[]])
  assert.equal(dissolveCount, 1)
  assert.equal(cleanupCount, 1)
  assert.equal(closeWindowCount, 0)
})

test('partial group close keeps the group and records only tabs Electron closed', async () => {
  const service = new RendererTabCloseService()
  const owner = {}
  const group: TabGroup = {
    id: 'group-1',
    name: 'Group',
    tabIds: [2, 3],
    collapsed: false,
    createdAt: 1,
  }
  const before = workspaceSnapshot([1, 2, 3], 20, [group])
  const after = workspaceSnapshot([1, 3], 21, [{ ...group, tabIds: [3] }])
  const recordedGroups: string[] = []
  const recordedTabs: number[] = []
  const commitLabels: string[] = []
  let dissolveCount = 0

  service.bind(owner, binding({
    workspaceModel: {
      getLatest: () => before,
      closeTabs: async () => closeOutcome(before, after, [2]),
      dissolveGroup: () => {
        dissolveCount += 1
        return { groups: [] }
      },
    },
    prepareRecentlyClosedGroup: (candidate, handles, orderedTabIds) => ({
      groupId: candidate.id,
      title: candidate.name,
      tabs: handles.map((tab) => ({
        url: tab.url,
        tabIndex: orderedTabIds.indexOf(tab.id),
        groupId: candidate.id,
      })),
    }),
    recordRecentlyClosed: (request) => {
      if (request?.tabIndex !== undefined) recordedTabs.push(request.tabIndex)
    },
    recordRecentlyClosedGroup: (request) => recordedGroups.push(request.groupId),
    onCommitted: ({ causeLabel }) => commitLabels.push(causeLabel),
  }))

  await service.deleteTabGroup(group.id)

  assert.equal(dissolveCount, 0)
  assert.deepEqual(recordedGroups, [])
  assert.deepEqual(recordedTabs, [1])
  assert.deepEqual(commitLabels, ['runtime.delete-tab-group.partial'])
})

test('an explicit legacy replacement policy preserves beforeunload restore semantics', async () => {
  const service = new RendererTabCloseService()
  const owner = {}
  const before = workspaceSnapshot([7], 31)
  const after = workspaceSnapshot([], 32)
  const outcome = closeOutcome(before, after, [7], 'replace')
  const phases: string[] = []
  const stashed: number[] = []
  const recorded: number[] = []
  const marked: number[] = []
  const committed: number[][] = []
  const replacementEvents: unknown[] = []
  let cleanupCount = 0
  let closeWindowCount = 0

  service.bind(owner, binding({
    workspaceModel: {
      getLatest: () => before,
      closeTabs: async () => null,
      dissolveGroup: () => null,
      markAutoLastTabReplacement: (tabId) => marked.push(tabId),
      closeActiveTab: async (options) => {
        phases.push('request')
        assert.equal(options.activeTabId, 7)
        assert.equal(options.expectedRevision, 31)
        assert.equal(options.closeWindowOnLastTab, false)
        assert.deepEqual(options.beforeClose?.(7, {
          orderedTabIds: [7],
          tabIndex: 0,
          phase: 'initial',
        }), { restoreToken: 'restore-7' })
        assert.deepEqual(options.beforeClose?.(7, {
          orderedTabIds: [7],
          tabIndex: 0,
          phase: 'beforeunload-retry',
        }), { restoreToken: 'restore-7' })
        return outcome
      },
    },
    getNativeRevision: () => 31,
    prepareRecentlyClosed: (tab, tabIndex) => ({
      url: tab.url,
      tabIndex,
      restoreToken: 'restore-7',
    }),
    stashRecentlyClosed: (tab) => stashed.push(tab.id),
    recordRecentlyClosed: (request) => {
      if (request?.tabIndex !== undefined) recorded.push(request.tabIndex)
    },
    onCommitted: ({ closedTabIds }) => committed.push([...closedTabIds]),
    afterDerivedClose: () => {
      cleanupCount += 1
    },
    closeWindow: () => {
      closeWindowCount += 1
    },
    closeWindowOnLastTab: () => false,
    createLastTabReplacement: async () => ({ outcome: 'created', tabId: 8 }),
    onLastTabReplacement: (event) => replacementEvents.push(event),
  }))

  assert.equal(await service.closeTab(7), true)
  assert.deepEqual(phases, ['request'])
  assert.deepEqual(stashed, [7])
  assert.deepEqual(recorded, [0])
  assert.deepEqual(committed, [[7]])
  assert.deepEqual(marked, [8])
  assert.deepEqual(replacementEvents, [{
    replacement: { outcome: 'created', tabId: 8 },
    sourceTabId: 7,
  }])
  assert.equal(cleanupCount, 1)
  assert.equal(closeWindowCount, 0)
})

test('active close preserves the fast-path revision contract and reports beforeunload phases', async () => {
  const service = new RendererTabCloseService()
  const owner = {}
  const before = workspaceSnapshot([1, 2, 3], 50)
  const after = workspaceSnapshot([1, 3], 51)
  const outcome = closeOutcome(before, after, [2])
  const beforeClosePhases: string[] = []
  const accepted: number[][] = []
  const recorded: Array<{ active?: boolean; restoreToken?: string }> = []

  service.bind(owner, binding({
    workspaceModel: {
      getLatest: () => before,
      closeTabs: async () => null,
      dissolveGroup: () => null,
      markAutoLastTabReplacement: () => {},
      closeActiveTab: async (options) => {
        assert.equal(options.expectedRevision, undefined)
        assert.deepEqual(options.cause, {
          source: 'radius',
          label: 'runtime.close-active-tab',
          operationId: 'trace-1',
        })
        options.beforeClose?.(2, {
          orderedTabIds: before.orderedTabIds,
          tabIndex: 1,
          phase: 'initial',
        })
        return outcome
      },
    },
    prepareRecentlyClosed: (tab, tabIndex) => ({
      url: tab.url,
      tabIndex,
      restoreToken: 'restore-active',
    }),
    recordRecentlyClosed: (request) => {
      if (request) recorded.push(request)
    },
  }))

  const result = await service.closeActiveTab({
    activeTabId: 2,
    operationId: 'trace-1',
    onAccepted: (acceptedOutcome) => accepted.push([...acceptedOutcome.closedTabIds]),
    onBeforeClose: ({ phase }) => beforeClosePhases.push(phase),
  })

  assert.equal(result.status, 'closed')
  assert.equal(result.outcome, outcome)
  assert.deepEqual(beforeClosePhases, ['initial'])
  assert.deepEqual(accepted, [[2]])
  assert.deepEqual(recorded, [{
    active: true,
    restoreToken: 'restore-active',
    tabIndex: 1,
    url: 'https://example.com/2',
  }])
})

test('last-tab close closes the window only after Electron accepts the close', async () => {
  const service = new RendererTabCloseService()
  const owner = {}
  const before = workspaceSnapshot([9], 41)
  const closed = closeOutcome(before, workspaceSnapshot([], 42), [9], 'close-window')
  const blocked = closeOutcome(before, before, [], 'close-window')
  let outcome = blocked
  let closeWindowCount = 0
  let recordCount = 0

  service.bind(owner, binding({
    workspaceModel: {
      getLatest: () => before,
      closeTabs: async () => null,
      dissolveGroup: () => null,
      markAutoLastTabReplacement: () => {},
      closeActiveTab: async () => outcome,
    },
    closeWindowOnLastTab: () => true,
    closeWindow: () => {
      closeWindowCount += 1
    },
    recordRecentlyClosed: () => {
      recordCount += 1
    },
  }))

  assert.equal(await service.closeTab(9), false)
  assert.equal(closeWindowCount, 0)
  assert.equal(recordCount, 0)

  outcome = closed
  assert.equal(await service.closeTab(9), true)
  assert.equal(closeWindowCount, 1)
  assert.equal(recordCount, 1)
})

for (const transientWindow of [false, true]) {
  test(`${transientWindow ? 'popup' : 'page-requested'} close does not stash a live browsing context`, async () => {
    const service = new RendererTabCloseService()
    const runtime = binding()
    const before = workspaceSnapshot(transientWindow ? [2] : [1, 2], 7)
    runtime.workspaceModel.getLatest = () => before
    runtime.closeWindowOnLastTab = () => transientWindow
    runtime.prepareRecentlyClosed = () => assert.fail('must not prepare a restore token')
    runtime.stashRecentlyClosed = () => assert.fail('must not retain the live WebContents')
    runtime.workspaceModel.closeTabs = async () => closeOutcome(before, workspaceSnapshot([1], 8), [2])
    runtime.workspaceModel.closeActiveTab = async (options) => {
      for (const phase of ['initial', 'beforeunload-retry'] as const) {
        assert.equal(options?.beforeClose?.(2, { phase, tabIndex: 0, orderedTabIds: [2] }), undefined)
      }
      return closeOutcome(before, workspaceSnapshot([], 8), [2], 'close-window')
    }
    service.bind({}, runtime)
    assert.equal(await service.closeTab(2, transientWindow ? {} : { recordRecentlyClosed: false }), true)
  })
}


for (const tabIds of [[1, 2], [2]]) {
  test(`native close retains cancellation with ${tabIds.length} open tabs`, async () => {
    const service = new RendererTabCloseService()
    const runtime = binding()
    const before = workspaceSnapshot(tabIds)
    const outcome = closeOutcome(before, before, [])
    outcome.closeResult.blockedTabIds = [2]
    outcome.closeResult.results = { 2: { closed: false, reason: 'beforeunload-cancelled' } }
    runtime.workspaceModel.getLatest = () => before
    runtime.workspaceModel.closeTabs = async () => outcome
    runtime.workspaceModel.closeActiveTab = async () => outcome
    service.bind({}, runtime)
    assert.deepEqual(await service.requestCloseTab(2), { closed: false, reason: 'beforeunload-cancelled' })
    assert.equal(await service.closeTab(2), false)
    assert.equal(service.isClosing(2), false)
  })
}
