import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeBrowserShellTabSearchService,
  type NativeBrowserShellTabSearchActions,
  type NativeBrowserShellTabSearchHost,
} from '../../src/renderer/features/native-shell/native-browser-shell-tab-search-service.ts'
import {
  NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
  type NativeBrowserShellIntent,
} from '../../src/shared/native-shell/contracts.ts'
import type {
  TabSearchHoverPreviewEvent,
  TabSearchPopoverShowRequest,
  TabSearchPopoverShowResponse,
} from '../../src/shared/tab-search/contracts.ts'

function openIntent(): Extract<NativeBrowserShellIntent, { action: 'open-tab-search' }> {
  return {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: 'tab-search-command',
    sourceRevision: 1,
    sourceNativeRevision: 2,
    sourceNativeLayoutRevision: 3,
    shellId: 'native-session-test',
    action: 'open-tab-search',
    anchorRect: { x: 12, y: 64, width: 200, height: 28 },
  }
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

async function flushPromises(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

function makeActions() {
  const calls = {
    add: [] as Array<string | undefined>,
    preview: [] as Array<number | null>,
    restore: [] as Array<{ id: string; type?: 'tab' | 'tabGroup' | 'window' }>,
    select: [] as number[],
  }
  const actions: NativeBrowserShellTabSearchActions = {
    activeTabId: 2,
    tabs: [
      { tabId: 1, title: 'One', url: 'https://one.test', favicons: [] },
      { tabId: 2, title: 'Two', url: 'https://two.test', favicons: [] },
    ] as NativeBrowserShellTabSearchActions['tabs'],
    addTab: async (url) => { calls.add.push(url) },
    restoreRecentlyClosedEntry: async (target) => { calls.restore.push(target) },
    setActiveTab: async (tabId) => { calls.select.push(tabId) },
  }
  return { actions, calls }
}

test('tab search service owns prompt lifetime, preview, and semantic selection', async () => {
  const { actions, calls } = makeActions()
  let request: TabSearchPopoverShowRequest | null = null
  let previewListener: ((event: TabSearchHoverPreviewEvent) => void) | null = null
  let unsubscribeCount = 0
  const host: NativeBrowserShellTabSearchHost = {
    hide: async () => true,
    loadRecentlyClosed: async () => [{
      id: 'closed-1',
      type: 'tab',
      title: 'Closed',
      url: 'https://closed.test',
      tabCount: 1,
    }],
    prepareFavicons: async (tabs) => {
      assert.deepEqual(tabs.map((tab) => tab.tabId), [1, 2])
    },
    reportError: (error) => assert.fail(String(error)),
    show: async (nextRequest) => {
      request = nextRequest
      previewListener?.({ promptId: nextRequest.promptId, tabId: 1 })
      return { action: 'select', tabId: 1 }
    },
    subscribePreview: (listener) => {
      previewListener = listener
      return () => { unsubscribeCount += 1 }
    },
  }
  const service = new NativeBrowserShellTabSearchService(
    () => actions,
    host,
    { set: (tabId) => { calls.preview.push(tabId) } },
  )

  await service.open(openIntent())

  assert.ok(request)
  assert.equal(request.placement, 'above')
  assert.equal(request.presentationTarget, 'native-shell-tab-search-control')
  assert.equal(request.tabs[1]?.active, true)
  assert.equal(request.recentlyClosedEntries?.[0]?.id, 'closed-1')
  assert.deepEqual(calls.preview, [1, null])
  assert.deepEqual(calls.select, [1])
  assert.equal(unsubscribeCount, 1)
})

test('tab search service suppresses duplicate prompts and ignores a disposed response', async () => {
  const { actions, calls } = makeActions()
  const pendingResponse = deferred<TabSearchPopoverShowResponse>()
  const hiddenPromptIds: string[] = []
  let showCount = 0
  const host: NativeBrowserShellTabSearchHost = {
    hide: async ({ promptId }) => {
      hiddenPromptIds.push(promptId)
      return true
    },
    loadRecentlyClosed: async () => [],
    prepareFavicons: async () => {},
    reportError: (error) => assert.fail(String(error)),
    show: async () => {
      showCount += 1
      return pendingResponse.promise
    },
    subscribePreview: () => () => {},
  }
  const service = new NativeBrowserShellTabSearchService(
    () => actions,
    host,
    { set: (tabId) => { calls.preview.push(tabId) } },
  )

  const first = service.open(openIntent())
  await flushPromises()
  await service.open(openIntent())
  assert.equal(showCount, 1)

  service.dispose()
  assert.equal(hiddenPromptIds.length, 1)
  pendingResponse.resolve({ action: 'select', tabId: 1 })
  await first

  assert.deepEqual(calls.select, [])
  assert.deepEqual(calls.preview, [null])
})
