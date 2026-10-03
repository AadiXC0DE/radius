import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import {
  RendererContentFetchService,
  type RendererContentFetchDependencies,
} from '../../src/renderer/features/content-fetch/renderer-content-fetch-service.ts'
import type { WireContentFetchOptions } from '../../src/renderer/features/content-fetch/wired-into-tab-manager.ts'

test('content fetch service resolves live tabs and publishes focused prefetch hints outside React', () => {
  const firstHandle = {
    executeJavaScript: async () => 'first',
  }
  const secondHandle = {
    executeJavaScript: async () => 'second',
  }
  let snapshot = {
    activeTabId: 1,
    tabs: [
      { tabId: 1, url: 'https://one.test/', title: 'One' },
      { tabId: 2, url: 'https://two.test/', title: 'Two', displayTitle: 'Second tab' },
    ],
    getWebContentsById: (tabId: number) => (
      tabId === 1 ? firstHandle : tabId === 2 ? secondHandle : null
    ),
  } as unknown as NativeBrowserShellTabsSourceSnapshot
  const listeners = new Set<() => void>()
  const source = {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  let wireOptions: WireContentFetchOptions | null = null
  let unwireCount = 0
  const prefetches: Array<{ tabId: string; url: string; reason: 'tab-focus' }> = []
  const dependencies: RendererContentFetchDependencies = {
    prefetchHint: (request) => { prefetches.push(request) },
    wire: (options) => {
      wireOptions = options
      return () => { unwireCount += 1 }
    },
  }
  const service = new RendererContentFetchService(dependencies)
  const owner = {}

  service.bind(owner, source)
  assert.deepEqual(prefetches, [{
    tabId: 'tab:1',
    url: 'https://one.test/',
    reason: 'tab-focus',
  }])
  assert.equal(wireOptions?.getWebContentsById(2), secondHandle)
  assert.deepEqual(wireOptions?.getCurrentState?.(2), {
    url: 'https://two.test/',
    title: 'Second tab',
  })

  snapshot = { ...snapshot, activeTabId: 2 }
  for (const listener of listeners) listener()
  for (const listener of listeners) listener()
  assert.deepEqual(prefetches.at(-1), {
    tabId: 'tab:2',
    url: 'https://two.test/',
    reason: 'tab-focus',
  })
  assert.equal(prefetches.length, 2)

  snapshot = {
    ...snapshot,
    tabs: snapshot.tabs.map((tab) => (
      tab.tabId === 2 ? { ...tab, url: 'https://two.test/next' } : tab
    )),
  }
  for (const listener of listeners) listener()
  assert.equal(prefetches.at(-1)?.url, 'https://two.test/next')
  assert.deepEqual(wireOptions?.getCurrentState?.(2), {
    url: 'https://two.test/next',
    title: 'Second tab',
  })

  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(unwireCount, 1)
  assert.equal(listeners.size, 0)
  assert.equal(wireOptions?.getWebContentsById(2), null)
})

test('content fetch service replaces stale owners and their extraction resolver', () => {
  const resolvers: WireContentFetchOptions[] = []
  let unwireCount = 0
  const service = new RendererContentFetchService({
    prefetchHint: () => {},
    wire: (options) => {
      resolvers.push(options)
      return () => { unwireCount += 1 }
    },
  })
  const oldOwner = {}
  const currentOwner = {}
  const oldHandle = { executeJavaScript: async () => 'old' }
  const currentHandle = { executeJavaScript: async () => 'current' }
  const createSource = (handle: typeof oldHandle) => ({
    getSnapshot: () => ({
      activeTabId: null,
      tabs: [],
      getWebContentsById: () => handle,
    } as unknown as NativeBrowserShellTabsSourceSnapshot),
    subscribe: () => () => {},
  })

  service.bind(oldOwner, createSource(oldHandle))
  service.bind(currentOwner, createSource(currentHandle))

  assert.equal(unwireCount, 1)
  assert.equal(resolvers[0]?.getWebContentsById(1), null)
  assert.equal(resolvers[1]?.getWebContentsById(1), currentHandle)
  assert.equal(service.release(oldOwner), false)
  assert.equal(service.release(currentOwner), true)
  assert.equal(unwireCount, 2)
})
