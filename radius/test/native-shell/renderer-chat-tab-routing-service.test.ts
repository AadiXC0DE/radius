import assert from 'node:assert/strict'
import test from 'node:test'

import type { ActiveConversationIdentity } from '../../src/renderer/features/chat/context/chat-conversations-state.ts'
import type { BrowserShellChatContext } from '../../src/renderer/features/chat/host/renderer-chat-context-service.ts'
import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import type { NewtabStartChatRequest } from '../../src/renderer/features/tabs/internal-pages/newtab-events.ts'
import {
  RendererChatTabRoutingService,
} from '../../src/renderer/features/tabs/runtime/renderer-chat-tab-routing-service.ts'

const identity = {
  browserTabId: 7,
  scopeId: 'scope-7',
  conversation: {
    id: 'chat-7',
    label: 'New Chat',
    createdAt: 1,
    lastUsedAt: 1,
  },
} as ActiveConversationIdentity

const context = {
  identity: {
    browserTabId: 7,
    conversationId: 'chat-7',
    sessionId: 'chat-7',
    scopeId: 'scope-7',
    persistenceRootPath: '/tmp/chat-7',
  },
  runtime: {
    provider: 'pi',
    model: 'base-model',
    intelligenceLevel: 'medium',
    speed: 'standard',
    agentExecutionMode: 'no-project-browsing',
  },
  openBrowserTabs: [],
  capabilities: {},
} as BrowserShellChatContext

function createHarness() {
  const order: string[] = []
  const pendingSeeds: unknown[][] = []
  const enqueued: unknown[] = []
  const runtimeTurns: unknown[] = []
  const runtimePatches: unknown[] = []
  const labels: unknown[] = []
  const docked: unknown[] = []
  const publishedContexts: unknown[] = []
  const navigations: unknown[] = []
  let eventListener: ((request: NewtabStartChatRequest) => void) | null = null
  let historyListener: ((item: {
    conversationId: string
    label: string
    profileId?: string
  }) => void) | null = null
  let eventReleases = 0
  let tabs = [{ tabId: 7, url: 'radius://newtab/' }, { tabId: 8, url: 'https://example.com' }]

  const snapshot = {
    activeTabId: 7,
    get tabs() { return tabs },
    addTab: async (url?: string, active?: boolean) => {
      order.push('add-tab')
      navigations.push({ active, kind: 'add-tab', url })
      return 9
    },
    loadAddress: async (url: string, options?: unknown) => {
      order.push('load')
      navigations.push({ kind: 'load', options, url })
      return url
    },
    replaceAddressInPlace: async (url: string, options?: unknown) => {
      order.push('replace')
      navigations.push({ kind: 'replace', options, url })
      return url
    },
    setActiveTab: async (tabId: number) => {
      order.push('activate')
      navigations.push({ kind: 'activate', tabId })
    },
    splitTabWithTab: async (tabId: number, direction?: string) => {
      order.push('split')
      navigations.push({ direction, kind: 'split', tabId })
    },
  } as unknown as NativeBrowserShellTabsSourceSnapshot

  const service = new RendererChatTabRoutingService(
    {
      getSnapshot: () => ({ currentProfile: { id: 'profile-1' } }),
    } as ConstructorParameters<typeof RendererChatTabRoutingService>[0],
    {
      createConversation: () => {
        order.push('create')
        return identity
      },
      getBrowserTabExtras: () => ({
        projectPath: '/repos/radius',
        projectLabel: 'Radius',
        browsingSessionId: 'browse-1',
        persistenceRootPath: '/tmp/chat-7',
      }),
      openConversationForSurface: (request) => {
        order.push('open')
        return request.conversationId
          ? {
              ...identity,
              conversation: { ...identity.conversation, id: request.conversationId },
            }
          : identity
      },
      openDocked: (...args: unknown[]) => {
        docked.push(args)
        return identity
      },
      selectConversationForTab: () => {
        order.push('select')
        return identity
      },
      setPendingSeedForBrowserTab: (...args: unknown[]) => {
        order.push('seed')
        pendingSeeds.push(args)
        return true
      },
      updateConversationLabel: (...args: unknown[]) => {
        labels.push(args)
        return true
      },
    } as ConstructorParameters<typeof RendererChatTabRoutingService>[1],
    {
      beginConversationTurn: (...args: unknown[]) => {
        order.push('begin-turn')
        runtimeTurns.push(args)
      },
      getRuntimeSelection: () => context.runtime,
      setRuntimeSelection: (...args: unknown[]) => {
        runtimePatches.push(args)
      },
    } as ConstructorParameters<typeof RendererChatTabRoutingService>[2],
    {
      resolveChatContext: () => context,
    },
    {
      available: () => true,
      subscribeOpenChatFromHistory: (listener) => {
        historyListener = listener
        return () => { eventReleases += 1 }
      },
      subscribeStartChat: (listener) => {
        eventListener = listener
        return () => { eventReleases += 1 }
      },
    },
    {
      enqueueMessage: (_context, message) => {
        order.push('enqueue')
        enqueued.push(message)
      },
      generateTitle: async (options) => {
        order.push('title')
        options.onTitle('Native routing')
      },
      publishContext: (...args) => {
        order.push('publish-context')
        publishedContexts.push(args)
      },
    },
  )

  return {
    enqueued,
    docked,
    eventListener: () => eventListener,
    historyListener: () => historyListener,
    eventReleases: () => eventReleases,
    labels,
    navigations,
    order,
    pendingSeeds,
    publishedContexts,
    runtimePatches,
    runtimeTurns,
    service,
    setTabs: (next: typeof tabs) => { tabs = next },
    snapshot,
  }
}

test('newtab modern chat start commits identity and message before in-place navigation', async () => {
  const harness = createHarness()
  const owner = {}
  harness.service.bind(owner, { getSnapshot: () => harness.snapshot })

  harness.eventListener()?.({
    browserTabId: 7,
    prompt: 'Explain this tab',
    displayText: 'Explain this tab',
    htmlContent: '<p>Explain this tab</p>',
    clientMessageId: 'client-1',
    mentionContexts: [{ path: '/repos/radius/README.md' }],
    imageAttachments: [],
    quoteAttachments: [{ id: 'quote-1', text: 'quoted' }],
    tabAttachments: [{ kind: 'browser-tab', tabIds: ['7'], tabId: '7' }],
    runtime: {
      provider: 'pi',
      model: 'override-model',
      intelligenceLevel: 'high',
      speed: 'fast',
      permissionMode: 'ask',
      chatMode: 'plan',
    },
  })
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(harness.order, [
    'create',
    'select',
    'begin-turn',
    'seed',
    'publish-context',
    'enqueue',
    'title',
    'replace',
  ])
  assert.equal(harness.runtimeTurns.length, 1)
  assert.equal(harness.runtimePatches.length, 0)
  assert.equal(harness.pendingSeeds[0]?.[1], null)
  assert.equal(harness.publishedContexts.length, 1)
  assert.deepEqual(harness.enqueued[0], {
    clientMessageId: 'client-1',
    text: 'Explain this tab',
    displayText: 'Explain this tab',
    htmlContent: '<p>Explain this tab</p>',
    mentionContexts: [{ path: '/repos/radius/README.md' }],
    imageAttachments: [],
    quoteAttachments: [{ id: 'quote-1', text: 'quoted' }],
    tabAttachments: [{ kind: 'browser-tab', tabIds: ['7'], tabId: '7' }],
  })
  assert.deepEqual(harness.navigations, [{
    kind: 'replace',
    options: { tabId: 7, chatId: 'chat-7' },
    url: 'radius://chat/?id=chat-7',
  }])
  assert.equal(harness.labels.length, 1)
  assert.equal(harness.service.release(owner), true)
  assert.equal(harness.eventReleases(), 2)
})

test('legacy chat start preserves the pending seed and explicit navigation mode', async () => {
  const harness = createHarness()
  harness.service.bind({}, { getSnapshot: () => harness.snapshot })

  const tabId = await harness.service.openChatInCurrentTab({
    seedPrompt: '  legacy seed  ',
    seedMentionContexts: [{ path: '/tmp/input.txt' }],
    seedHtmlContent: '<p>legacy seed</p>',
    seedImageAttachments: [],
    navigationMode: 'replace',
    runtime: {
      provider: 'pi',
      model: 'legacy-model',
      intelligenceLevel: 'low',
      speed: 'standard',
    },
  })

  assert.equal(tabId, 7)
  assert.equal(harness.runtimeTurns.length, 0)
  assert.equal(harness.runtimePatches.length, 1)
  assert.deepEqual(harness.pendingSeeds[0], [
    7,
    'legacy seed',
    [{ path: '/tmp/input.txt' }],
    '<p>legacy seed</p>',
    [],
  ])
  assert.deepEqual(harness.navigations, [{
    kind: 'load',
    options: { tabId: 7, navigationMode: 'replace' },
    url: 'radius://chat/?id=chat-7',
  }])
})

test('released or stale tab bindings cannot create a chat transaction', async () => {
  const harness = createHarness()
  const owner = {}
  harness.service.bind(owner, { getSnapshot: () => harness.snapshot })

  assert.equal(await harness.service.openChatInCurrentTab({ browserTabId: 99 }), null)
  assert.deepEqual(harness.order, [])
  assert.equal(harness.service.release({}), false)
  assert.equal(harness.service.release(owner), true)
  harness.eventListener()?.({ browserTabId: 7, prompt: 'stale event' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(harness.order, [])
})

test('history requests focus an existing chat tab or create one through the native source', async () => {
  const harness = createHarness()
  harness.setTabs([
    { tabId: 7, url: 'https://example.com' },
    { tabId: 8, url: 'radius://chat/?id=history-chat' },
  ])
  harness.service.bind({}, { getSnapshot: () => harness.snapshot })

  harness.historyListener()?.({
    conversationId: 'history-chat',
    label: 'History chat',
    profileId: 'profile-history',
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(harness.navigations, [{ kind: 'activate', tabId: 8 }])

  harness.order.length = 0
  harness.navigations.length = 0
  harness.setTabs([{ tabId: 7, url: 'https://example.com' }])
  const tabId = await harness.service.openOrFocusChatTab({
    chatId: 'new-history-chat',
    historyItem: {
      conversationId: 'new-history-chat',
      label: 'New history chat',
      profileId: 'profile-history',
    } as Parameters<NonNullable<ReturnType<typeof harness.historyListener>>>[0],
  })
  assert.equal(tabId, 9)
  assert.deepEqual(harness.navigations, [{
    active: true,
    kind: 'add-tab',
    url: 'radius://chat/?id=new-history-chat',
  }])
})

test('new-tab and split chat routes mutate tabs only through the authoritative source', async () => {
  const harness = createHarness()
  harness.service.bind({}, { getSnapshot: () => harness.snapshot })

  assert.equal(await harness.service.openChatInNewTab({
    chatId: 'chat-7',
    seedPrompt: ' seed in new tab ',
  }), 9)
  assert.deepEqual(harness.navigations, [{
    active: true,
    kind: 'add-tab',
    url: 'radius://chat/?id=chat-7',
  }])
  assert.deepEqual(harness.pendingSeeds.at(-1), [9, 'seed in new tab'])

  harness.order.length = 0
  harness.navigations.length = 0
  harness.setTabs([
    { tabId: 7, url: 'https://example.com' },
    { tabId: 8, url: 'radius://chat/?id=chat-7' },
  ])
  assert.equal(await harness.service.openChatSplit({
    chatId: 'chat-7',
    direction: 'left',
  }), 8)
  assert.deepEqual(harness.navigations, [{ direction: 'left', kind: 'split', tabId: 8 }])

  harness.order.length = 0
  harness.navigations.length = 0
  harness.setTabs([{ tabId: 7, url: 'https://example.com' }])
  assert.equal(await harness.service.openChatSplit({
    chatId: 'chat-7',
  }), 9)
  assert.deepEqual(harness.navigations, [
    { active: false, kind: 'add-tab', url: 'radius://chat/?id=chat-7' },
    { direction: 'right', kind: 'split', tabId: 9 },
  ])
})

test('docked chat resolves the active split context from the authoritative source', async () => {
  const harness = createHarness()
  const splitSnapshot = {
    ...harness.snapshot,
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
  harness.service.bind({}, { getSnapshot: () => splitSnapshot })

  assert.equal(await harness.service.openChatPanelForActiveTab({ seedPrompt: 'help' }), 7)
  assert.deepEqual(harness.docked, [[
    'help',
    7,
    {
      id: 'tab-slot:slot-a',
      slotId: 'slot-a',
      focusedBrowserTabId: 8,
      visibleBrowserTabIds: [7, 8],
    },
  ]])
})
