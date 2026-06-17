import assert from 'node:assert/strict'
import test from 'node:test'

import { createNewtabCommandHandlers } from '../../src/renderer/features/tabs/internal-pages/newtab-command-handlers'

const CONTENT_VIEW_INTERNAL_PAGE_CHANNEL = '__electron_contentview_internal_page__'

type Listener = (event: unknown) => void

function createFakeCommandHost() {
  const listeners = new Map<string, Set<Listener>>()
  const started: unknown[] = []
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
    },
    onOpenUrl: () => {},
    onStartChat: (request) => {
      started.push(request)
    },
    onAttachFiles: () => {},
    onAttachProject: () => {},
    onRemoveProject: () => {},
    onSelectRecentProject: () => {},
    onDefaultBrowserStatusRequest: () => ({ isDefault: false, canPrompt: true }),
    onSetDefaultBrowser: () => ({ ok: true }) as never,
    onReady: () => {},
  })

  return {
    handlers,
    started,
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
