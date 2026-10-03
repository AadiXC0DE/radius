import assert from 'node:assert/strict'
import test from 'node:test'

import type { BrowserShellPersistedNavigationHistory } from '../../src/shared/tabs/tab-session.ts'
import type { BrowserTabDisplayMetadata } from '../../src/renderer/features/tabs/lib/browser-tab-display-metadata.ts'
import {
  createInitialBrowserState,
  RendererBrowserPresentationStore,
} from '../../src/renderer/features/tabs/runtime/renderer-browser-presentation-store.ts'
import {
  RendererBrowserPresentationService,
} from '../../src/renderer/features/tabs/runtime/renderer-browser-presentation-service.ts'
import type {
  TabManagerSnapshot,
  WebContentsHandle,
  WebContentsObservedState,
} from '../../src/renderer/features/tabs/runtime/tab-manager.ts'
import {
  EMPTY_WORKSPACE_SNAPSHOT,
  type WorkspaceSnapshot,
} from '../../src/renderer/features/tabs/workspace/tab-workspace-model.ts'

type Listener = () => void

type ScheduledTask = {
  callback: () => void
  cancelled: boolean
  delayMs?: number
}

class FakeScheduler {
  readonly frames: ScheduledTask[] = []
  readonly delays: ScheduledTask[] = []

  readonly frame = (callback: () => void): (() => void) => {
    const task = { callback, cancelled: false }
    this.frames.push(task)
    return () => { task.cancelled = true }
  }

  readonly delay = (callback: () => void, delayMs: number): (() => void) => {
    const task = { callback, cancelled: false, delayMs }
    this.delays.push(task)
    return () => { task.cancelled = true }
  }

  runNextFrame(): boolean {
    const task = this.frames.shift()
    if (!task) return false
    if (!task.cancelled) task.callback()
    return !task.cancelled
  }

  runNextDelay(): boolean {
    const task = this.delays.shift()
    if (!task) return false
    if (!task.cancelled) task.callback()
    return !task.cancelled
  }
}

class FakeManager {
  private readonly listeners = new Set<Listener>()
  private snapshot: TabManagerSnapshot
  subscribeCount = 0
  unsubscribeCount = 0

  constructor(snapshot: TabManagerSnapshot) {
    this.snapshot = snapshot
  }

  readonly getSnapshot = (): TabManagerSnapshot => this.snapshot
  readonly list = (): readonly WebContentsHandle[] => this.snapshot.tabs
  readonly observedState = (handle: WebContentsHandle): WebContentsObservedState | undefined => (
    this.snapshot.observedStates.get(handle)
  )
  readonly subscribe = (listener: Listener): (() => void) => {
    this.subscribeCount += 1
    this.listeners.add(listener)
    return () => {
      if (this.listeners.delete(listener)) this.unsubscribeCount += 1
    }
  }

  publish(snapshot: TabManagerSnapshot): void {
    this.snapshot = snapshot
    for (const listener of [...this.listeners]) listener()
  }
}

class FakeWorkspace {
  private readonly listeners = new Set<Listener>()
  private snapshot: WorkspaceSnapshot
  subscribeCount = 0
  unsubscribeCount = 0

  constructor(snapshot: WorkspaceSnapshot) {
    this.snapshot = snapshot
  }

  readonly getLatest = (): WorkspaceSnapshot => this.snapshot
  readonly subscribe = (listener: Listener): (() => void) => {
    this.subscribeCount += 1
    this.listeners.add(listener)
    return () => {
      if (this.listeners.delete(listener)) this.unsubscribeCount += 1
    }
  }

  publish(snapshot: WorkspaceSnapshot): void {
    this.snapshot = snapshot
    for (const listener of [...this.listeners]) listener()
  }
}

class FakeDisplayMetadataStore {
  private readonly listeners = new Set<Listener>()
  readonly values = new Map<number, BrowserTabDisplayMetadata>()
  readonly pruneCalls: number[][] = []
  subscribeCount = 0
  unsubscribeCount = 0

  readonly get = (tabId: number): BrowserTabDisplayMetadata | undefined => this.values.get(tabId)
  readonly prune = (liveTabIds: ReadonlySet<number>): boolean => {
    this.pruneCalls.push([...liveTabIds])
    let changed = false
    for (const tabId of [...this.values.keys()]) {
      if (liveTabIds.has(tabId)) continue
      this.values.delete(tabId)
      changed = true
    }
    return changed
  }
  readonly subscribe = (listener: Listener): (() => void) => {
    this.subscribeCount += 1
    this.listeners.add(listener)
    return () => {
      if (this.listeners.delete(listener)) this.unsubscribeCount += 1
    }
  }

  publish(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

function handle(tabId: number): WebContentsHandle {
  return { id: tabId, isDestroyed: false } as WebContentsHandle
}

function observedState(
  tabId: number,
  overrides: Partial<WebContentsObservedState> = {},
): WebContentsObservedState {
  return {
    url: `https://example.com/${tabId}`,
    title: `Tab ${tabId}`,
    loading: false,
    loadProgress: 1,
    canGoBack: false,
    canGoForward: false,
    devToolsOpened: false,
    browserTabId: tabId,
    openerTabId: -1,
    browserWindowId: 1,
    pinned: false,
    highlighted: false,
    groupId: -1,
    frozen: false,
    discarded: false,
    needsAttention: false,
    autoDiscardable: true,
    audible: false,
    muted: false,
    mediaCapture: {},
    materialized: true,
    favicons: [],
    ...overrides,
  }
}

function managerSnapshot(
  entries: readonly {
    handle: WebContentsHandle
    state: WebContentsObservedState
  }[],
): TabManagerSnapshot {
  return {
    tabs: entries.map((entry) => entry.handle),
    observedStates: new Map(entries.map((entry) => [entry.handle, entry.state])),
  }
}

function workspaceSnapshot(
  displayTabIds: readonly number[],
  activeTabId: number | null,
  statesById: ReadonlyMap<number, WebContentsObservedState>,
): WorkspaceSnapshot {
  return {
    ...EMPTY_WORKSPACE_SNAPSHOT,
    workspaceRevision: 1,
    nativeRevision: 1,
    nativeLayoutRevision: 1,
    orderedTabIds: [...displayTabIds],
    displayTabIds: [...displayTabIds],
    statesById,
    activeTabId,
  }
}

function createHarness(options: {
  compatibilityEnabled?: boolean
  entries?: readonly { handle: WebContentsHandle; state: WebContentsObservedState }[]
  workspace?: WorkspaceSnapshot
} = {}) {
  const entries = options.entries ?? []
  const manager = new FakeManager(managerSnapshot(entries))
  const workspace = new FakeWorkspace(options.workspace ?? workspaceSnapshot(
    entries.map((entry) => entry.handle.id),
    entries[0]?.handle.id ?? null,
    new Map(entries.map((entry) => [entry.handle.id, entry.state])),
  ))
  const displayMetadata = new FakeDisplayMetadataStore()
  const scheduler = new FakeScheduler()
  const diffPrunes: number[][] = []
  const thumbnailPrunes: number[][] = []
  const previewPrunes: number[][] = []
  const service = new RendererBrowserPresentationService(
    displayMetadata,
    (ids) => { diffPrunes.push([...ids]) },
    (ids) => { thumbnailPrunes.push([...ids]) },
    (ids) => { previewPrunes.push([...ids]) },
    scheduler,
  )
  const presentationStore = new RendererBrowserPresentationStore()
  let acceptedProjection = {
    ids: [...workspace.getLatest().orderedTabIds],
    revision: workspace.getLatest().nativeRevision,
  }

  return {
    bind(owner: object, logSelectionDebug?: (event: string, detail?: Record<string, unknown>) => void) {
      const presentation = presentationStore.claim(
        owner,
        createInitialBrowserState('radius://newtab'),
      )
      service.bind(owner, {
        acceptNativeWindowSnapshot: () => true,
        compatibilityEnabled: options.compatibilityEnabled ?? true,
        logSelectionDebug,
        manager,
        presentation,
        readAcceptedProjection: () => acceptedProjection,
        workspaceModel: workspace,
      })
      return presentation
    },
    diffPrunes,
    displayMetadata,
    manager,
    presentationStore,
    previewPrunes,
    scheduler,
    service,
    setAcceptedProjection(ids: readonly number[], revision: number) {
      acceptedProjection = { ids: [...ids], revision }
    },
    thumbnailPrunes,
    workspace,
  }
}

test('browser presentation service schedules background manager changes later and active changes on a frame', () => {
  const activeHandle = handle(1)
  const backgroundHandle = handle(2)
  const activeState = observedState(1, { highlighted: true })
  const backgroundState = observedState(2)
  const harness = createHarness({
    entries: [
      { handle: activeHandle, state: activeState },
      { handle: backgroundHandle, state: backgroundState },
    ],
  })
  const decisions: boolean[] = []
  const owner = {}
  const presentation = harness.bind(owner, (event, detail) => {
    if (event === 'managerSnapshot.service') decisions.push(detail?.syncImmediately === true)
  })

  assert.equal(harness.scheduler.frames.length, 1)
  assert.equal(harness.scheduler.delays.length, 0)
  assert.equal(harness.scheduler.runNextFrame(), true)
  assert.deepEqual(decisions, [true])

  const updatedBackgroundState = observedState(2, { title: 'Background updated' })
  harness.manager.publish(managerSnapshot([
    { handle: activeHandle, state: activeState },
    { handle: backgroundHandle, state: updatedBackgroundState },
  ]))
  assert.deepEqual(decisions, [true, false])
  assert.equal(harness.scheduler.frames.length, 0)
  assert.equal(harness.scheduler.delays.length, 1)
  assert.equal(harness.scheduler.delays[0]?.delayMs, 250)
  assert.equal(presentation.getSnapshot().tabs[1]?.title, 'Tab 2')

  assert.equal(harness.scheduler.runNextDelay(), true)
  assert.equal(presentation.getSnapshot().tabs[1]?.title, 'Background updated')

  const updatedActiveState = observedState(1, {
    highlighted: true,
    title: 'Active updated',
  })
  harness.manager.publish(managerSnapshot([
    { handle: activeHandle, state: updatedActiveState },
    { handle: backgroundHandle, state: updatedBackgroundState },
  ]))
  assert.deepEqual(decisions, [true, false, true])
  assert.equal(harness.scheduler.frames.length, 1)
  assert.equal(harness.scheduler.runNextFrame(), true)
  assert.equal(presentation.getSnapshot().tabs[0]?.title, 'Active updated')
})

test('browser presentation service reacts to workspace and display metadata subscriptions', () => {
  const firstHandle = handle(1)
  const secondHandle = handle(2)
  const firstState = observedState(1, { highlighted: true })
  const secondState = observedState(2)
  const statesById = new Map<number, WebContentsObservedState>([
    [1, firstState],
    [2, secondState],
  ])
  const harness = createHarness({
    entries: [
      { handle: firstHandle, state: firstState },
      { handle: secondHandle, state: secondState },
    ],
    workspace: workspaceSnapshot([1, 2], 1, statesById),
  })
  const owner = {}
  const presentation = harness.bind(owner)
  harness.scheduler.runNextFrame()

  harness.workspace.publish({
    ...harness.workspace.getLatest(),
    workspaceRevision: 2,
    displayTabIds: [2, 1],
    activeTabId: 2,
  })
  assert.equal(harness.scheduler.frames.length, 1)
  harness.scheduler.runNextFrame()
  assert.deepEqual(presentation.getSnapshot().tabs.map((tab) => tab.tabId), [2, 1])

  harness.displayMetadata.values.set(2, {
    displayTitle: 'Metadata title',
    displayTitleSource: 'diff',
  })
  harness.displayMetadata.publish()
  assert.equal(harness.scheduler.frames.length, 1)
  harness.scheduler.runNextFrame()
  assert.equal(presentation.getSnapshot().tabs[0]?.displayTitle, 'Metadata title')
})

test('native mode prunes authoritative caches without running the legacy projection', () => {
  const activeHandle = handle(1)
  const activeState = observedState(1, { highlighted: true })
  const harness = createHarness({
    compatibilityEnabled: false,
    entries: [{ handle: activeHandle, state: activeState }],
  })
  const owner = {}
  const presentation = harness.bind(owner)

  assert.equal(harness.manager.subscribeCount, 0)
  assert.equal(harness.workspace.subscribeCount, 1)
  assert.equal(harness.displayMetadata.subscribeCount, 0)
  assert.equal(harness.scheduler.frames.length, 0)
  assert.deepEqual(presentation.getSnapshot().tabs, [])
  assert.deepEqual(harness.displayMetadata.pruneCalls, [[1]])
  assert.equal(harness.service.refresh(owner), null)
  assert.equal(harness.service.schedule(owner, 0, { reason: 'native-mode' }), false)

  harness.workspace.publish({
    ...harness.workspace.getLatest(),
    workspaceRevision: 2,
    displayTabIds: [],
    orderedTabIds: [],
    activeTabId: null,
  })
  assert.deepEqual(harness.displayMetadata.pruneCalls.at(-1), [])
  assert.deepEqual(harness.diffPrunes.at(-1), [])
  assert.deepEqual(harness.thumbnailPrunes.at(-1), [])
  assert.deepEqual(harness.previewPrunes.at(-1), [])
})

test('browser presentation service prunes every tab-scoped cache from projected live ids', () => {
  const firstHandle = handle(1)
  const secondHandle = handle(2)
  const firstState = observedState(1, { highlighted: true })
  const secondState = observedState(2)
  const harness = createHarness({
    entries: [
      { handle: firstHandle, state: firstState },
      { handle: secondHandle, state: secondState },
    ],
    workspace: workspaceSnapshot(
      [1, 3],
      1,
      new Map([[1, firstState]]),
    ),
  })
  const owner = {}
  harness.displayMetadata.values.set(1, { displayTitle: 'Retained' })
  harness.displayMetadata.values.set(2, { displayTitle: 'Pruned' })
  harness.bind(owner)

  const retainedHistory: BrowserShellPersistedNavigationHistory = {
    activeIndex: 0,
    entries: [{ title: 'One', url: 'https://example.com/1' }],
  }
  const prunedHistory: BrowserShellPersistedNavigationHistory = {
    activeIndex: 0,
    entries: [{ title: 'Two', url: 'https://example.com/2' }],
  }
  assert.equal(harness.service.setNavigationHistory(owner, 1, retainedHistory), true)
  assert.equal(harness.service.setNavigationHistory(owner, 2, prunedHistory), true)

  harness.scheduler.runNextFrame()

  assert.deepEqual(harness.displayMetadata.pruneCalls.at(-1), [1])
  assert.deepEqual(harness.diffPrunes.at(-1), [1])
  assert.deepEqual(harness.thumbnailPrunes.at(-1), [1])
  assert.deepEqual(harness.previewPrunes.at(-1), [1])
  assert.equal(harness.displayMetadata.values.has(2), false)
  assert.strictEqual(harness.service.getNavigationHistory(owner, 1), retainedHistory)
  assert.equal(harness.service.getNavigationHistory(owner, 2), undefined)
})

test('browser presentation service scopes navigation history and scheduled work to the current owner', () => {
  const firstHandle = handle(1)
  const firstState = observedState(1, { highlighted: true })
  const harness = createHarness({ entries: [{ handle: firstHandle, state: firstState }] })
  const firstOwner = {}
  const secondOwner = {}
  const firstPresentation = harness.bind(firstOwner)
  const staleFrame = harness.scheduler.frames[0]
  const history: BrowserShellPersistedNavigationHistory = {
    activeIndex: 0,
    entries: [{ title: 'One', url: 'https://example.com/1' }],
  }
  assert.equal(harness.service.setNavigationHistory(firstOwner, 1, history), true)
  assert.strictEqual(harness.service.getNavigationHistory(firstOwner, 1), history)

  const secondPresentation = harness.bind(secondOwner)
  assert.equal(staleFrame?.cancelled, true)
  staleFrame?.callback()
  assert.deepEqual(secondPresentation.getSnapshot().tabs, [])
  assert.equal(harness.service.refresh(firstOwner), null)
  assert.equal(harness.service.setNavigationHistory(firstOwner, 1, history), false)
  assert.equal(harness.service.getNavigationHistory(firstOwner, 1), undefined)
  assert.equal(harness.service.release(firstOwner), false)

  assert.equal(harness.scheduler.runNextFrame(), false)
  assert.equal(harness.scheduler.runNextFrame(), true)
  assert.deepEqual(secondPresentation.getSnapshot().tabs.map((tab) => tab.tabId), [1])
  assert.equal(harness.service.release(secondOwner), true)
  assert.equal(harness.manager.unsubscribeCount, 2)
  assert.equal(harness.workspace.unsubscribeCount, 2)
  assert.equal(harness.displayMetadata.unsubscribeCount, 2)
  assert.equal(firstPresentation.publishLatest(), false)
})

test('browser presentation service rebinds the same owner without duplicate subscriptions', () => {
  const activeHandle = handle(1)
  const activeState = observedState(1, { highlighted: true })
  const harness = createHarness({ entries: [{ handle: activeHandle, state: activeState }] })
  const owner = {}
  const firstLog: string[] = []
  const secondLog: string[] = []

  harness.bind(owner, (event) => firstLog.push(event))
  assert.equal(harness.manager.subscribeCount, 1)
  assert.equal(harness.workspace.subscribeCount, 1)
  assert.equal(harness.displayMetadata.subscribeCount, 1)
  assert.equal(harness.scheduler.frames.length, 1)

  harness.bind(owner, (event) => secondLog.push(event))
  assert.equal(harness.manager.subscribeCount, 1)
  assert.equal(harness.workspace.subscribeCount, 1)
  assert.equal(harness.displayMetadata.subscribeCount, 1)
  assert.equal(harness.scheduler.frames.length, 1)

  harness.scheduler.runNextFrame()
  firstLog.length = 0
  secondLog.length = 0
  harness.manager.publish(managerSnapshot([{
    handle: activeHandle,
    state: observedState(1, { highlighted: true, title: 'Updated' }),
  }]))

  assert.deepEqual(firstLog, [])
  assert.deepEqual(secondLog, ['managerSnapshot.service'])
  assert.equal(harness.scheduler.frames.length, 1)
})

test('browser presentation service drops a deferred refresh after authority advances', () => {
  const activeHandle = handle(1)
  const activeState = observedState(1, { highlighted: true })
  const harness = createHarness({ entries: [{ handle: activeHandle, state: activeState }] })
  const owner = {}
  const presentation = harness.bind(owner)
  harness.scheduler.runNextFrame()
  const before = presentation.getSnapshot()

  assert.equal(harness.service.schedule(owner, 250, {
    reason: 'deferred-test',
  }), true)
  harness.setAcceptedProjection([1, 2], 2)

  assert.equal(harness.scheduler.runNextDelay(), true)
  assert.strictEqual(presentation.getSnapshot(), before)
})
