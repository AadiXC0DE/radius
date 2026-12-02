import assert from 'node:assert/strict'
import test from 'node:test'

import {
  type RadiusCoreSurfaceScope,
  subscribeRadiusCoreBrowserShellPath,
  invokeRadiusCoreBrowserShellPath,
} from '../../src/renderer/features/radius-core-surfaces/host-api-dispatch'
import type {
  BrowserHarnessPreviewEnd,
  BrowserHarnessPreviewFrame,
  BrowserHarnessPreviewVisibility,
} from '../../src/shared/browser-harness/preview-contracts'
import { agentBrowserPreviewStore } from '../../src/renderer/features/browser-harness/agent-browser-preview-store'

const path = 'agent.browserPreview'

test('resume query stamps the chat owner and rejects foreign targets or turns', async () => {
  const { restore } = installFakeWindow()
  const queries: unknown[] = []
  try {
    window.browserShell.browserHarnessPreview!.queryVisibility = async request => { queries.push(request); return null }
    agentBrowserPreviewStore.pushFrame(frame('chat:mine'))
    const scope: RadiusCoreSurfaceScope = { surfaceName: 'chat', chatConversationId: 'chat:mine', webContentsId: 100 }
    const request = { conversationId: 'forged', requestId: 'request-1', turnId: 'turn-1', targets: [7], epoch: 4, chatWebContentsId: 999 }
    await invokeRadiusCoreBrowserShellPath('agent.resumeBrowserPreview', [request], scope)
    assert.deepEqual(queries, [{ conversationId: 'chat:mine', requestId: 'request-1', turnId: 'turn-1', targets: [7], epoch: 4, chatWebContentsId: 100 }])
    for (const override of [{ targets: [8] }, { turnId: 'foreign' }, { targets: [] }]) {
      assert.equal(await invokeRadiusCoreBrowserShellPath('agent.resumeBrowserPreview', [{ ...request, ...override }], scope), null)
    }
    assert.equal(queries.length, 1)
    agentBrowserPreviewStore.endTurn({ conversationId: 'chat:mine', requestId: 'request-1', turnId: 'turn-1' })
    assert.equal(await invokeRadiusCoreBrowserShellPath('agent.resumeBrowserPreview', [request], scope), null)
    assert.equal(queries.length, 1, 'ended turns cannot query during their linger')
  } finally { agentBrowserPreviewStore.reset(); restore() }
})

type PreviewListeners = {
  frame: Set<(frame: BrowserHarnessPreviewFrame) => void>
  end: Set<(event: BrowserHarnessPreviewEnd) => void>
  visibility: Set<(event: BrowserHarnessPreviewVisibility) => void>
}

function installFakeWindow(): { listeners: PreviewListeners; restore: () => void } {
  const listeners: PreviewListeners = { frame: new Set(), end: new Set(), visibility: new Set() }
  const on = <T,>(set: Set<(event: T) => void>) => (callback: (event: T) => void) => {
    set.add(callback)
    return () => { set.delete(callback) }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      browserShell: {
        browserHarnessPreview: {
          onFrame: on(listeners.frame),
          onEnd: on(listeners.end),
          onVisibility: on(listeners.visibility),
        },
      },
    },
  })
  return {
    listeners,
    restore: () => {
      if (previous) Object.defineProperty(globalThis, 'window', previous)
      else Reflect.deleteProperty(globalThis, 'window')
    },
  }
}

function frame(conversationId: string, sequence = 1): BrowserHarnessPreviewFrame {
  return {
    conversationId,
    requestId: 'request-1',
    turnId: 'turn-1',
    sequence,
    targetWebContentsId: 7,
    dataUrl: 'data:image/jpeg;base64,AAAA',
    width: 960,
    height: 600,
    url: 'https://example.com/',
    title: 'Example',
    targetVisible: false,
    capturedAt: 1,
  }
}

function emitTo<T>(set: Set<(event: T) => void>, event: T): void {
  for (const listener of [...set]) listener(event)
}

test('a new chat page that subscribed before it had a conversation still gets its preview', () => {
  const { listeners, restore } = installFakeWindow()
  try {
    // The chat page subscribes once when it mounts. A new chat has no
    // conversation until its first message is sent.
    const scope: RadiusCoreSurfaceScope = { surfaceName: 'chat', chatConversationId: null }
    const received: Record<'frame' | 'end' | 'visibility', unknown[]> = { frame: [], end: [], visibility: [] }
    const releases = (['frame', 'end', 'visibility'] as const).map((kind) => subscribeRadiusCoreBrowserShellPath(
      path, [kind], (payload) => { received[kind].push(payload) }, scope, () => scope,
    ))
    assert.ok(releases.every((release) => typeof release === 'function'))

    emitTo(listeners.frame, frame('chat:mine'))
    assert.deepEqual(received.frame, [], 'no conversation yet: nothing is forwarded')

    scope.chatConversationId = 'chat:mine'
    const mine = frame('chat:mine', 2)
    const visibility: BrowserHarnessPreviewVisibility = {
      conversationId: 'chat:mine', requestId: 'request-1', turnId: 'turn-1', targetWebContentsId: 7, targetVisible: true,
    }
    const end: BrowserHarnessPreviewEnd = { conversationId: 'chat:mine', requestId: 'request-1', turnId: 'turn-1' }
    emitTo(listeners.frame, mine)
    emitTo(listeners.frame, frame('chat:someone-else', 3))
    emitTo(listeners.visibility, visibility)
    const retired: BrowserHarnessPreviewVisibility = { ...visibility, targetClosed: true }
    emitTo(listeners.visibility, retired)
    emitTo(listeners.visibility, { ...visibility, conversationId: 'chat:someone-else' })
    emitTo(listeners.visibility, { ...retired, conversationId: 'chat:someone-else' })
    emitTo(listeners.end, end)
    emitTo(listeners.end, { ...end, conversationId: 'chat:someone-else' })
    assert.deepEqual(received.frame, [mine])
    assert.deepEqual(received.visibility, [visibility, retired], 'trusted retirement follows the same conversation-scoped bridge')
    assert.deepEqual(received.end, [end])

    // The host's own preview store also listens (installed once per window),
    // so count what releasing this page's three subscriptions removes.
    const listening = () => listeners.frame.size + listeners.end.size + listeners.visibility.size
    const before = listening()
    for (const release of releases) release?.()
    assert.equal(before - listening(), 3)
  } finally {
    restore()
  }
})

test('the preview follows the conversation the chat page shows now', () => {
  const { listeners, restore } = installFakeWindow()
  try {
    const scope: RadiusCoreSurfaceScope = { surfaceName: 'chat', chatConversationId: 'chat:first' }
    const received: unknown[] = []
    const release = subscribeRadiusCoreBrowserShellPath(path, ['frame'], (payload) => { received.push(payload) }, scope, () => scope)
    const first = frame('chat:first')
    emitTo(listeners.frame, first)
    scope.chatConversationId = 'chat:second'
    const second = frame('chat:second', 2)
    emitTo(listeners.frame, frame('chat:first', 3))
    emitTo(listeners.frame, second)
    assert.deepEqual(received, [first, second])
    release?.()
  } finally {
    restore()
  }
})

test('without a live scope the preview stays bound to the conversation it was subscribed with', () => {
  const { listeners, restore } = installFakeWindow()
  try {
    const received: unknown[] = []
    const release = subscribeRadiusCoreBrowserShellPath(
      path, ['frame'], (payload) => { received.push(payload) }, { surfaceName: 'chat', chatConversationId: 'chat:mine' },
    )
    const mine = frame('chat:mine')
    emitTo(listeners.frame, mine)
    emitTo(listeners.frame, frame('chat:someone-else', 2))
    assert.deepEqual(received, [mine])
    release?.()
  } finally {
    restore()
  }
})
