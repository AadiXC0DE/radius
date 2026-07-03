import assert from 'node:assert/strict'
import test from 'node:test'

import {
  TabManager,
  type WebContentsHandle,
  type WebContentsObservedState,
} from '../../src/renderer/features/tabs/lib/tab-manager.ts'
import { deriveBrowserState } from '../../src/renderer/features/tabs/hooks/use-tab-manager-snapshot.ts'

class FakeWebContents extends EventTarget {
  readonly id: number
  readonly url: string
  title = ''
  loading = false
  canGoBack = false
  canGoForward = false
  isDestroyed = false
  readonly moveToIndexCalls: number[] = []
  private readonly observedStateListeners = new Set<(state: WebContentsObservedState) => void>()

  constructor(id: number, url: string) {
    super()
    this.id = id
    this.url = url
  }

  observeState(listener: (state: WebContentsObservedState) => void): () => void {
    this.observedStateListeners.add(listener)
    return () => {
      this.observedStateListeners.delete(listener)
    }
  }

  pushObservedState(state: WebContentsObservedState): void {
    for (const listener of this.observedStateListeners) {
      listener(state)
    }
  }

  moveToIndex(index: number): boolean {
    this.moveToIndexCalls.push(index)
    return true
  }

  loadURL(): void {}

  reload(): void {}

  stop(): void {}

  goBack(): void {}

  goForward(): void {}

  destroy(): void {
    this.isDestroyed = true
  }
}

function installWebContentsCreate() {
  let id = 0
  const created: FakeWebContents[] = []
  const previousWindow = (globalThis as { window?: unknown }).window
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      browserShell: {
        getContentViewKeybindingsPreloadPath: () => undefined,
      },
      webContents: {
        create: ({ url }: { url?: string }) => {
          id += 1
          const wc = new FakeWebContents(id, url ?? 'about:blank')
          created.push(wc)
          return wc
        },
      },
    },
  })
  return {
    created,
    restoreWindow: () => {
      if (previousWindow === undefined) {
        delete (globalThis as { window?: unknown }).window
      } else {
        Object.defineProperty(globalThis, 'window', {
          configurable: true,
          value: previousWindow,
        })
      }
    },
  }
}

function waitForTabManagerSnapshotEmit(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function createThrowingWebContents(id: number): WebContentsHandle {
  const fail = (field: string): never => {
    throw new Error(`${field} getter should not be read`)
  }
  return {
    id,
    isDestroyed: false,
    get url(): string {
      return fail('url')
    },
    get title(): string {
      return fail('title')
    },
    get loading(): boolean {
      return fail('loading')
    },
    get loadProgress(): number {
      return fail('loadProgress')
    },
    get canGoBack(): boolean {
      return fail('canGoBack')
    },
    get canGoForward(): boolean {
      return fail('canGoForward')
    },
    get devToolsOpened(): boolean {
      return fail('devToolsOpened')
    },
    get browserTabId(): number {
      return fail('browserTabId')
    },
    get browserWindowId(): number {
      return fail('browserWindowId')
    },
    get openerTabId(): number {
      return fail('openerTabId')
    },
    get pinned(): boolean {
      return fail('pinned')
    },
    get highlighted(): boolean {
      return fail('highlighted')
    },
    get groupId(): number {
      return fail('groupId')
    },
    get frozen(): boolean {
      return fail('frozen')
    },
    get discarded(): boolean {
      return fail('discarded')
    },
    get needsAttention(): boolean {
      return fail('needsAttention')
    },
    get autoDiscardable(): boolean {
      return fail('autoDiscardable')
    },
    get audible(): boolean {
      return fail('audible')
    },
    get muted(): boolean {
      return fail('muted')
    },
    get mediaCapture(): unknown {
      return fail('mediaCapture')
    },
    get favicons(): string[] {
      return fail('favicons')
    },
    get favicon(): string {
      return fail('favicon')
    },
  } as unknown as WebContentsHandle
}

test('TabManager snapshot reference is stable until the manager changes', () => {
  const { restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const first = manager.getSnapshot()
    assert.equal(manager.getSnapshot(), first)

    manager.open()
    const second = manager.getSnapshot()
    assert.notEqual(second, first)
    assert.equal(manager.getSnapshot(), second)
  } finally {
    restoreWindow()
  }
})

test('TabManager skips identical observed-state updates', () => {
  const { restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const tab = manager.open()
    let emitCount = 0
    const unsubscribe = manager.subscribe(() => {
      emitCount += 1
    })

    manager.updateObservedState(tab, { pinned: true })
    manager.updateObservedState(tab, { pinned: true })

    unsubscribe()
    assert.equal(emitCount, 1)
  } finally {
    restoreWindow()
  }
})

test('TabManager seeds initial native navigation state when a tab attaches', () => {
  const { restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const tab = manager.open()

    assert.deepEqual(manager.observedState(tab), {
      url: 'sol://chat/',
      title: '',
      loading: false,
      canGoBack: false,
      canGoForward: false,
    })
  } finally {
    restoreWindow()
  }
})

test('TabManager caches internal page URLs in user-facing form', () => {
  const { restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const tab = manager.open('chrome://settings/security') as unknown as FakeWebContents

    assert.equal(manager.observedState(tab)?.url, 'sol://settings/security')

    tab.pushObservedState({ url: 'chrome://history/' })
    assert.equal(manager.observedState(tab)?.url, 'sol://history/')
  } finally {
    restoreWindow()
  }
})

test('TabManager preserves observed metadata for restored tabs', () => {
  const { restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const tab = manager.open()
    const metadata = {
      sol: {
        coreSurface: {
          schemaVersion: 1,
          extensionId: 'sol-core',
          surfaceName: 'diffs',
          url: 'chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef/diffs/index.html',
        },
      },
    }

    manager.updateObservedState(tab, { metadata })

    assert.deepEqual(manager.observedState(tab)?.metadata, metadata)
  } finally {
    restoreWindow()
  }
})

test('deriveBrowserState exposes cached tab metadata without native fallback', () => {
  const tab = createThrowingWebContents(1)
  const metadata = {
    sol: {
      coreSurface: {
        schemaVersion: 1,
        extensionId: 'sol-core',
        surfaceName: 'diffs',
        url: 'chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef/diffs/index.html',
      },
    },
  }

  const browser = deriveBrowserState(
    {
      tabs: [tab],
      observedStates: new Map([[tab, {
        url: 'sol://diffs/',
        title: 'Diffs',
        metadata,
      }]]),
    },
    null,
    { currentUrl: '', title: '' },
  )

  assert.deepEqual(browser.tabs[0]?.metadata, metadata)
})

test('TabManager coalesces observed-state callback emits', async () => {
  const { created, restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const tab = manager.open()
    const fakeTab = created[0]
    let emitCount = 0
    const unsubscribe = manager.subscribe(() => {
      emitCount += 1
    })

    fakeTab.pushObservedState({ pinned: true })
    fakeTab.pushObservedState({ pinned: false })
    assert.equal(emitCount, 0)

    await waitForTabManagerSnapshotEmit()

    unsubscribe()
    assert.equal(emitCount, 1)
    assert.equal(manager.observedState(tab)?.pinned, false)
  } finally {
    restoreWindow()
  }
})

test('TabManager caches observed navigation fields from state callbacks', async () => {
  const { created, restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const tab = manager.open()
    const fakeTab = created[0]

    fakeTab.pushObservedState({
      url: 'https://cached.example/',
      title: 'Cached title',
      loading: true,
      loadProgress: 0.5,
      canGoBack: true,
      canGoForward: false,
      devToolsOpened: true,
      ready: true,
    })

    await waitForTabManagerSnapshotEmit()

    assert.deepEqual(manager.observedState(tab), {
      url: 'https://cached.example/',
      title: 'Cached title',
      loading: true,
      loadProgress: 0.5,
      canGoBack: true,
      canGoForward: false,
      devToolsOpened: true,
      ready: true,
    })
  } finally {
    restoreWindow()
  }
})

test('deriveBrowserState uses cached observed state without reading native tab getters', () => {
  const throwingTab = createThrowingWebContents(1)
  const observedState: WebContentsObservedState = {
    url: 'https://cached.example/',
    title: 'Cached title',
    loading: true,
    loadProgress: 0.75,
    canGoBack: true,
    canGoForward: false,
    devToolsOpened: true,
    browserTabId: 101,
    openerTabId: -1,
    browserWindowId: 202,
    pinned: false,
    highlighted: true,
    groupId: -1,
    frozen: false,
    discarded: false,
    needsAttention: false,
    autoDiscardable: true,
    audible: false,
    muted: false,
    mediaCapture: {},
    favicons: ['data:image/png;base64,cached'],
  }

  const browser = deriveBrowserState(
    {
      tabs: [throwingTab],
      observedStates: new Map([[throwingTab, observedState]]),
    },
    1,
    { currentUrl: '', title: '' },
  )

  assert.equal(browser.currentUrl, 'https://cached.example/')
  assert.equal(browser.title, 'Cached title')
  assert.equal(browser.loading, true)
  assert.equal(browser.loadProgress, 0.75)
  assert.equal(browser.canGoBack, true)
  assert.equal(browser.canGoForward, false)
  assert.equal(browser.devToolsOpened, true)
  assert.equal(browser.tabs[0]?.url, 'https://cached.example/')
  assert.equal(browser.tabs[0]?.browserTabId, 101)
})

test('deriveBrowserState does not read inactive native getters when cache is partial', () => {
  const activeTab = createThrowingWebContents(1)
  const inactiveTab = createThrowingWebContents(2)
  const activeObservedState: WebContentsObservedState = {
    url: 'https://active.example/',
    title: 'Active title',
    loading: false,
    loadProgress: 1,
    canGoBack: true,
    canGoForward: false,
    devToolsOpened: false,
    browserTabId: 101,
    openerTabId: -1,
    browserWindowId: 202,
    pinned: false,
    highlighted: true,
    groupId: -1,
    frozen: false,
    discarded: false,
    needsAttention: false,
    autoDiscardable: true,
    audible: false,
    muted: false,
    mediaCapture: {},
    favicons: ['data:image/png;base64,active'],
  }
  const inactiveObservedState: WebContentsObservedState = {
    browserTabId: 303,
  }

  const browser = deriveBrowserState(
    {
      tabs: [activeTab, inactiveTab],
      observedStates: new Map([
        [activeTab, activeObservedState],
        [inactiveTab, inactiveObservedState],
      ]),
    },
    1,
    { currentUrl: '', title: '' },
  )

  assert.equal(browser.currentUrl, 'https://active.example/')
  assert.equal(browser.tabs[1]?.browserTabId, 303)
  assert.equal(browser.tabs[1]?.url, '')
  assert.equal(browser.tabs[1]?.title, '')
  assert.equal(browser.tabs[1]?.loading, false)
  assert.equal(browser.tabs[1]?.canGoBack, false)
  assert.equal(browser.tabs[1]?.canGoForward, false)
  assert.deepEqual(browser.tabs[1]?.favicons, [])
})

test('TabManager batch coalesces bulk restore emissions', () => {
  const { restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const restoredHandles = Array.from(
      { length: 60 },
      (_, index) => new FakeWebContents(index + 1, `https://example-${index + 1}.test`),
    )
    let emitCount = 0
    const unsubscribe = manager.subscribe(() => {
      emitCount += 1
    })

    manager.batch(() => {
      for (const handle of restoredHandles) {
        manager.adopt(handle)
      }
      manager.reorderLocal(restoredHandles)
    })

    unsubscribe()
    assert.equal(manager.size(), 60)
    assert.equal(emitCount, 1)
    assert.deepEqual(manager.getSnapshot().tabs.map((tab) => tab.id), restoredHandles.map((tab) => tab.id))
  } finally {
    restoreWindow()
  }
})

test('TabManager reorder applies a long single-tab drag as one native move', () => {
  const { restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const handles = Array.from(
      { length: 50 },
      (_, index) => new FakeWebContents(index + 1, `https://example-${index + 1}.test`),
    )
    manager.batch(() => {
      for (const handle of handles) {
        manager.adopt(handle)
      }
    })

    const nextOrder = [...handles.slice(1), handles[0]]
    manager.reorder(nextOrder)

    assert.deepEqual(manager.getSnapshot().tabs.map((tab) => tab.id), nextOrder.map((tab) => tab.id))
    assert.deepEqual(handles[0].moveToIndexCalls, [49])
    const nativeMoveCallCount = handles.reduce(
      (count, handle) => count + handle.moveToIndexCalls.length,
      0,
    )
    assert.equal(nativeMoveCallCount, 1)
  } finally {
    restoreWindow()
  }
})
