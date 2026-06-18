import assert from 'node:assert/strict'
import test from 'node:test'

import { installSolCoreSurfaceBrowserShellShim } from '../../src/renderer/features/sol-core-surfaces/browser-shell-shim'
import {
  SOL_CORE_API_EVENT_CHANNEL,
  SOL_CORE_API_REQUEST_CHANNEL,
  SOL_CORE_API_RESPONSE_CHANNEL,
  SOL_CORE_API_SUBSCRIBE_CHANNEL,
  SOL_CORE_API_UNSUBSCRIBE_CHANNEL,
  type SolCoreApiResponse,
} from '../../src/shared/sol-core-surfaces/api-bridge'

type Listener = (payload: unknown) => void

type FakeContentViewPage = {
  posted: Array<{ channel: string; payload: unknown }>
  listeners: Map<string, Set<Listener>>
  postMessage(channel: string, payload?: unknown): void
  onMessage(channel: string, listener: Listener): () => void
  dispatch(channel: string, payload: unknown): void
}

type ShimWindow = Window & {
  contentViewPage?: FakeContentViewPage
  browserShell?: Record<string, unknown>
  chrome?: Record<string, unknown>
}

function createFakeContentViewPage(): FakeContentViewPage {
  const page: FakeContentViewPage = {
    posted: [],
    listeners: new Map(),
    postMessage(channel, payload) {
      page.posted.push({ channel, payload })
    },
    onMessage(channel, listener) {
      const bucket = page.listeners.get(channel) ?? new Set<Listener>()
      bucket.add(listener)
      page.listeners.set(channel, bucket)
      return () => bucket.delete(listener)
    },
    dispatch(channel, payload) {
      for (const listener of page.listeners.get(channel) ?? []) {
        listener(payload)
      }
    },
  }
  return page
}

function installFakeWindow(contentViewPage?: FakeContentViewPage): () => void {
  const previousWindow = (globalThis as typeof globalThis & { window?: unknown }).window
  const windowValue: ShimWindow = {
    ...(contentViewPage ? { contentViewPage } : {}),
  } as ShimWindow
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: windowValue,
  })
  return () => {
    if (previousWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window')
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: previousWindow,
      })
    }
  }
}

function installedChromeSol(): Record<string, unknown> {
  const root = installedShimWindow()
  const chrome = root.chrome ?? {}
  const sol = chrome.sol
  assert.equal(typeof sol, 'object')
  assert.ok(sol)
  return sol as Record<string, unknown>
}

function installedShimWindow(): ShimWindow {
  return (globalThis as typeof globalThis & { window: ShimWindow }).window
}

test('Sol Core shim exposes chrome.sol.chat over the compatibility chat channels', async () => {
  const page = createFakeContentViewPage()
  const restoreWindow = installFakeWindow(page)
  try {
    installSolCoreSurfaceBrowserShellShim()
    const sol = installedChromeSol()
    const chat = sol.chat as {
      sendCommand: (command: unknown) => void
      generateTitle: (request: unknown) => Promise<unknown>
      onSnapshot: (callback: (snapshot: unknown) => void) => () => void
    }
    const snapshots: unknown[] = []

    const unsubscribe = chat.onSnapshot((snapshot) => {
      snapshots.push(snapshot)
    })
    chat.sendCommand({ type: 'ready', chatId: 'chat:abc' })
    const titlePromise = chat.generateTitle({ userMessage: 'explain url title bug' })

    assert.equal(page.posted.length, 2)
    assert.equal(page.posted[0]?.channel, 'chat:command')
    assert.deepEqual(page.posted[0]?.payload, { type: 'ready', chatId: 'chat:abc' })
    assert.equal(page.posted[1]?.channel, SOL_CORE_API_REQUEST_CHANNEL)
    const titleRequest = page.posted[1]?.payload as { requestId: string; path: string; args: unknown[] }
    assert.equal(titleRequest.path, 'chat.generateTitle')
    assert.deepEqual(titleRequest.args, [{ userMessage: 'explain url title bug' }])
    page.dispatch(SOL_CORE_API_RESPONSE_CHANNEL, {
      requestId: titleRequest.requestId,
      success: true,
      result: { title: 'URL Title Bug' },
    })
    assert.deepEqual(await titlePromise, { title: 'URL Title Bug' })

    page.dispatch('chat:snapshot', {
      route: { chatId: 'chat:abc', exists: true },
      session: { isStreaming: false, faviconStatus: null, errorMessage: null, messageCount: 0, messages: [] },
    })
    assert.deepEqual(snapshots, [
      {
        route: { chatId: 'chat:abc', exists: true },
        session: { isStreaming: false, faviconStatus: null, errorMessage: null, messageCount: 0, messages: [] },
      },
    ])

    unsubscribe()
    page.dispatch('chat:snapshot', {
      route: { chatId: 'chat:abc', exists: true },
      session: { isStreaming: true, faviconStatus: 'streaming', errorMessage: null, messageCount: 0, messages: [] },
    })
    assert.equal(snapshots.length, 1)
  } finally {
    restoreWindow()
  }
})

test('Sol Core shim exposes chrome.sol.diffs as the extension-facing project diff API', async () => {
  const page = createFakeContentViewPage()
  const restoreWindow = installFakeWindow(page)
  try {
    installSolCoreSurfaceBrowserShellShim()
    const sol = installedChromeSol()
    const diffs = sol.diffs as { status: (request: unknown) => Promise<unknown> }
    const projectGit = sol.projectGit as { status: (request: unknown) => Promise<unknown> }

    assert.equal(typeof diffs.status, 'function')
    assert.equal(diffs, projectGit)
    assert.equal(installedShimWindow().browserShell?.projectGit, diffs)

    const resultPromise = diffs.status({ projectPath: '/repo/app' })
    assert.equal(page.posted.length, 1)
    assert.equal(page.posted[0]?.channel, SOL_CORE_API_REQUEST_CHANNEL)
    const request = page.posted[0]?.payload as { requestId: string; path: string; args: unknown[] }
    assert.equal(request.path, 'projectGit.status')
    assert.deepEqual(request.args, [{ projectPath: '/repo/app' }])

    const response: SolCoreApiResponse = {
      requestId: request.requestId,
      success: true,
      result: { clean: true },
    }
    page.dispatch(SOL_CORE_API_RESPONSE_CHANNEL, response)

    assert.deepEqual(await resultPromise, { clean: true })
  } finally {
    restoreWindow()
  }
})

test('Sol Core shim exposes terminal subscriptions with explicit unsubscribe', () => {
  const page = createFakeContentViewPage()
  const restoreWindow = installFakeWindow(page)
  try {
    installSolCoreSurfaceBrowserShellShim()
    const sol = installedChromeSol()
    const terminal = sol.terminal as {
      onData: (terminalId: string, callback: (payload: unknown) => void) => () => void
    }
    const events: unknown[] = []

    assert.equal(installedShimWindow().browserShell?.terminal, terminal)

    const unsubscribe = terminal.onData('terminal-1', (payload) => {
      events.push(payload)
    })
    assert.equal(page.posted.length, 1)
    assert.equal(page.posted[0]?.channel, SOL_CORE_API_SUBSCRIBE_CHANNEL)
    const subscribe = page.posted[0]?.payload as { subscriptionId: string; path: string; args: unknown[] }
    assert.equal(subscribe.path, 'terminal.onData')
    assert.deepEqual(subscribe.args, ['terminal-1'])

    page.dispatch(SOL_CORE_API_EVENT_CHANNEL, {
      subscriptionId: subscribe.subscriptionId,
      payload: { data: 'hello' },
    })
    assert.deepEqual(events, [{ data: 'hello' }])

    unsubscribe()
    assert.equal(page.posted[1]?.channel, SOL_CORE_API_UNSUBSCRIBE_CHANNEL)
    assert.deepEqual(page.posted[1]?.payload, { subscriptionId: subscribe.subscriptionId })

    page.dispatch(SOL_CORE_API_EVENT_CHANNEL, {
      subscriptionId: subscribe.subscriptionId,
      payload: { data: 'after-unsubscribe' },
    })
    assert.deepEqual(events, [{ data: 'hello' }])
  } finally {
    restoreWindow()
  }
})

test('Sol Core shim exposes browserShell skills through the Sol Core surface host API bridge', async () => {
  const page = createFakeContentViewPage()
  const restoreWindow = installFakeWindow(page)
  try {
    installSolCoreSurfaceBrowserShellShim()
    const shell = installedShimWindow().browserShell as {
      skills: {
        load: () => Promise<unknown>
        get: (skillId: string) => Promise<unknown>
        onChanged: (callback: () => void) => () => void
      }
    }
    const changeEvents: string[] = []

    assert.equal(typeof shell.skills.load, 'function')
    assert.equal(typeof shell.skills.get, 'function')
    assert.equal(typeof shell.skills.onChanged, 'function')

    const loadPromise = shell.skills.load()
    assert.equal(page.posted[0]?.channel, SOL_CORE_API_REQUEST_CHANNEL)
    const loadRequest = page.posted[0]?.payload as { requestId: string; path: string; args: unknown[] }
    assert.equal(loadRequest.path, 'skills.load')
    assert.deepEqual(loadRequest.args, [])
    page.dispatch(SOL_CORE_API_RESPONSE_CHANNEL, {
      requestId: loadRequest.requestId,
      success: true,
      result: { success: true, skills: [{ id: 'github', name: 'GitHub' }] },
    })
    assert.deepEqual(await loadPromise, { success: true, skills: [{ id: 'github', name: 'GitHub' }] })

    const getPromise = shell.skills.get('github')
    assert.equal(page.posted[1]?.channel, SOL_CORE_API_REQUEST_CHANNEL)
    const getRequest = page.posted[1]?.payload as { requestId: string; path: string; args: unknown[] }
    assert.equal(getRequest.path, 'skills.get')
    assert.deepEqual(getRequest.args, ['github'])
    page.dispatch(SOL_CORE_API_RESPONSE_CHANNEL, {
      requestId: getRequest.requestId,
      success: true,
      result: { success: true, content: '# GitHub' },
    })
    assert.deepEqual(await getPromise, { success: true, content: '# GitHub' })

    const unsubscribe = shell.skills.onChanged(() => {
      changeEvents.push('changed')
    })
    assert.equal(page.posted[2]?.channel, SOL_CORE_API_SUBSCRIBE_CHANNEL)
    const subscribe = page.posted[2]?.payload as { subscriptionId: string; path: string; args: unknown[] }
    assert.equal(subscribe.path, 'skills.onChanged')
    assert.deepEqual(subscribe.args, [])

    page.dispatch(SOL_CORE_API_EVENT_CHANNEL, {
      subscriptionId: subscribe.subscriptionId,
      payload: {},
    })
    assert.deepEqual(changeEvents, ['changed'])

    unsubscribe()
    assert.equal(page.posted[3]?.channel, SOL_CORE_API_UNSUBSCRIBE_CHANNEL)
    assert.deepEqual(page.posted[3]?.payload, { subscriptionId: subscribe.subscriptionId })
  } finally {
    restoreWindow()
  }
})

test('Sol Core shim exposes browserShell chat affordances through chat commands', async () => {
  const page = createFakeContentViewPage()
  const restoreWindow = installFakeWindow(page)
  try {
    installSolCoreSurfaceBrowserShellShim()
    const shell = installedShimWindow().browserShell as {
      chatPermissionReply: (payload: unknown) => void
      openSettings: (options?: { section?: string }) => Promise<void>
      onBrowserShortcut: (listener: unknown) => () => void
      setKeybindingConflictPolicy: (...args: unknown[]) => Promise<void>
    }

    assert.equal(typeof shell.chatPermissionReply, 'function')
    assert.equal(typeof shell.openSettings, 'function')
    assert.equal(typeof shell.onBrowserShortcut, 'function')
    assert.equal(typeof shell.setKeybindingConflictPolicy, 'function')

    shell.chatPermissionReply({
      requestId: 'request-1',
      permissionId: 'permission-1',
      decision: 'allow_once',
    })
    await shell.openSettings({ section: 'chat' })
    const unsubscribeShortcut = shell.onBrowserShortcut(() => {})
    assert.equal(typeof unsubscribeShortcut, 'function')
    unsubscribeShortcut()
    await shell.setKeybindingConflictPolicy('terminal.toggle', 'sol-first')

    assert.deepEqual(page.posted.map((entry) => entry.channel), ['chat:command', 'chat:command'])
    assert.deepEqual(page.posted[0]?.payload, {
      type: 'permission-reply',
      payload: {
        requestId: 'request-1',
        permissionId: 'permission-1',
        decision: 'allow_once',
      },
    })
    assert.deepEqual(page.posted[1]?.payload, {
      type: 'open-settings',
      section: 'chat',
    })
  } finally {
    restoreWindow()
  }
})

test('Sol Core shim fails closed when no contentview bridge is available', async () => {
  const restoreWindow = installFakeWindow()
  try {
    installSolCoreSurfaceBrowserShellShim()
    const sol = installedChromeSol()
    const diffs = sol.diffs as { status: (request: unknown) => Promise<unknown> }
    const chat = sol.chat as { sendCommand: (command: unknown) => void }
    const shell = installedShimWindow().browserShell as {
      chatPermissionReply: (payload: unknown) => void
      openSettings: (options?: { section?: string }) => Promise<void>
    }

    await assert.rejects(
      () => diffs.status({ projectPath: '/repo/app' }),
      /Sol Core bridge is unavailable/,
    )
    assert.throws(
      () => chat.sendCommand({ type: 'ready', chatId: 'chat:abc' }),
      /Sol Core bridge is unavailable/,
    )
    assert.throws(
      () => shell.chatPermissionReply({ requestId: 'request-1', permissionId: 'permission-1', decision: 'allow_once' }),
      /Sol Core bridge is unavailable/,
    )
    assert.throws(
      () => {
        void shell.openSettings({ section: 'chat' })
      },
      /Sol Core bridge is unavailable/,
    )
  } finally {
    restoreWindow()
  }
})
