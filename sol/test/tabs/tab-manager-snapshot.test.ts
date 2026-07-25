import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

import type {
  WebContentsHandle,
  WebContentsObservedState,
} from '../../src/renderer/features/tabs/lib/tab-manager.ts'
import { deriveBrowserState } from '../../src/renderer/features/tabs/hooks/use-tab-manager-snapshot.ts'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.includes('?inline')) {
      return {
        shortCircuit: true,
        url: `data:text/javascript,export default ${JSON.stringify('data:image/png;base64,test')}`,
      }
    }
    return nextResolve(specifier, context)
  },
})

const { TabManager } = await import('../../src/renderer/features/tabs/lib/tab-manager.ts')

class FakeWebContents extends EventTarget {
  readonly id: number
  url: string
  title = ''
  loading = false
  canGoBack = false
  canGoForward = false
  isDestroyed = false
  metadata?: unknown
  readonly platformApis = {
    install: () => () => {},
  }
  private readonly observedStateListeners = new Set<(state: WebContentsObservedState) => void>()

  constructor(id: number, url: string, initialObservedState: Partial<WebContentsObservedState> = {}) {
    super()
    this.id = id
    this.url = url
    this.applyObservedState(initialObservedState)
  }

  observeState(listener: (state: WebContentsObservedState) => void): () => void {
    this.observedStateListeners.add(listener)
    return () => {
      this.observedStateListeners.delete(listener)
    }
  }

  pushObservedState(state: WebContentsObservedState): void {
    this.applyObservedState(state)
    for (const listener of this.observedStateListeners) {
      listener(state)
    }
  }

  private applyObservedState(state: Partial<WebContentsObservedState>): void {
    if (state.url !== undefined) this.url = state.url
    if (state.title !== undefined) this.title = state.title
    if (state.loading !== undefined) this.loading = state.loading
    if (state.canGoBack !== undefined) this.canGoBack = state.canGoBack
    if (state.canGoForward !== undefined) this.canGoForward = state.canGoForward
    if (Object.prototype.hasOwnProperty.call(state, 'metadata')) {
      this.metadata = state.metadata
    }
  }

  loadURL(url: string): void {
    this.url = url
  }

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
  let revision = 0
  let layoutRevision = 0
  const created: FakeWebContents[] = []
  const moveTransactions: Array<{ placement: unknown; tabIds: number[] }> = []
  const previousWindow = (globalThis as { window?: unknown }).window

  const snapshot = (): BrowserShellElectronWebContentsCurrentWindowSnapshot => ({
    revision,
    ids: created.map((tab) => tab.id),
    membershipComplete: true,
    handles: [...created] as unknown as ElectronWebContents[],
    states: created.map((tab) => ({
      id: tab.id,
      url: tab.url,
      title: tab.title,
      loading: tab.loading,
      canGoBack: tab.canGoBack,
      canGoForward: tab.canGoForward,
      metadata: tab.metadata,
    })),
    groups: [],
    layout: {
      slots: created.map((tab) => ({
        id: `slot-${tab.id}`,
        root: { kind: 'leaf', id: `cell-${tab.id}`, tabId: tab.id },
      })),
      activeSlotId: created.length > 0 ? `slot-${created[0]?.id}` : null,
      focusedCellId: created.length > 0 ? `cell-${created[0]?.id}` : null,
    },
    layoutRevision,
    validation: { valid: true, issues: [] },
  })

  const createTab = (options: Partial<BrowserShellElectronWebContentsCreateTabOptions> = {}) => {
    id += 1
    const wc = new FakeWebContents(
      id,
      options.url ?? 'about:blank',
      {
        ...(options.initialObservedState ?? {}),
        ...(options.metadata !== undefined ? { metadata: options.metadata } : {}),
      },
    )
    created.push(wc)
    revision += 1
    layoutRevision += 1
    return wc
  }

  const resolveTransactionRef = (
    ref: BrowserShellElectronWebContentsTabTransactionRef,
    refs: Record<string, FakeWebContents>,
  ): FakeWebContents | null => {
    if (typeof ref === 'number') {
      return created.find((tab) => tab.id === ref) ?? null
    }
    if (ref && typeof ref === 'object' && 'ref' in ref) {
      return refs[ref.ref] ?? null
    }
    return ref as unknown as FakeWebContents
  }

  const resolvePlacementIndex = (
    placement: BrowserShellElectronWebContentsPlacement | number | undefined,
  ): number => {
    if (typeof placement === 'number') {
      return Math.max(0, Math.min(created.length, Math.floor(placement)))
    }
    if (placement && typeof placement === 'object') {
      if ('index' in placement && typeof placement.index === 'number') {
        return Math.max(0, Math.min(created.length, Math.floor(placement.index)))
      }
      if ('after' in placement) {
        const after = typeof placement.after === 'number'
          ? created.find((tab) => tab.id === placement.after)
          : placement.after as FakeWebContents | undefined
        const afterIndex = after ? created.indexOf(after) : -1
        return afterIndex >= 0 ? afterIndex + 1 : created.length
      }
      if ('before' in placement) {
        const before = typeof placement.before === 'number'
          ? created.find((tab) => tab.id === placement.before)
          : placement.before as FakeWebContents | undefined
        const beforeIndex = before ? created.indexOf(before) : -1
        return beforeIndex >= 0 ? beforeIndex : created.length
      }
    }
    return created.length
  }

  const moveTabs = (
    tabs: readonly BrowserShellElectronWebContentsTabTransactionRef[],
    placement: BrowserShellElectronWebContentsPlacement | number | undefined,
    refs: Record<string, FakeWebContents> = {},
  ) => {
    const handles = tabs
      .map((tab) => resolveTransactionRef(tab, refs))
      .filter((tab): tab is FakeWebContents => Boolean(tab))
    if (handles.length === 0) return
    for (const handle of handles) {
      const index = created.indexOf(handle)
      if (index >= 0) created.splice(index, 1)
    }
    const index = resolvePlacementIndex(placement)
    created.splice(index, 0, ...handles)
    moveTransactions.push({ placement, tabIds: handles.map((tab) => tab.id) })
    revision += 1
    layoutRevision += 1
  }

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      browserShell: {
        getContentViewKeybindingsPreloadPath: () => undefined,
      },
      webContents: {
        applyTabTransaction: (transaction: BrowserShellElectronWebContentsTabTransaction) => {
          const refs: Record<string, FakeWebContents> = {}
          const result: BrowserShellElectronWebContentsTabTransactionResult = {
            acceptedRevision: revision + 1,
            acceptedLayoutRevision: layoutRevision + 1,
            snapshot: snapshot(),
            createdTabs: {},
            createdTabIds: {},
            groupIds: {},
          }
          for (const operation of transaction.operations) {
            if (operation.type === 'createTab') {
              const wc = createTab(operation.options)
              if (operation.ref) {
                refs[operation.ref] = wc
                result.createdTabs[operation.ref] = wc as unknown as ElectronWebContents
                result.createdTabIds[operation.ref] = wc.id
              }
            } else if (operation.type === 'moveTabs') {
              moveTabs(operation.tabs, operation.placement, refs)
            }
          }
          result.acceptedRevision = revision
          result.acceptedLayoutRevision = layoutRevision
          result.snapshot = snapshot()
          return result
        },
        closeTabs: async () => ({
          acceptedRevision: revision,
          acceptedLayoutRevision: layoutRevision,
          closedTabIds: [],
          blockedTabIds: [],
          results: {},
        }),
        createActiveTab: async (options?: BrowserShellElectronWebContentsCreateActiveTabOptions) => {
          const tab = createTab({ ...options, active: true })
          return {
            tab: tab as unknown as ElectronWebContents,
            tabId: tab.id,
            acceptedRevision: revision,
            acceptedLayoutRevision: layoutRevision,
            snapshot: snapshot(),
            ids: created.map((candidate) => candidate.id),
          }
        },
        fromId: (tabId: number) => created.find((tab) => tab.id === tabId) ?? null,
        getAll: () => [...created],
        getCurrentWindowSnapshot: snapshot,
        moveTabs: (tabs: readonly BrowserShellElectronWebContentsRef[], options: { placement: BrowserShellElectronWebContentsPlacement }) => {
          moveTabs(tabs, options.placement)
          return { handles: [...created], order: created.map((tab) => tab.id) }
        },
        prewarmBlankTabs: () => {},
      },
    },
  })
  return {
    created,
    createNativeTab: (url: string) => createTab({ url }),
    moveTransactions,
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

test('TabManager snapshot reference is stable until the manager changes', async () => {
  const { restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const first = manager.getSnapshot()
    assert.equal(manager.getSnapshot(), first)

    manager.open()
    await waitForTabManagerSnapshotEmit()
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

test('TabManager folds native activation acknowledgements without publishing an echo render', async () => {
  const { restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const first = manager.open() as unknown as FakeWebContents
    const second = manager.open() as unknown as FakeWebContents
    await waitForTabManagerSnapshotEmit()
    manager.updateObservedState(first as unknown as WebContentsHandle, { highlighted: true })
    manager.updateObservedState(second as unknown as WebContentsHandle, { highlighted: false })

    let emitCount = 0
    const unsubscribe = manager.subscribe(() => {
      emitCount += 1
    })
    const before = manager.getSnapshot()

    manager.foldNativeActivationAck(second.id)

    assert.notEqual(manager.getSnapshot(), before)
    assert.equal(manager.observedState(first as unknown as WebContentsHandle)?.highlighted, false)
    assert.equal(manager.observedState(second as unknown as WebContentsHandle)?.highlighted, true)
    assert.equal(emitCount, 0)

    first.pushObservedState({ highlighted: false, topEdgeColor: null })
    second.pushObservedState({ highlighted: true, frozen: false, topEdgeColor: '#ffffff' })
    await waitForTabManagerSnapshotEmit()
    unsubscribe()
    assert.equal(emitCount, 0)
    assert.equal(manager.observedState(second as unknown as WebContentsHandle)?.frozen, false)
    assert.equal(
      manager.observedState(second as unknown as WebContentsHandle)?.topEdgeColor,
      '#ffffff',
    )
  } finally {
    restoreWindow()
  }
})

test('TabManager can fold canonical lifecycle snapshots without notifying render subscribers', async () => {
  const { restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const tab = manager.open()
    await waitForTabManagerSnapshotEmit()
    let emitCount = 0
    const unsubscribe = manager.subscribe(() => {
      emitCount += 1
    })
    const before = manager.getSnapshot()

    const changed = manager.foldNativeSnapshotStates([
      {
        id: tab.id,
        frozen: true,
        discarded: false,
        autoDiscardable: true,
        materialized: true,
      },
    ], { notify: false })

    unsubscribe()
    assert.equal(changed, true)
    assert.equal(emitCount, 0)
    assert.notEqual(manager.getSnapshot(), before)
    assert.equal(manager.observedState(tab)?.frozen, true)
    assert.equal(manager.observedState(tab)?.discarded, false)
    assert.equal(manager.observedState(tab)?.autoDiscardable, true)
    assert.equal(manager.observedState(tab)?.materialized, true)
  } finally {
    restoreWindow()
  }
})

test('TabManager seeds initial native navigation state when a tab attaches', () => {
  const { restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const tab = manager.open()
    const observed = manager.observedState(tab)

    assert.equal(observed?.url, 'sol://chat/')
    assert.equal(observed?.title, '')
    assert.equal(observed?.loading, false)
    assert.equal(observed?.canGoBack, false)
    assert.equal(observed?.canGoForward, false)
    assert.ok(observed?.metadata)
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

    const observed = manager.observedState(tab)
    assert.equal(observed?.url, 'https://cached.example/')
    assert.equal(observed?.title, 'Cached title')
    assert.equal(observed?.loading, true)
    assert.equal(observed?.loadProgress, 0.5)
    assert.equal(observed?.canGoBack, true)
    assert.equal(observed?.canGoForward, false)
    assert.equal(observed?.devToolsOpened, true)
    assert.equal(observed?.ready, true)
    assert.ok(observed?.metadata)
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

test('TabManager batch coalesces bulk restore emissions', async () => {
  const { createNativeTab, restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const restoredHandles = Array.from(
      { length: 60 },
      (_, index) => createNativeTab(`https://example-${index + 1}.test`),
    )
    let emitCount = 0
    const unsubscribe = manager.subscribe(() => {
      emitCount += 1
    })

    manager.batch(() => {
      for (const handle of restoredHandles) {
        manager.adopt(handle)
      }
      manager.syncLocalOrderFromSnapshotIds(
        restoredHandles.map((handle) => handle.id),
        restoredHandles,
      )
    })

    await waitForTabManagerSnapshotEmit()
    unsubscribe()
    assert.equal(manager.size(), 60)
    assert.equal(emitCount, 1)
    assert.deepEqual(manager.getSnapshot().tabs.map((tab) => tab.id), restoredHandles.map((tab) => tab.id))
  } finally {
    restoreWindow()
  }
})

test('TabManager reorder applies a long single-tab drag as one native move', () => {
  const { createNativeTab, moveTransactions, restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const handles = Array.from(
      { length: 50 },
      (_, index) => createNativeTab(`https://example-${index + 1}.test`),
    )
    manager.batch(() => {
      for (const handle of handles) {
        manager.adopt(handle)
      }
    })

    const nextOrder = [...handles.slice(1), handles[0]]
    manager.reorder(nextOrder)

    assert.deepEqual(manager.getSnapshot().tabs.map((tab) => tab.id), nextOrder.map((tab) => tab.id))
    assert.deepEqual(moveTransactions, [
      { placement: 49, tabIds: [handles[0]?.id] },
    ])
  } finally {
    restoreWindow()
  }
})

test('TabManager adopts natively created tabs referenced by an accepted snapshot', () => {
  const { createNativeTab, restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const first = createNativeTab('https://one.example/')
    const second = createNativeTab('https://two.example/')
    manager.batch(() => {
      manager.adopt(first)
      manager.adopt(second)
    })

    // A popup/extension tab created natively between Sol transactions: it is
    // in the native window (and therefore in accepted snapshots) but Sol has
    // never attached it.
    const popup = createNativeTab('https://popup.example/')

    manager.move(second, 0)

    const ids = manager.list().map((handle) => handle.id)
    assert.deepEqual(
      ids,
      [second.id, first.id, popup.id],
      'accepted snapshot order applies and the unknown native tab is adopted in place',
    )
    assert.equal(
      manager.getSnapshot().observedStates.get(popup as unknown as WebContentsHandle)?.url,
      'https://popup.example/',
      'adopted tab seeds observed state from native',
    )
  } finally {
    restoreWindow()
  }
})

test('TabManager keeps the prior projection when a snapshot id cannot be resolved', () => {
  const { createNativeTab, restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const first = createNativeTab('https://one.example/')
    const second = createNativeTab('https://two.example/')
    manager.batch(() => {
      manager.adopt(first)
      manager.adopt(second)
    })
    const popup = createNativeTab('https://popup.example/')
    const ghost = createNativeTab('https://ghost.example/')

    // Simulate the tab dying between the accepted snapshot and the sync:
    // the id is in the snapshot but no handle resolves any more.
    const namespace = (globalThis as unknown as {
      window: { webContents: { fromId: (id: number, options?: unknown) => unknown } }
    }).window.webContents
    const originalFromId = namespace.fromId
    namespace.fromId = (id: number, options?: unknown) =>
      id === ghost.id ? null : originalFromId(id, options)
    try {
      manager.move(second, 0)
    } finally {
      namespace.fromId = originalFromId
    }

    assert.deepEqual(
      manager.list().map((handle) => handle.id),
      [first.id, second.id],
      'an incomplete snapshot must not partially reorder or adopt tabs',
    )
    assert.equal(
      manager.getSnapshot().observedStates.has(popup as unknown as WebContentsHandle),
      false,
      'a handle resolved before the missing id must not be partially adopted',
    )
  } finally {
    restoreWindow()
  }
})

test('TabManager replaces its projection with the exact accepted native order', () => {
  const { createNativeTab, restoreWindow } = installWebContentsCreate()
  try {
    const manager = new TabManager({ defaultUrl: 'sol://newtab' })
    const staleLocal = createNativeTab('https://stale.example/')
    const retained = createNativeTab('https://retained.example/')
    manager.batch(() => {
      manager.adopt(staleLocal)
      manager.adopt(retained)
    })

    const applied = manager.syncLocalOrderFromSnapshotIds([retained.id], [retained])

    assert.equal(applied, true)
    assert.deepEqual(manager.list().map((handle) => handle.id), [retained.id])
    assert.equal(manager.getSnapshot().observedStates.has(staleLocal), false)
  } finally {
    restoreWindow()
  }
})
