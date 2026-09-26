import assert from 'node:assert/strict'
import test from 'node:test'

import {
  projectBrowserPresentation,
  projectRenderedBrowserPresentation,
  RendererBrowserPresentationStore,
} from '../../src/renderer/features/tabs/runtime/renderer-browser-presentation-store.ts'
import type {
  BrowserState,
  BrowserTab,
} from '../../src/renderer/features/tabs/runtime/browser-tab-model.ts'
import type {
  WebContentsHandle,
  WebContentsObservedState,
} from '../../src/renderer/features/tabs/runtime/tab-manager.ts'

function browserTab(
  tabId: number,
  overrides: Partial<BrowserTab> = {},
): BrowserTab {
  return {
    tabId,
    openerTabId: -1,
    webContentsId: tabId,
    rendererWebContentsId: tabId,
    browserTabId: tabId,
    browserOpenerTabId: -1,
    browserWindowId: 1,
    url: `https://example.com/${tabId}`,
    title: `Tab ${tabId}`,
    active: true,
    pinned: false,
    highlighted: true,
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
    materialized: true,
    loading: false,
    loadProgress: 1,
    canGoBack: false,
    canGoForward: false,
    devToolsOpened: false,
    favicons: [],
    ...overrides,
  }
}

function browserState(
  tabId: number,
  overrides: Partial<BrowserState> = {},
): BrowserState {
  const tab = browserTab(tabId)
  return {
    ready: true,
    loading: tab.loading,
    loadProgress: tab.loadProgress,
    canGoBack: tab.canGoBack,
    canGoForward: tab.canGoForward,
    devToolsOpened: tab.devToolsOpened,
    currentUrl: tab.url,
    title: tab.title,
    tabs: [tab],
    ...overrides,
  }
}

function equivalentBrowserState(value: BrowserState): BrowserState {
  return {
    ...value,
    tabs: value.tabs.map((tab) => ({
      ...tab,
      favicons: [...tab.favicons],
      mediaCapture: { ...tab.mediaCapture },
      ...(tab.diffStats ? { diffStats: { ...tab.diffStats } } : {}),
      ...(tab.navigationHistory
        ? {
            navigationHistory: {
              ...tab.navigationHistory,
              entries: tab.navigationHistory.entries.map((entry) => ({ ...entry })),
            },
          }
        : {}),
    })),
  }
}

function handle(tabId: number): WebContentsHandle {
  return { id: tabId } as WebContentsHandle
}

function observedState(
  tabId: number,
  title: string,
): WebContentsObservedState & { id: number } {
  return { id: tabId, title } as WebContentsObservedState & { id: number }
}

function projectedTab(
  tabId: number,
  activeTabId: number | null,
  title: string,
  overrides: Partial<BrowserTab> = {},
): BrowserTab {
  const active = tabId === activeTabId
  return browserTab(tabId, {
    active,
    highlighted: active,
    title,
    ...overrides,
  })
}

test('browser presentation store stages state without publishing it', () => {
  const store = new RendererBrowserPresentationStore()
  const owner = {}
  const initial = browserState(1)
  store.claim(owner, initial)
  const presentation = store.forOwner(owner)
  let notifications = 0
  const unsubscribe = presentation.subscribe(() => { notifications += 1 })

  assert.strictEqual(presentation.getLatest(), initial)
  assert.strictEqual(presentation.getSnapshot(), initial)

  const staged = browserState(2)
  assert.equal(presentation.stage(staged), true)
  assert.strictEqual(presentation.getLatest(), staged)
  assert.strictEqual(presentation.getSnapshot(), initial)
  assert.equal(notifications, 0)

  assert.equal(presentation.publishLatest(), true)
  assert.strictEqual(presentation.getLatest(), staged)
  assert.strictEqual(presentation.getSnapshot(), staged)
  assert.equal(notifications, 1)

  assert.equal(presentation.publishLatest(), false)
  assert.equal(notifications, 1)
  unsubscribe()
})

test('browser presentation store preserves accepted object identity for equivalent states', () => {
  const store = new RendererBrowserPresentationStore()
  const owner = {}
  const initial = browserState(7, {
    tabs: [browserTab(7, {
      diffStats: { additions: 3, deletions: 1 },
      favicons: ['data:image/png;base64,one'],
      navigationHistory: {
        activeIndex: 0,
        entries: [{ title: 'Tab 7', url: 'https://example.com/7' }],
      },
    })],
  })
  store.claim(owner, initial)
  const presentation = store.forOwner(owner)
  let notifications = 0
  presentation.subscribe(() => { notifications += 1 })

  assert.equal(presentation.stage(equivalentBrowserState(initial)), false)
  assert.strictEqual(presentation.getLatest(), initial)
  assert.strictEqual(presentation.getSnapshot(), initial)

  assert.equal(presentation.publish(equivalentBrowserState(initial)), false)
  assert.strictEqual(presentation.getLatest(), initial)
  assert.strictEqual(presentation.getSnapshot(), initial)
  assert.equal(notifications, 0)

  const changed = equivalentBrowserState(initial)
  changed.tabs[0] = { ...changed.tabs[0], title: 'Renamed tab' }
  changed.title = 'Renamed tab'
  assert.equal(presentation.publish(changed), true)
  assert.strictEqual(presentation.getLatest(), changed)
  assert.strictEqual(presentation.getSnapshot(), changed)
  assert.equal(notifications, 1)

  assert.equal(presentation.publish(equivalentBrowserState(changed)), false)
  assert.strictEqual(presentation.getLatest(), changed)
  assert.strictEqual(presentation.getSnapshot(), changed)
  assert.equal(notifications, 1)
})

test('browser presentation store resets both staged and published state to the claimed initial value', () => {
  const store = new RendererBrowserPresentationStore()
  const owner = {}
  const initial = browserState(11)
  store.claim(owner, initial)
  const presentation = store.forOwner(owner)
  let notifications = 0
  presentation.subscribe(() => { notifications += 1 })

  const published = browserState(12)
  assert.equal(presentation.publish(published), true)
  assert.equal(notifications, 1)

  assert.equal(presentation.stage(browserState(13)), true)
  assert.equal(notifications, 1)
  assert.equal(presentation.reset(), true)
  assert.strictEqual(presentation.getLatest(), initial)
  assert.strictEqual(presentation.getSnapshot(), initial)
  assert.equal(notifications, 2)

  assert.equal(presentation.reset(), false)
  assert.strictEqual(presentation.getLatest(), initial)
  assert.strictEqual(presentation.getSnapshot(), initial)
  assert.equal(notifications, 2)
})

test('browser presentation store fences every mutation and subscription by owner', () => {
  const store = new RendererBrowserPresentationStore()
  const firstOwner = {}
  const secondOwner = {}
  const firstInitial = browserState(21)
  const secondInitial = browserState(31)

  store.claim(firstOwner, firstInitial)
  const first = store.forOwner(firstOwner)
  let firstNotifications = 0
  first.subscribe(() => { firstNotifications += 1 })
  assert.equal(first.stage(browserState(22)), true)

  store.claim(secondOwner, secondInitial)
  const second = store.forOwner(secondOwner)
  assert.strictEqual(second.getLatest(), secondInitial)
  assert.strictEqual(second.getSnapshot(), secondInitial)

  assert.equal(first.stage(browserState(23)), false)
  assert.equal(first.publish(browserState(24)), false)
  assert.equal(first.publishLatest(), false)
  assert.equal(first.reset(), false)
  assert.equal(first.release(), false)

  const replacement = browserState(32)
  assert.equal(second.stage(replacement), true)
  assert.equal(second.publishLatest(), true)
  assert.strictEqual(second.getSnapshot(), replacement)
  assert.equal(firstNotifications, 0)

  assert.equal(second.release(), true)
  assert.equal(second.stage(browserState(33)), false)
  assert.equal(second.publish(browserState(34)), false)
  assert.equal(second.publishLatest(), false)
  assert.equal(second.reset(), false)
  assert.equal(second.release(), false)
})

test('browser presentation store reactivates the same owner without losing staged state', () => {
  const store = new RendererBrowserPresentationStore()
  const owner = {}
  const presentation = store.claim(owner, browserState(71))
  const staged = browserState(72)

  assert.equal(presentation.stage(staged), true)
  assert.equal(presentation.release(), true)
  assert.equal(presentation.publishLatest(), false)
  assert.equal(store.activate(owner), true)
  assert.equal(presentation.publishLatest(), true)
  assert.strictEqual(presentation.getSnapshot(), staged)
})

test('browser presentation ports stay dormant until the runtime activates their owner', () => {
  const store = new RendererBrowserPresentationStore()
  const owner = {}
  const initial = browserState(81)
  const presentation = store.forOwner(owner, initial)

  assert.strictEqual(presentation.getSnapshot(), initial)
  assert.equal(presentation.stage(browserState(82)), false)
  assert.equal(store.activate(owner), true)
  assert.equal(presentation.stage(browserState(82)), true)
})

test('projectBrowserPresentation follows authoritative display order and prefers live handles', () => {
  const previous = browserState(90)
  const handleCalls: Array<{ id: number; nativeTitle: string | null }> = []
  const snapshotCalls: number[] = []
  const statesById = new Map<number, WebContentsObservedState>([
    [1, observedState(1, 'snapshot one')],
    [3, observedState(3, 'snapshot three')],
    [9, observedState(9, 'not displayed')],
  ])

  const result = projectBrowserPresentation(previous, {
    activeTabId: 2,
    // This order is authoritative. Handle enumeration order must not leak into
    // the browser projection, and id 4 must disappear because it has no source.
    displayTabIds: [3, 1, 4, 2],
    handles: [handle(2), handle(9), handle(1)],
    statesById,
    projectHandle: (liveHandle, activeTabId, nativeState) => {
      handleCalls.push({
        id: liveHandle.id,
        nativeTitle: nativeState?.title ?? null,
      })
      return projectedTab(
        liveHandle.id,
        activeTabId,
        `live ${liveHandle.id}`,
      )
    },
    projectSnapshotState: (state, activeTabId) => {
      snapshotCalls.push(state.id)
      return projectedTab(state.id, activeTabId, `snapshot ${state.id}`)
    },
  })

  assert.equal(result.handleCount, 3)
  assert.deepEqual(result.orderedTabs.map((tab) => tab.tabId), [3, 1, 2])
  assert.deepEqual(result.orderedTabs.map((tab) => tab.title), [
    'snapshot 3',
    'live 1',
    'live 2',
  ])
  assert.deepEqual(handleCalls, [
    { id: 1, nativeTitle: 'snapshot one' },
    { id: 2, nativeTitle: null },
  ])
  assert.deepEqual(snapshotCalls, [3])
  assert.equal(result.orderedTabs.some((tab) => tab.tabId === 4), false)
  assert.equal(result.orderedTabs.some((tab) => tab.tabId === 9), false)
})

test('projectBrowserPresentation derives the browser summary from the active tab and applies overrides', () => {
  const previous = browserState(40, {
    currentUrl: 'https://previous.example/',
    title: 'Previous title',
  })
  const active = browserTab(42, {
    active: true,
    highlighted: true,
    url: 'https://active.example/',
    title: 'Active title',
    loading: true,
    loadProgress: 0.42,
    canGoBack: true,
    canGoForward: false,
    devToolsOpened: true,
  })

  const result = projectBrowserPresentation(previous, {
    activeTabId: 42,
    displayTabIds: [41, 42],
    handles: [handle(41), handle(42)],
    statesById: new Map(),
    overrides: {
      loading: false,
      canGoBack: false,
      canGoForward: true,
    },
    projectHandle: (liveHandle, activeTabId) => liveHandle.id === 42
      ? active
      : projectedTab(liveHandle.id, activeTabId, 'Inactive title'),
    projectSnapshotState: (state, activeTabId) => (
      projectedTab(state.id, activeTabId, state.title ?? '')
    ),
  })

  assert.equal(result.state.ready, true)
  assert.equal(result.state.loading, false)
  assert.equal(result.state.loadProgress, 0.42)
  assert.equal(result.state.canGoBack, false)
  assert.equal(result.state.canGoForward, true)
  assert.equal(result.state.devToolsOpened, true)
  assert.equal(result.state.currentUrl, 'https://active.example/')
  assert.equal(result.state.title, 'Active title')
  assert.strictEqual(result.state.tabs, result.orderedTabs)
})

test('browser presentation reconcile publishes the projection and rejects a stale owner', () => {
  const store = new RendererBrowserPresentationStore()
  const firstOwner = {}
  const secondOwner = {}
  const first = store.claim(firstOwner, browserState(51))
  let firstNotifications = 0
  first.subscribe(() => { firstNotifications += 1 })

  const firstResult = first.reconcile({
    activeTabId: 52,
    displayTabIds: [52],
    handles: [handle(52)],
    statesById: new Map(),
    projectHandle: (liveHandle, activeTabId) => (
      projectedTab(liveHandle.id, activeTabId, 'First owner projection')
    ),
    projectSnapshotState: (state, activeTabId) => (
      projectedTab(state.id, activeTabId, state.title ?? '')
    ),
  })
  assert.ok(firstResult)
  assert.strictEqual(first.getLatest(), firstResult.state)
  assert.strictEqual(first.getSnapshot(), firstResult.state)
  assert.equal(firstNotifications, 1)

  const secondInitial = browserState(61)
  const second = store.claim(secondOwner, secondInitial)
  let secondNotifications = 0
  second.subscribe(() => { secondNotifications += 1 })

  const staleResult = first.reconcile({
    activeTabId: 53,
    displayTabIds: [53],
    handles: [handle(53)],
    statesById: new Map(),
    projectHandle: (liveHandle, activeTabId) => (
      projectedTab(liveHandle.id, activeTabId, 'Stale owner projection')
    ),
    projectSnapshotState: (state, activeTabId) => (
      projectedTab(state.id, activeTabId, state.title ?? '')
    ),
  })

  assert.equal(staleResult, null)
  assert.strictEqual(second.getLatest(), secondInitial)
  assert.strictEqual(second.getSnapshot(), secondInitial)
  assert.equal(firstNotifications, 1)
  assert.equal(secondNotifications, 0)
})

test('rendered browser selector overlays workspace identity without mutating cached presentation', () => {
  const cached = browserState(91, {
    tabs: [
      browserTab(91, { active: true, highlighted: true, pinned: false }),
      browserTab(92, { active: false, highlighted: false, pinned: false }),
    ],
  })
  const result = projectRenderedBrowserPresentation({
    activeTabId: 92,
    displayTabIds: [92, 93, 91],
    handles: [handle(93)],
    presentation: cached,
    projectHandle: (liveHandle, activeTabId) => (
      projectedTab(liveHandle.id, activeTabId, 'Materialized fallback')
    ),
    statesById: new Map([
      [91, { id: 91, pinned: true } as WebContentsObservedState],
      [92, { id: 92, highlighted: true } as WebContentsObservedState],
      [93, { id: 93, highlighted: false } as WebContentsObservedState],
    ]),
  })

  assert.deepEqual(result.tabs.map((tab) => tab.tabId), [92, 93, 91])
  assert.equal(result.tabs.find((tab) => tab.tabId === 92)?.active, true)
  assert.equal(result.tabs.find((tab) => tab.tabId === 91)?.active, false)
  assert.equal(result.tabs.find((tab) => tab.tabId === 91)?.pinned, true)
  assert.equal(result.tabs.find((tab) => tab.tabId === 93)?.title, 'Materialized fallback')
  assert.equal(cached.tabs[0]?.active, true)
})
