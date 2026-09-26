import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeBrowserShellSplitMenuService,
  type NativeBrowserShellSplitMenuHost,
} from '../../src/renderer/features/native-shell/native-browser-shell-split-menu-service.ts'
import type {
  RendererTabSplitMenuApplyRequest,
  RendererTabSplitMenuPresentation,
} from '../../src/renderer/features/tabs/runtime/renderer-tab-split-menu-service.ts'
import {
  NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
  type NativeBrowserShellIntent,
} from '../../src/shared/native-shell/contracts.ts'
import type { SplitWithTabMenuShowRequest } from '../../src/shared/split-with-tab/contracts.ts'
import type { TabSearchHoverPreviewEvent } from '../../src/shared/tab-search/contracts.ts'

function openIntent(): Extract<NativeBrowserShellIntent, { action: 'open-split-menu' }> {
  return {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: 'split-menu-command',
    sourceRevision: 1,
    sourceNativeRevision: 2,
    sourceNativeLayoutRevision: 3,
    shellId: 'native-session-test',
    action: 'open-split-menu',
    tabId: 1,
    cellId: 'leaf-1',
    anchorRect: { x: 100, y: 20, width: 24, height: 24 },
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

function makeApplication() {
  const calls = {
    apply: [] as Array<[
      { action: string; tabId: number | null },
      RendererTabSplitMenuApplyRequest,
    ]>,
    preview: [] as Array<number | null>,
  }
  const presentation: RendererTabSplitMenuPresentation = {
    sourceNativeLayoutRevision: 3,
    sourceNativeRevision: 2,
    tabs: [{
      active: false,
      faviconDataUri: 'data:target.png',
      tabId: 3,
      title: 'Target',
      url: 'https://target.test',
    }],
    commands: [{ action: 'new-tab', label: 'New Tab' }],
  }
  const application = {
    prepare: async () => presentation,
    apply: async (
      response: { action: string; tabId: number | null },
      request: RendererTabSplitMenuApplyRequest,
    ) => {
      calls.apply.push([response, request])
      return true
    },
  }
  return { application, calls }
}

test('split menu service owns prompt lifecycle and commits through split actions', async () => {
  const { application, calls } = makeApplication()
  let request: SplitWithTabMenuShowRequest | null = null
  let previewListener: ((event: TabSearchHoverPreviewEvent) => void) | null = null
  let unsubscribeCount = 0
  const host: NativeBrowserShellSplitMenuHost = {
    hide: async () => true,
    show: async (nextRequest) => {
      request = nextRequest
      previewListener?.({ promptId: nextRequest.promptId, tabId: 3 })
      return { action: 'select', tabId: 3 }
    },
    subscribePreview: (listener) => {
      previewListener = listener
      return () => { unsubscribeCount += 1 }
    },
    reportError: (error) => assert.fail(String(error)),
  }
  const service = new NativeBrowserShellSplitMenuService(
    application,
    host,
    { set: (tabId) => { calls.preview.push(tabId) } },
  )

  await service.open(openIntent())

  assert.ok(request)
  assert.equal(request.coordinateSpace, 'view')
  assert.equal(request.sourceCellId, 'leaf-1')
  assert.equal(request.sourceTabId, 1)
  assert.deepEqual(request.tabs.map((tab) => tab.tabId), [3])
  assert.deepEqual(calls.preview, [3, null])
  assert.deepEqual(calls.apply, [[
    { action: 'select', tabId: 3 },
    {
      sourceCellId: 'leaf-1',
      sourceNativeLayoutRevision: 3,
      sourceNativeRevision: 2,
      sourceTabId: 1,
    },
  ]])
  assert.equal(unsubscribeCount, 1)
})

test('split menu service cancels an in-flight prompt without applying its late response', async () => {
  const { application, calls } = makeApplication()
  const pendingResponse = deferred<{ action: 'select'; tabId: number }>()
  const hiddenPromptIds: string[] = []
  let showCount = 0
  const host: NativeBrowserShellSplitMenuHost = {
    hide: async ({ promptId }) => {
      hiddenPromptIds.push(promptId)
      return true
    },
    show: async () => {
      showCount += 1
      return pendingResponse.promise
    },
    subscribePreview: () => () => {},
    reportError: (error) => assert.fail(String(error)),
  }
  const service = new NativeBrowserShellSplitMenuService(
    application,
    host,
    { set: (tabId) => { calls.preview.push(tabId) } },
  )

  const first = service.open(openIntent())
  await flushPromises()
  await service.open(openIntent())
  assert.equal(showCount, 1)

  service.dispose()
  assert.equal(hiddenPromptIds.length, 1)
  pendingResponse.resolve({ action: 'select', tabId: 3 })
  await first

  assert.deepEqual(calls.apply, [])
  assert.deepEqual(calls.preview, [null])
})
