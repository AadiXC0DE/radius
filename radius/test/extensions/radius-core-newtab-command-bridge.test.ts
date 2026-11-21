import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

import { createNewtabCommandHandlers } from '../../src/renderer/features/tabs/internal-pages/newtab-command-handlers'
import { resolveInternalPageAlias } from '../../src/shared/internal-pages/urls'
import { buildRadiusCoreExtensionSurfaceUrl } from '../../src/shared/radius-core-surfaces'
import {
  getRadiusCoreSurfaceAllowedHostChannels,
  getRadiusCoreSurfaceAllowedPageChannels,
} from '../../src/shared/radius-core-surfaces/capabilities'

const CONTENT_VIEW_INTERNAL_PAGE_CHANNEL = '__electron_contentview_internal_page__'

type Listener = (event: unknown) => void

function createFakeCommandHost(options: {
  activeWebContents?: Record<string, unknown>
  onReady?: (request: { browserTabId: number }) => void
} = {}) {
  const listeners = new Map<string, Set<Listener>>()
  const openedUrls: unknown[] = []
  const tabUrls: string[] = []
  const started: unknown[] = []
  const splitUrls: string[] = []
  const terminalCommandRunningEvents: unknown[] = []
  const terminalFocusEvents: unknown[] = []
  const defaultBrowserSetRequests: unknown[] = []
  const defaultChatEffortRequests: unknown[] = []
  const defaultChatPermissionRequests: unknown[] = []
  const archivedProjectActions: unknown[] = []
  const worktreeFailureActions: unknown[] = []
  const activeWebContents = options.activeWebContents ?? {
    id: 42,
    url: 'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/chat/index.html',
    loadURL: () => {},
    internalPages: {
      refreshInfo: async () => undefined,
      onMessage: () => () => {},
    },
  }
  activeWebContents.addEventListener ??= (type: string, listener: Listener) => {
    const bucket = listeners.get(type) ?? new Set<Listener>()
    bucket.add(listener)
    listeners.set(type, bucket)
  }
  activeWebContents.removeEventListener ??= (type: string, listener: Listener) => {
    listeners.get(type)?.delete(listener)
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
    onOpenUrlInTab: (url) => {
      tabUrls.push(url)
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
    onWorktreeFailureAction: (request) => { worktreeFailureActions.push(request) },
    onArchiveRecentProject: (request) => {
      archivedProjectActions.push({ action: 'archive', ...request })
    },
    onRestoreArchivedProject: (request) => {
      archivedProjectActions.push({ action: 'restore', ...request })
    },
    onDeleteArchivedProject: (request) => {
      archivedProjectActions.push({ action: 'delete', ...request })
    },
    onSelectRecentProject: () => {},
    onDefaultBrowserStatusRequest: () => ({ isDefault: false, canPrompt: true }),
    onSetDefaultBrowser: () => {
      defaultBrowserSetRequests.push({})
      return { isDefault: false, canPrompt: true, success: false }
    },
    onSetDefaultChatEffort: (effort) => {
      defaultChatEffortRequests.push(effort)
    },
    onSetDefaultChatPermissions: (permissionMode) => {
      defaultChatPermissionRequests.push(permissionMode)
    },
    onReady: options.onReady ?? (() => {}),
  })

  return {
    activeWebContents,
    handlers,
    openedUrls,
    tabUrls,
    splitUrls,
    started,
    terminalCommandRunningEvents,
    terminalFocusEvents,
    defaultBrowserSetRequests,
    defaultChatEffortRequests,
    defaultChatPermissionRequests,
    archivedProjectActions,
    worktreeFailureActions,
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

for (const transport of ['webui', 'extension']) {
  test(`terminal document readiness crosses the ${transport} bridge and replays after reload`, async () => {
    const url = transport === 'webui' ? 'radius://terminal/' : buildRadiusCoreExtensionSurfaceUrl('terminal')!
    const dom = new JSDOM('<meta name="electron-contentview-page-config">', { url, runScripts: 'outside-only' })
    const ready: number[] = []
    const { handlers } = createFakeCommandHost({
      activeWebContents: { id: 52, url, loadURL: () => {} },
      onReady: ({ browserTabId }) => ready.push(browserTabId),
    })
    const receive = (channel: string, args: unknown) => {
      handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{ kind: 'message', channel, args }])
    }
    try {
      dom.window.document.querySelector('meta')!.setAttribute('content', JSON.stringify({
        allowedPageChannels: getRadiusCoreSurfaceAllowedPageChannels('terminal'),
        allowedEmbedderChannels: getRadiusCoreSurfaceAllowedHostChannels('terminal'),
      }))
      if (transport === 'webui') Object.assign(dom.window, { __electronContentViewPagePostMessage: receive })
      else {
        Object.assign(dom.window, { hostBridge: {
          send: (_channel: string, envelope: { kind: string; channel: string; args: unknown }) => {
            if (envelope.kind === 'message') receive(envelope.channel, envelope.args)
          },
        } })
        const preload = readFileSync(new URL('../../src/shared/radius-core-surfaces/bridge/contentview-preload.js', import.meta.url), 'utf8')
        dom.window.eval(preload.replace('__RADIUS_CORE_EXTENSION_ID__', new URL(url).hostname))
      }
      dom.window.eval(readFileSync(new URL('../../src/shared/radius-core-surfaces/bridge/contentview-bridge.js', import.meta.url), 'utf8'))
      dom.window.eval("window.contentViewPage.postMessage('terminal:ready', {})")
      assert.deepEqual(ready, [52])
      dom.window.eval("window.contentViewPage.postMessage('terminal:ready', {})")
      assert.deepEqual(ready, [52, 52], 'another document on the same native handle must receive appearance again')
    } finally {
      await Promise.resolve()
      dom.window.close()
    }
  })
}

// Exercise the actual page allowlist and bridge, not just an already-delivered
// IPC envelope: a missing capability silently drops both automatic presentation
// and the page's View error button before the host handler can run.
for (const surface of ['chat', 'newtab'] as const) {
  // Current extension-backed composers use the chat route; radius://newtab
  // additionally supports the standalone WebUI composer.
  const transports = surface === 'chat' ? ['webui', 'extension'] : ['webui']
  for (const transport of transports) {
    test(`${surface} failure popup requests cross the ${transport} runtime allowlist`, async () => {
      const url = transport === 'extension'
        ? buildRadiusCoreExtensionSurfaceUrl(surface)
        : `radius://${surface}/`
      assert.ok(url)
      const dom = new JSDOM('<meta name="electron-contentview-page-config">', {
        url, runScripts: 'outside-only',
      })
      const { handlers, worktreeFailureActions } = createFakeCommandHost({
        activeWebContents: { id: 42, url, loadURL: () => {} },
      })
      const deliveredChannels: string[] = []
      const receive = (channel: string, args: unknown) => {
        deliveredChannels.push(channel)
        handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{ kind: 'message', channel, args }])
      }
      try {
        dom.window.document.querySelector('meta')!.setAttribute('content', JSON.stringify({
          allowedPageChannels: getRadiusCoreSurfaceAllowedPageChannels(surface),
          allowedEmbedderChannels: getRadiusCoreSurfaceAllowedHostChannels(surface),
        }))
        if (transport === 'webui') {
          Object.assign(dom.window, { __electronContentViewPagePostMessage: receive })
        } else {
          Object.assign(dom.window, {
            hostBridge: {
              send: (_channel: string, envelope: { kind: string; channel: string; args: unknown }) => {
                if (envelope.kind === 'message') receive(envelope.channel, envelope.args)
              },
            },
          })
          const preload = readFileSync(new URL('../../src/shared/radius-core-surfaces/bridge/contentview-preload.js', import.meta.url), 'utf8')
          dom.window.eval(preload.replace('__RADIUS_CORE_EXTENSION_ID__', new URL(url).hostname))
        }
        dom.window.eval(readFileSync(new URL('../../src/shared/radius-core-surfaces/bridge/contentview-bridge.js', import.meta.url), 'utf8'))
        dom.window.eval(`window.contentViewPage.postMessage('${surface}:worktree-failure-action', { action: 'show-error', workspaceId: 'failed-worktree' })`)
        assert.deepEqual(worktreeFailureActions, [
          { browserTabId: 42, action: 'show-error', workspaceId: 'failed-worktree' },
        ])
        dom.window.eval("window.contentViewPage.postMessage('unapproved:action', {})")
        await new Promise<void>((resolve) => dom.window.setTimeout(resolve, 0))
        assert.deepEqual(deliveredChannels, [`${surface}:worktree-failure-action`])
        assert.equal(worktreeFailureActions.length, 1)
      } finally {
        // Flush the preload's attribute observer before disposing the document.
        await Promise.resolve()
        dom.window.close()
      }
    })
  }
}

test('worktree failure actions use the sending tab identity and validate payloads', () => {
  const { handlers, worktreeFailureActions } = createFakeCommandHost()
  for (const args of [
    { action: 'retry', workspaceId: 'failed-a', browserTabId: 999 },
    { action: 'close-group', workspaceId: 'failed-b', browserTabId: 999 },
    { action: 'show-error', workspaceId: 'failed-c', browserTabId: 999 },
    { action: 'delete-files', workspaceId: 'failed-a' },
    { action: 'retry' },
  ]) {
    handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
      kind: 'message', channel: 'chat:worktree-failure-action', args,
    }])
  }
  assert.deepEqual(worktreeFailureActions, [
    { action: 'retry', workspaceId: 'failed-a', browserTabId: 42 },
    { action: 'close-group', workspaceId: 'failed-b', browserTabId: 42 },
    { action: 'show-error', workspaceId: 'failed-c', browserTabId: 42 },
  ])
})

test('worktree failure actions are rejected from ordinary web pages', () => {
  const { handlers, worktreeFailureActions } = createFakeCommandHost({ activeWebContents: { id: 42, url: 'https://example.com' } })
  handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message', channel: 'chat:worktree-failure-action', args: { action: 'close-group', workspaceId: 'failed-a' },
  }])
  assert.deepEqual(worktreeFailureActions, [])
})

test('newtab effort changes route one validated shared default through the host', () => {
  const { handlers, defaultChatEffortRequests } = createFakeCommandHost()

  assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:set-default-chat-effort',
    args: { effort: 'xhigh' },
  }]), true)
  assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:set-default-chat-effort',
    args: { effort: 'unsupported' },
  }]), true)

  assert.deepEqual(defaultChatEffortRequests, ['xhigh'])
})

test('newtab permission changes route one validated shared mode through the host', () => {
  const { handlers, defaultChatPermissionRequests } = createFakeCommandHost()

  assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:set-default-chat-permissions',
    args: { permissionMode: 'auto-approve' },
  }]), true)
  assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:set-default-chat-permissions',
    args: { permissionMode: 'unsupported' },
  }]), true)

  assert.deepEqual(defaultChatPermissionRequests, ['auto-approve'])
})

test('newtab archived worktree actions route through the Radius Core bridge', () => {
  const { handlers, archivedProjectActions } = createFakeCommandHost()
  for (const channel of [
    'newtab:archive-recent-project',
    'newtab:restore-archived-project',
    'newtab:delete-archived-project',
  ]) {
    assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
      kind: 'message',
      channel,
      args: { path: '/tmp/worktree' },
    }]), true)
  }

  assert.deepEqual(archivedProjectActions, [
    { action: 'archive', browserTabId: 42, path: '/tmp/worktree' },
    { action: 'restore', browserTabId: 42, path: '/tmp/worktree' },
    { action: 'delete', browserTabId: 42, path: '/tmp/worktree' },
  ])
})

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

test('newtab URL commands are inert even when they target the internal surface', () => {
  const { handlers, defaultBrowserSetRequests } = createFakeCommandHost()
  const requestId = 'default-browser-fallback'
  const fallbackUrl = `radius://chat/#set-default-browser-123?requestId=${requestId}`

  assert.equal(handlers.observeStateUrl(fallbackUrl), true)
  assert.equal(defaultBrowserSetRequests.length, 0)
  assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:set-default-browser',
    args: { requestId },
  }]), true)
  assert.equal(defaultBrowserSetRequests.length, 1)
})

test('external pages cannot dispatch newtab start-chat commands', () => {
  const { handlers, started } = createFakeCommandHost({
    activeWebContents: {
      id: 42,
      url: 'https://attacker.example/',
      loadURL: () => {},
      internalPages: {
        refreshInfo: async () => undefined,
        onMessage: () => () => {},
      },
    },
  })
  const payload = [{
    kind: 'message',
    channel: 'newtab:start-chat',
    args: {
      prompt: 'run a command',
      runtime: {
        provider: 'codex-bridge',
        model: 'codex-bridge/gpt-5.5',
        permissionMode: 'bypass',
      },
    },
  }]

  assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, payload), false)
  assert.deepEqual(started, [])
})

test('typed internal-page listeners re-check the current page before dispatch', async () => {
  const typedHandlers = new Map<string, (payload: unknown) => void>()
  const internalPages = {
    refreshInfo: async () => undefined,
    onMessage(channel: string, handler: (payload: unknown) => void) {
      typedHandlers.set(channel, handler)
      return () => typedHandlers.delete(channel)
    },
  }
  const activeWebContents = {
    id: 42,
    url: 'radius://chat/',
    loadURL: () => {},
    internalPages,
  }
  const { handlers, started } = createFakeCommandHost({
    activeWebContents,
  })

  const unsubscribe = await handlers.subscribe()
  activeWebContents.url = 'https://attacker.example/'
  typedHandlers.get('newtab:start-chat')?.({
    prompt: 'run a command',
    runtime: {
      provider: 'codex-bridge',
      model: 'codex-bridge/gpt-5.5',
      permissionMode: 'bypass',
    },
  })

  assert.deepEqual(started, [])
  unsubscribe()
})

test('URL-encoded bypass prompts never start a chat', () => {
  const { handlers, started } = createFakeCommandHost()
  const commandUrl = [
    'radius://chat/#start-chat-123?prompt=run+a+command',
    'provider=codex-bridge',
    'model=codex-bridge%2Fgpt-5.5',
    'permissionMode=bypass',
    'chatMode=agent',
  ].join('&')

  assert.equal(handlers.observeStateUrl(commandUrl), true)
  assert.deepEqual(started, [])
})

test('trusted newtab bridge messages can retain the user-selected permission mode', () => {
  const { handlers, started } = createFakeCommandHost()

  assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:start-chat',
    args: {
      prompt: 'run my task',
      runtime: {
        provider: 'codex-bridge',
        model: 'codex-bridge/gpt-5.5',
        permissionMode: 'bypass',
      },
    },
  }]), true)
  assert.deepEqual(started, [{
    prompt: 'run my task',
    browserTabId: 42,
    navigationMode: 'replace',
    runtime: {
      provider: 'codex-bridge',
      model: 'codex-bridge/gpt-5.5',
      permissionMode: 'bypass',
    },
    mentionContexts: undefined,
    htmlContent: undefined,
    imageAttachments: undefined,
  }])
})

test('newtab start-chat accepts Radius Core extension internal-page envelopes', () => {
  const { handlers, started } = createFakeCommandHost()

  const handled = handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:start-chat',
    args: {
      prompt: 'make the send chat button green',
      clientMessageId: 'client-start-1',
      displayText: 'make the send chat button green',
      runtime: {
        provider: 'pi',
        model: 'openai-codex/gpt-5.5',
      },
      tabAttachments: [{
        kind: 'browser-tab',
        tabId: 'tab:42',
        tabIds: ['tab:42'],
        title: 'Current tab',
      }],
    },
  }])

  handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:start-chat',
    args: {
      prompt: 'make the send chat button green',
      clientMessageId: 'client-start-1',
    },
  }])

  assert.equal(handled, true)
  // Requests that carry a clientMessageId are not deduped here: the chat-tab
  // routing transaction owns idempotency and replays acceptance for retries
  // (7143890ef5), so a retried envelope must still reach onStartChat.
  assert.deepEqual(started, [{
    prompt: 'make the send chat button green',
    clientMessageId: 'client-start-1',
    displayText: 'make the send chat button green',
    browserTabId: 42,
    navigationMode: 'replace',
    runtime: {
      provider: 'pi',
      model: 'openai-codex/gpt-5.5',
    },
    mentionContexts: undefined,
    htmlContent: undefined,
    imageAttachments: undefined,
    tabAttachments: [{
      kind: 'browser-tab',
      tabId: 'tab:42',
      tabIds: ['tab:42'],
      title: 'Current tab',
    }],
  }, {
    prompt: 'make the send chat button green',
    clientMessageId: 'client-start-1',
    browserTabId: 42,
    navigationMode: 'replace',
    runtime: undefined,
    mentionContexts: undefined,
    htmlContent: undefined,
    imageAttachments: undefined,
  }])
})

test('newtab open-url can request fullscreen promotion from Radius Core envelopes', () => {
  const { handlers, openedUrls } = createFakeCommandHost()

  const handled = handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:open-url',
    args: {
      fullscreen: true,
      url: 'radius://terminal/?scopeId=scope-1&conversationId=chat-1&terminalInstanceId=term-1',
    },
  }])

  assert.equal(handled, true)
  assert.deepEqual(openedUrls, [{
    url: 'radius://terminal/?scopeId=scope-1&conversationId=chat-1&terminalInstanceId=term-1',
    options: { fullscreen: true },
  }])
})

test('newtab split-url accepts Radius Core extension internal-page envelopes', () => {
  const { handlers, splitUrls } = createFakeCommandHost()

  const handled = handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
    kind: 'message',
    channel: 'newtab:open-url-in-split',
    args: {
      url: 'radius://terminal/?scopeId=scope-1&conversationId=chat-1&terminalInstanceId=term-1',
    },
  }])

  assert.equal(handled, true)
  assert.deepEqual(splitUrls, [
    'radius://terminal/?scopeId=scope-1&conversationId=chat-1&terminalInstanceId=term-1',
  ])
})

test('file viewer lab can dispatch only its three placement messages', () => {
  const executableLabUrl = buildRadiusCoreExtensionSurfaceUrl('file-viewer-lab')
  assert.ok(executableLabUrl)

  for (const sourceUrl of ['radius://file-viewer-lab/', executableLabUrl]) {
    const { handlers, openedUrls, splitUrls, started, tabUrls } = createFakeCommandHost({
      activeWebContents: {
        id: 42,
        url: sourceUrl,
        loadURL: () => {},
        internalPages: {
          refreshInfo: async () => undefined,
          onMessage: () => () => {},
        },
      },
    })
    const viewerUrl = 'radius://files/?path=%2Frepo%2FREADME.md&workspacePath=%2Frepo'
    const normalizedViewerUrl = resolveInternalPageAlias(viewerUrl)

    assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
      kind: 'message',
      channel: 'newtab:open-url',
      args: { url: viewerUrl },
    }]), true)
    assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
      kind: 'message',
      channel: 'newtab:open-url-in-tab',
      args: { url: viewerUrl },
    }]), true)
    assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
      kind: 'message',
      channel: 'newtab:open-url-in-split',
      args: { url: viewerUrl },
    }]), true)
    assert.equal(handlers.handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, [{
      kind: 'message',
      channel: 'newtab:start-chat',
      args: { prompt: 'must remain blocked' },
    }]), false)

    assert.deepEqual(openedUrls, [{ url: normalizedViewerUrl, options: { fullscreen: false } }])
    assert.deepEqual(tabUrls, [normalizedViewerUrl])
    assert.deepEqual(splitUrls, [normalizedViewerUrl])
    assert.deepEqual(started, [])
  }
})

test('terminal focus accepts Radius Core extension internal-page envelopes', () => {
  const { handlers, terminalFocusEvents } = createFakeCommandHost({
    activeWebContents: {
      id: 42,
      url: 'radius://terminal/?scopeId=scope-1&conversationId=chat-1&terminalInstanceId=terminal-1',
      loadURL: () => {},
      internalPages: {
        refreshInfo: async () => undefined,
        onMessage: () => () => {},
      },
    },
  })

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

test('terminal command running state accepts Radius Core extension internal-page envelopes', () => {
  const { handlers, terminalCommandRunningEvents } = createFakeCommandHost({
    activeWebContents: {
      id: 42,
      url: 'radius://terminal/?scopeId=scope-1&conversationId=chat-1&terminalInstanceId=terminal-1',
      loadURL: () => {},
      internalPages: {
        refreshInfo: async () => undefined,
        onMessage: () => () => {},
      },
    },
  })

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

test('newtab start-chat uses raw Radius Core extension ipc envelopes while typed bridge is pending', async () => {
  const controller = new AbortController()
  const activeWebContents = {
    id: 42,
    url: 'radius://chat/',
    loadURL: () => {},
    internalPages: {
      refreshInfo: async () => undefined,
    },
  }
  const { handlers, started, dispatchRaw } = createFakeCommandHost({ activeWebContents })
  const subscribePromise = handlers.subscribe({
    signal: controller.signal,
    bridgeWaitTimeoutMs: 10_000,
  })

  dispatchRaw([{
    kind: 'message',
    channel: 'newtab:start-chat',
    args: {
      prompt: 'ship it',
    },
  }])
  controller.abort()
  await assert.rejects(subscribePromise, /aborted/)
  dispatchRaw([{
    kind: 'message',
    channel: 'newtab:start-chat',
    args: {
      prompt: 'after abort cleanup',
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

test('newtab raw ipc fallback ignores duplicate events after typed bridge attaches', async () => {
  const typedHandlers = new Map<string, (payload: unknown) => void>()
  const readyEvents: unknown[] = []
  const internalPages = {
    refreshInfo: async function (this: unknown) {
      assert.equal(this, internalPages)
    },
    onMessage: function (this: unknown, channel: string, handler: (payload: unknown) => void) {
      assert.equal(this, internalPages)
      typedHandlers.set(channel, handler)
      return () => typedHandlers.delete(channel)
    },
  }
  const { handlers, dispatchRaw } = createFakeCommandHost({
    activeWebContents: {
      id: 43,
      url: 'radius://chat/',
      loadURL: () => {},
      internalPages,
    },
    onReady: (request) => readyEvents.push(request),
  })

  const unsubscribe = await handlers.subscribe()
  typedHandlers.get('newtab:ready')?.({})
  dispatchRaw([{
    kind: 'message',
    channel: 'newtab:ready',
    args: {},
  }])

  assert.deepEqual(readyEvents, [{ browserTabId: 43 }])

  unsubscribe()
  typedHandlers.get('newtab:ready')?.({})
  assert.deepEqual(readyEvents, [{ browserTabId: 43 }])
})

test('newtab ready fires once when raw ipc ready precedes bridge attach', async () => {
  const typedHandlers = new Map<string, (payload: unknown) => void>()
  const stateListeners = new Set<(state: { ready?: boolean }) => void>()
  const readyEvents: unknown[] = []
  let bridgeReady = false
  const activeWebContents = {
    id: 84,
    url: 'radius://chat/',
    loadURL: () => {},
    get internalPages() {
      return {
        refreshInfo: async () => undefined,
        onMessage: bridgeReady
          ? (channel: string, handler: (payload: unknown) => void) => {
              typedHandlers.set(channel, handler)
              return () => typedHandlers.delete(channel)
            }
          : undefined,
      }
    },
    observeState(listener: (state: { ready?: boolean }) => void) {
      stateListeners.add(listener)
      return () => stateListeners.delete(listener)
    },
  }
  const { handlers, dispatchRaw } = createFakeCommandHost({
    activeWebContents,
    onReady: (request) => readyEvents.push(request),
  })

  const subscribePromise = handlers.subscribe()

  // Restored page reports ready over the raw bridge while the typed bridge is
  // still pending: this fires onReady once via the raw fallback.
  dispatchRaw([{
    kind: 'message',
    channel: 'newtab:ready',
    args: {},
  }])
  assert.deepEqual(readyEvents, [{ browserTabId: 84 }])

  // Typed bridge attaches and the synthetic catch-up notify runs. Without
  // dedup this would emit a second onReady for the same initialization.
  bridgeReady = true
  for (const listener of stateListeners) listener({ ready: true })
  await subscribePromise

  assert.deepEqual(readyEvents, [{ browserTabId: 84 }])
})

test('newtab subscription wait times out and removes raw fallback when bridge never appears', async () => {
  const activeWebContents = {
    id: 85,
    url: 'radius://chat/',
    loadURL: () => {},
    internalPages: {
      refreshInfo: async () => undefined,
    },
  }
  const { handlers, started, dispatchRaw } = createFakeCommandHost({ activeWebContents })

  const subscribePromise = handlers.subscribe({ bridgeWaitTimeoutMs: 0 })
  dispatchRaw([{
    kind: 'message',
    channel: 'newtab:start-chat',
    args: {
      prompt: 'submitted before timeout cleanup',
    },
  }])

  await assert.rejects(subscribePromise, /timed out/)

  dispatchRaw([{
    kind: 'message',
    channel: 'newtab:start-chat',
    args: {
      prompt: 'after timeout cleanup',
    },
  }])

  assert.deepEqual(started, [{
    prompt: 'submitted before timeout cleanup',
    browserTabId: 85,
    navigationMode: 'replace',
    runtime: undefined,
    mentionContexts: undefined,
    htmlContent: undefined,
    imageAttachments: undefined,
  }])
})

test('newtab start-chat waits for restored background internalPages.onMessage before subscribing', async () => {
  const typedHandlers = new Map<string, (payload: unknown) => void>()
  const stateListeners = new Set<(state: { ready?: boolean }) => void>()
  const readyEvents: unknown[] = []
  let resolveReady!: () => void
  let bridgeReady = false
  let refreshCalls = 0
  let subscribeResolved = false
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve
  })
  const activeWebContents = {
    id: 84,
    url: 'radius://chat/',
    loadURL: () => {},
    get internalPages() {
      return {
        refreshInfo: async () => {
          refreshCalls += 1
        },
        whenReady: () => readyPromise,
        onMessage: bridgeReady
          ? (channel: string, handler: (payload: unknown) => void) => {
              typedHandlers.set(channel, handler)
              return () => typedHandlers.delete(channel)
            }
          : undefined,
      }
    },
    observeState(listener: (state: { ready?: boolean }) => void) {
      stateListeners.add(listener)
      return () => stateListeners.delete(listener)
    },
  }
  const { handlers, started, dispatchRaw } = createFakeCommandHost({
    activeWebContents,
    onReady: (request) => readyEvents.push(request),
  })

  const subscribePromise = handlers.subscribe()
  void subscribePromise.then(() => {
    subscribeResolved = true
  })
  dispatchRaw([{
    kind: 'message',
    channel: 'newtab:start-chat',
    args: {
      prompt: 'submitted while typed bridge was pending',
    },
  }])
  await Promise.resolve()
  assert.equal(subscribeResolved, false)
  assert.equal(typedHandlers.size, 0)
  assert.deepEqual(started, [{
    prompt: 'submitted while typed bridge was pending',
    browserTabId: 84,
    navigationMode: 'replace',
    runtime: undefined,
    mentionContexts: undefined,
    htmlContent: undefined,
    imageAttachments: undefined,
  }])

  bridgeReady = true
  resolveReady()
  for (const listener of stateListeners) listener({ ready: true })
  const unsubscribe = await subscribePromise

  assert.ok(refreshCalls >= 1)
  assert.equal(subscribeResolved, true)
  assert.equal(stateListeners.size, 0)
  assert.equal(typeof typedHandlers.get('newtab:start-chat'), 'function')
  assert.deepEqual(readyEvents, [{ browserTabId: 84 }])

  typedHandlers.get('newtab:start-chat')?.({ prompt: 'background restored tab' })
  unsubscribe()
  typedHandlers.get('newtab:start-chat')?.({ prompt: 'after unsubscribe' })

  assert.deepEqual(started, [
    {
      prompt: 'submitted while typed bridge was pending',
      browserTabId: 84,
      navigationMode: 'replace',
      runtime: undefined,
      mentionContexts: undefined,
      htmlContent: undefined,
      imageAttachments: undefined,
    },
    {
      prompt: 'background restored tab',
      browserTabId: 84,
      navigationMode: 'replace',
      runtime: undefined,
      mentionContexts: undefined,
      htmlContent: undefined,
      imageAttachments: undefined,
    },
  ])
})
