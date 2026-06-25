import assert from 'node:assert/strict'
import test from 'node:test'

import { createNewtabCommandHandlers } from '../../src/renderer/features/tabs/internal-pages/newtab-command-handlers'

const CONTENT_VIEW_INTERNAL_PAGE_CHANNEL = '__electron_contentview_internal_page__'

type Listener = (event: unknown) => void

function createFakeCommandHost() {
  const listeners = new Map<string, Set<Listener>>()
  const openedUrls: unknown[] = []
  const started: unknown[] = []
  const splitUrls: string[] = []
  const terminalCommandRunningEvents: unknown[] = []
  const terminalFocusEvents: unknown[] = []
  const defaultBrowserSetRequests: unknown[] = []
  const activeWebContents = {
    id: 42,
    url: 'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/chat/index.html',
    loadURL: () => {},
    internalPages: {
      refreshInfo: async () => undefined,
      onMessage: () => () => {},
    },
    addEventListener(type: string, listener: Listener) {
      const bucket = listeners.get(type) ?? new Set<Listener>()
      bucket.add(listener)
      listeners.set(type, bucket)
    },
    removeEventListener(type: string, listener: Listener) {
      listeners.get(type)?.delete(listener)
    },
  }
  const handlers = createNewtabCommandHandlers({
    activeWebContents: activeWebContents as never,
    state: {
      lastInternalPageMessage: null,
      handledCommandUrls: new Set(),
      handledDefaultBrowserRequestIds: new Set(),
    },
    onOpenUrl: (url, options) => {
      openedUrls.push({ url, options })
    },
    onOpenUrlInSplit: (url) => {
      splitUrls.push(url)
    },
    onCloseBrowserTab: () => {},
    onTerminalCommandRunningChanged: (request) => {
      terminalCommandRunningEvents.push(request)
    },
    onTerminalFocusChanged: (request) => {
      terminalFocusEvents.push(request)
    },
    onStartChat: (request) => {
      started.push(request)
    },
    onAttachFiles: () => {},
    onAttachProject: () => {},
    onRemoveProject: () => {},
    onSelectRecentProject: () => {},
    onDefaultBrowserStatusRequest: () => ({ isDefault: false, canPrompt: true }),
    onSetDefaultBrowser: () => {
      defaultBrowserSetRequests.push({})
      return { isDefault: false, canPrompt: true, success: false }
    },
    onReady: () => {},
  })

  return {
    handlers,
    openedUrls,
    splitUrls,
    started,
    terminalCommandRunningEvents,
    terminalFocusEvents,
    defaultBrowserSetRequests,
    dispatchRaw(payload: unknown) {
      for (const listener of listeners.get('ipc-message') ?? []) {
        listener({
          channel: CONTENT_VIEW_INTERNAL_PAGE_CHANNEL,
          args: payload,
        })
      }
    },
  }
}

test('newtab default-browser command dedupes bridge replays', () => {
  const { handlers, defaultBrowserSetRequests } = createFakeCommandHost()
  const message = [{
    kind: 'message',
    channel: 'newtab:set-default-browser',
    args: { requestId: 'default-browser-test' },
  }]

  assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, message), true)
  assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, message), true)
  assert.equal(defaultBrowserSetRequests.length, 1)
})

test('newtab default-browser hash fallback survives missing typed bridge', () => {
  const { handlers, defaultBrowserSetRequests } = createFakeCommandHost()
  const requestId = 'default-browser-fallback'
  const fallbackUrl = `sol://chat/#set-default-browser-123?requestId=${requestId}`

  assert.equal(handlers.observeStateUrl(fallbackUrl), true)
  assert.equal(defaultBrowserSetRequests.length, 1)
  assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:set-default-browser',
    args: { requestId },
  }]), true)
  assert.equal(defaultBrowserSetRequests.length, 1)
})

test('newtab start-chat accepts Sol Core extension internal-page envelopes', () => {
  const { handlers, started } = createFakeCommandHost()

  const handled = handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:start-chat',
    args: {
      prompt: 'make the send chat button green',
      runtime: {
        provider: 'pi',
        model: 'openai-codex/gpt-5.5',
      },
    },
  }])

  assert.equal(handled, true)
  assert.deepEqual(started, [{
    prompt: 'make the send chat button green',
    browserTabId: 42,
    navigationMode: 'replace',
    runtime: {
      provider: 'pi',
      model: 'openai-codex/gpt-5.5',
    },
    mentionContexts: undefined,
    htmlContent: undefined,
    imageAttachments: undefined,
  }])
})

test('newtab open-url can request fullscreen promotion from Sol Core extension envelopes', () => {
  const { handlers, openedUrls } = createFakeCommandHost()

  const handled = handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:open-url',
    args: {
      fullscreen: true,
      url: 'sol://terminal/?scopeId=scope-1&conversationId=chat-1&terminalInstanceId=term-1',
    },
  }])

  assert.equal(handled, true)
  assert.deepEqual(openedUrls, [{
    url: 'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/terminal/index.html?scopeId=scope-1&conversationId=chat-1&terminalInstanceId=term-1',
    options: { fullscreen: true },
  }])
})

test('newtab split-url accepts Sol Core extension internal-page envelopes', () => {
  const { handlers, splitUrls } = createFakeCommandHost()

  const handled = handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:open-url-in-split',
    args: {
      url: 'sol://terminal/?scopeId=scope-1&conversationId=chat-1&terminalInstanceId=term-1',
    },
  }])

  assert.equal(handled, true)
  assert.deepEqual(splitUrls, [
    'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/terminal/index.html?scopeId=scope-1&conversationId=chat-1&terminalInstanceId=term-1',
  ])
})

test('terminal focus accepts Sol Core extension internal-page envelopes', () => {
  const { handlers, terminalFocusEvents } = createFakeCommandHost()

  const handled = handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'terminal:focus-changed',
    args: { focused: true },
  }])

  assert.equal(handled, true)
  assert.deepEqual(terminalFocusEvents, [{
    browserTabId: 42,
    focused: true,
  }])
})

test('terminal command running state accepts Sol Core extension internal-page envelopes', () => {
  const { handlers, terminalCommandRunningEvents } = createFakeCommandHost()

  const handled = handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'terminal:command-running-changed',
    args: { running: true },
  }])

  assert.equal(handled, true)
  assert.deepEqual(terminalCommandRunningEvents, [{
    browserTabId: 42,
    running: true,
  }])
})

test('newtab start-chat subscribes to raw Sol Core extension ipc envelopes', async () => {
  const { handlers, started, dispatchRaw } = createFakeCommandHost()
  const unsubscribe = await handlers.subscribe()

  dispatchRaw([{
    kind: 'message',
    channel: 'newtab:start-chat',
    args: {
      prompt: 'ship it',
    },
  }])
  unsubscribe()
  dispatchRaw([{
    kind: 'message',
    channel: 'newtab:start-chat',
    args: {
      prompt: 'after unsubscribe',
    },
  }])

  assert.equal(started.length, 1)
  assert.deepEqual(started[0], {
    prompt: 'ship it',
    browserTabId: 42,
    navigationMode: 'replace',
    runtime: undefined,
    mentionContexts: undefined,
    htmlContent: undefined,
    imageAttachments: undefined,
  })
})
