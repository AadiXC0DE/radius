import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import {
  browserViewContextFromTabSlots,
  RendererChatBrowserStateService,
} from '../../src/renderer/features/tabs/runtime/renderer-chat-browser-state-service.ts'

test('browser-view context follows focused split identity and visible tab order', () => {
  const context = browserViewContextFromTabSlots([
    {
      slotId: 'slot-a',
      active: true,
      split: true,
      root: {
        kind: 'split',
        id: 'split-a',
        axis: 'horizontal',
        children: [
          { kind: 'leaf', id: 'cell-7', tabId: 7 },
          { kind: 'leaf', id: 'cell-8', tabId: 8 },
        ],
      },
      leaves: [
        { kind: 'leaf', id: 'cell-7', tabId: 7 },
        { kind: 'leaf', id: 'cell-8', tabId: 8 },
      ],
    },
  ], 7, 'cell-8')

  assert.deepEqual(context, {
    id: 'tab-slot:slot-a',
    slotId: 'slot-a',
    focusedBrowserTabId: 8,
    visibleBrowserTabIds: [7, 8],
  })
})

test('chat browser state follows the authoritative source without a React effect', () => {
  let sourceListener: (() => void) | null = null
  let profileListener: (() => void) | null = null
  let sourceReleases = 0
  let profileReleases = 0
  let currentProfile = { id: 'profile-1' }
  const synchronizedTabs: unknown[] = []
  const activeTabContexts: unknown[] = []
  const activeViewContexts: unknown[] = []
  const destroyedCleanups = new Map<number, () => void>()
  const removedTabIds: number[] = []
  const titles: string[] = []
  let snapshot = {
    activeTabId: 7,
    tabs: [
      {
        tabId: 7,
        title: 'Raw title',
        displayTitle: 'Presented title',
        url: 'https://example.com',
        favicons: [],
        active: true,
      },
      {
        tabId: 8,
        title: 'Reference',
        url: 'https://reference.example',
        favicons: [],
        active: false,
      },
    ],
    tabSlots: [{
      slotId: 'slot-a',
      active: true,
      split: true,
      root: {
        kind: 'split',
        id: 'split-a',
        axis: 'horizontal',
        children: [
          { kind: 'leaf', id: 'cell-7', tabId: 7 },
          { kind: 'leaf', id: 'cell-8', tabId: 8 },
        ],
      },
      leaves: [
        { kind: 'leaf', id: 'cell-7', tabId: 7 },
        { kind: 'leaf', id: 'cell-8', tabId: 8 },
      ],
    }],
    splitLayout: { focusedCellId: 'cell-8' },
  } as unknown as NativeBrowserShellTabsSourceSnapshot
  const service = new RendererChatBrowserStateService(
    {
      getSnapshot: () => ({ currentProfile }),
      subscribe: (listener) => {
        profileListener = listener
        return () => { profileReleases += 1 }
      },
    } as ConstructorParameters<typeof RendererChatBrowserStateService>[0],
    {
      removeBrowserTab: (tabId) => {
        removedTabIds.push(tabId)
        return true
      },
      setActiveBrowserTabContext: (value) => {
        activeTabContexts.push(value)
        return true
      },
      setActiveBrowserViewContext: (value) => {
        activeViewContexts.push(value)
        return true
      },
      syncBrowserTabs: (value) => {
        synchronizedTabs.push(value)
        return true
      },
    },
    {
      registerTabDestroyedCleanup: (tabId, _key, cleanup) => {
        destroyedCleanups.set(tabId, cleanup)
      },
      setWindowTitle: (title) => { titles.push(title) },
    },
  )
  const owner = {}
  service.bind(owner, {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      sourceListener = listener
      return () => { sourceReleases += 1 }
    },
  })

  assert.deepEqual(synchronizedTabs.at(-1), [
    {
      tabId: 7,
      title: 'Presented title',
      url: 'https://example.com',
      favicon: undefined,
      active: true,
    },
    {
      tabId: 8,
      title: 'Reference',
      url: 'https://reference.example',
      favicon: undefined,
      active: false,
    },
  ])
  assert.deepEqual(activeViewContexts.at(-1), {
    id: 'tab-slot:slot-a',
    slotId: 'slot-a',
    focusedBrowserTabId: 8,
    visibleBrowserTabIds: [7, 8],
  })
  assert.deepEqual(activeTabContexts.at(-1), {
    browserTabId: 7,
    profileId: 'profile-1',
    label: 'Presented title',
  })
  assert.equal(titles.at(-1), 'Presented title')

  destroyedCleanups.get(8)?.()
  assert.deepEqual(removedTabIds, [8])

  currentProfile = { id: 'profile-2' }
  profileListener?.()
  assert.equal(
    (activeTabContexts.at(-1) as { profileId?: string }).profileId,
    'profile-2',
  )

  snapshot = {
    ...snapshot,
    activeTabId: 8,
    splitLayout: { ...snapshot.splitLayout, focusedCellId: 'cell-7' },
  }
  sourceListener?.()
  assert.equal(
    (activeTabContexts.at(-1) as { browserTabId?: number }).browserTabId,
    8,
  )
  assert.equal(titles.at(-1), 'Reference')

  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(sourceReleases, 1)
  assert.equal(profileReleases, 1)
})

test('restored raw favicons are resolved once and re-synced to chat when the cache fills', async () => {
  const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  const RAW = 'https://restored.example/favicon.ico'
  const UNRESOLVABLE = 'https://broken.example/favicon.ico'
  const resolverCalls: string[] = []
  const previousWindow = Reflect.get(globalThis, 'window')
  Reflect.set(globalThis, 'window', {
    devicePixelRatio: 1,
    browserShell: {
      resolveTabSwitcherFavicon: async (raw: string) => {
        resolverCalls.push(raw)
        return raw === RAW ? PIXEL : null
      },
    },
  })
  try {
    const synchronizedTabs: Array<Array<{ tabId: number; favicon?: string }>> = []
    let sourceListener: (() => void) | null = null
    const snapshot = {
      activeTabId: 1,
      tabs: [
        { tabId: 1, title: 'Restored', url: 'https://restored.example', favicons: [RAW], active: true },
        { tabId: 2, title: 'Broken', url: 'https://broken.example', favicons: [UNRESOLVABLE], active: false },
      ],
      tabSlots: [],
      splitLayout: { focusedCellId: null },
    } as unknown as NativeBrowserShellTabsSourceSnapshot
    const service = new RendererChatBrowserStateService(
      { getSnapshot: () => ({ currentProfile: null }), subscribe: () => () => {} } as unknown as ConstructorParameters<typeof RendererChatBrowserStateService>[0],
      {
        removeBrowserTab: () => true,
        setActiveBrowserTabContext: () => true,
        setActiveBrowserViewContext: () => true,
        syncBrowserTabs: (value) => {
          synchronizedTabs.push(value as Array<{ tabId: number; favicon?: string }>)
          return true
        },
      },
      { registerTabDestroyedCleanup: () => {}, setWindowTitle: () => {} },
    )
    const owner = {}
    service.bind(owner, {
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        sourceListener = listener
        return () => {}
      },
    })
    assert.deepEqual(synchronizedTabs.at(-1)?.map((tab) => tab.favicon), [undefined, undefined])

    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.deepEqual(synchronizedTabs.at(-1)?.map((tab) => tab.favicon), [PIXEL, undefined],
      'the cache filling re-syncs chat without any tab change')

    sourceListener?.()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.deepEqual(resolverCalls.sort(), [UNRESOLVABLE, RAW].sort(),
      'each raw favicon is sent to the resolver once, even when it cannot resolve')
    service.release(owner)
  } finally {
    Reflect.set(globalThis, 'window', previousWindow)
  }
})
