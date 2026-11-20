import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import {
  PREFETCH_SETTLE_MS,
  RendererContentFetchService,
  type RendererContentFetchDependencies,
} from '../../src/renderer/features/content-fetch/renderer-content-fetch-service.ts'
import type { WireContentFetchOptions } from '../../src/renderer/features/content-fetch/wired-into-tab-manager.ts'

const CHAT_TAB = 9
const CHAT_URL = 'radius://chat/?id=chat-1'

type TestTab = { tabId: number; url: string; title?: string; displayTitle?: string; loading?: boolean; discarded?: boolean }

function snapshotOf(
  tabs: TestTab[],
  visibleTabIds: number[],
  getWebContentsById: (tabId: number) => unknown = () => null,
): NativeBrowserShellTabsSourceSnapshot {
  return {
    activeTabId: visibleTabIds.at(-1) ?? null,
    tabs: tabs.map((tab) => ({ title: '', loading: false, discarded: false, ...tab })),
    tabSlots: [{
      slotId: 'slot-1',
      active: true,
      split: visibleTabIds.length > 1,
      leaves: visibleTabIds.map((tabId) => ({ kind: 'leaf', id: `cell-${tabId}`, tabId })),
    }],
    getWebContentsById,
  } as unknown as NativeBrowserShellTabsSourceSnapshot
}

/** A service wired to a source and timers the test drives by hand. */
function harness(initial: NativeBrowserShellTabsSourceSnapshot, chatReadsPageContent = () => true) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  const source = {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const prefetches: Array<{ tabId: string; url: string; reason: 'chat-context' }> = []
  const timers = new Map<number, { callback: () => void; delayMs: number }>()
  let nextTimer = 0
  let wireOptions: WireContentFetchOptions | null = null
  let unwireCount = 0
  const dependencies: RendererContentFetchDependencies = {
    prefetchHint: (request) => { prefetches.push(request) },
    wire: (options) => {
      wireOptions = options
      return () => { unwireCount += 1 }
    },
    chatReadsPageContent,
    setTimer: (callback, delayMs) => {
      nextTimer += 1
      timers.set(nextTimer, { callback, delayMs })
      return nextTimer
    },
    clearTimer: (timer) => { timers.delete(timer as number) },
  }
  const service = new RendererContentFetchService(dependencies)
  const owner = {}
  service.bind(owner, source)
  return {
    service,
    owner,
    source,
    prefetches,
    timers,
    listeners,
    wire: () => wireOptions,
    unwireCount: () => unwireCount,
    update: (next: NativeBrowserShellTabsSourceSnapshot) => {
      snapshot = next
      for (const listener of listeners) listener()
    },
    /** Let the settle delay elapse. */
    settle: () => {
      const pending = [...timers.values()]
      timers.clear()
      for (const timer of pending) timer.callback()
    },
  }
}

const PAGE: TestTab = { tabId: 1, url: 'https://one.test/', title: 'One' }
const CHAT: TestTab = { tabId: CHAT_TAB, url: CHAT_URL, title: 'Chat' }

test('content fetch service resolves live tabs for page reads', () => {
  const secondHandle = { executeJavaScript: async () => 'second' }
  const h = harness(snapshotOf(
    [PAGE, { tabId: 2, url: 'https://two.test/', title: 'Two', displayTitle: 'Second tab' }],
    [1],
    (tabId) => (tabId === 2 ? secondHandle : null),
  ))

  assert.equal(h.wire()?.getWebContentsById(2), secondHandle)
  assert.deepEqual(h.wire()?.getCurrentState?.(2), { url: 'https://two.test/', title: 'Second tab' })

  assert.equal(h.service.release({}), false)
  assert.equal(h.service.release(h.owner), true)
  assert.equal(h.unwireCount(), 1)
  assert.equal(h.listeners.size, 0)
  assert.equal(h.timers.size, 0, 'a pending prefetch is cancelled with the binding')
  assert.equal(h.wire()?.getWebContentsById(2), null)
})

test('a page nobody is chatting beside is not read ahead', () => {
  const h = harness(snapshotOf([PAGE, CHAT], [1]))
  h.settle()

  h.update(snapshotOf([{ ...PAGE, url: 'https://one.test/next' }, CHAT], [1]))
  h.settle()

  assert.deepEqual(h.prefetches, [])
})

test('a loaded page beside a chat is hinted once, after its updates settle', () => {
  const h = harness(snapshotOf([PAGE, CHAT], [1, CHAT_TAB]))

  assert.deepEqual(h.prefetches, [], 'nothing is sent before the settle delay')
  assert.deepEqual([...h.timers.values()].map((timer) => timer.delayMs), [PREFETCH_SETTLE_MS])

  // A burst of updates is one read, not one per update.
  h.update(snapshotOf([{ ...PAGE, title: 'One (1)' }, CHAT], [1, CHAT_TAB]))
  h.update(snapshotOf([{ ...PAGE, title: 'One (2)' }, CHAT], [1, CHAT_TAB]))
  assert.equal(h.timers.size, 1)
  h.settle()

  assert.deepEqual(h.prefetches, [{ tabId: 'tab:1', url: 'https://one.test/', reason: 'chat-context' }])

  h.update(snapshotOf([{ ...PAGE, title: 'One (3)' }, CHAT], [1, CHAT_TAB]))
  h.settle()
  assert.equal(h.prefetches.length, 1, 'the same page is not hinted again while it stays on screen')
})

test('a page is hinted when it finishes loading, not while it loads', () => {
  const h = harness(snapshotOf([{ ...PAGE, loading: true }, CHAT], [1, CHAT_TAB]))
  h.settle()
  assert.deepEqual(h.prefetches, [])

  h.update(snapshotOf([PAGE, CHAT], [1, CHAT_TAB]))
  h.settle()
  assert.deepEqual(h.prefetches.map((hint) => hint.url), ['https://one.test/'])
})

test('a navigation is a new page, and a page that comes back is hinted again', () => {
  const h = harness(snapshotOf([PAGE, CHAT], [1, CHAT_TAB]))
  h.settle()

  h.update(snapshotOf([{ ...PAGE, url: 'https://one.test/next' }, CHAT], [1, CHAT_TAB]))
  h.settle()
  assert.deepEqual(h.prefetches.map((hint) => hint.url), ['https://one.test/', 'https://one.test/next'])

  h.update(snapshotOf([{ ...PAGE, url: 'https://one.test/next' }, CHAT], [CHAT_TAB]))
  h.settle()
  h.update(snapshotOf([{ ...PAGE, url: 'https://one.test/next' }, CHAT], [1, CHAT_TAB]))
  h.settle()
  assert.deepEqual(h.prefetches.map((hint) => hint.url), [
    'https://one.test/',
    'https://one.test/next',
    'https://one.test/next',
  ])
})

test('a chat that reads pages with its own tools does not trigger a prefetch', () => {
  const asked: number[] = []
  const h = harness(snapshotOf([PAGE, CHAT], [1, CHAT_TAB]), (chatTabId) => {
    asked.push(chatTabId)
    return false
  })
  h.settle()

  assert.deepEqual(h.prefetches, [])
  assert.deepEqual(asked, [CHAT_TAB])
})

test('only web pages are read ahead', () => {
  const h = harness(snapshotOf([
    { tabId: 1, url: 'radius://settings/' },
    { tabId: 2, url: 'file:///Users/someone/notes.html' },
    { tabId: 3, url: 'about:blank' },
    { tabId: 4, url: 'https://four.test/', discarded: true },
    { tabId: 5, url: 'https://five.test/' },
    CHAT,
  ], [1, 2, 3, 4, 5, CHAT_TAB]))
  h.settle()

  assert.deepEqual(h.prefetches.map((hint) => hint.tabId), ['tab:5'])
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
    chatReadsPageContent: () => true,
    setTimer: () => 0,
    clearTimer: () => {},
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
