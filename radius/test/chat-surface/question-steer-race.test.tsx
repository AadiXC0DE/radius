// @vitest-environment jsdom
import * as React from 'react'
import type { ChatMessage } from '@inspector/contracts'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const snapshot = {
    activeTurnId: 'original' as string | null, activeRequestId: 'request-original' as string | null, isStreaming: true,
    agentRuns: [], state: { events: [{}], agentEvents: [], planProgress: [] },
  }
  const context = {
    identity: { scopeId: 'scope', sessionId: 'session', conversationId: 'chat' },
    runtime: { provider: 'codex-bridge', model: 'test-model' }, openBrowserTabs: [],
  }
  return {
    snapshot, context,
    sessionStreaming: true, turnListeners: new Set<() => void>(), sessionListeners: new Set<(state: { messages: ChatMessage[] }) => void>(),
    transportSteer: vi.fn(), ipcSteer: vi.fn(), inject: vi.fn(),
    getSnapshot: vi.fn(() => snapshot),
    base: { messages: [] as ChatMessage[], agentRuns: [], agentEvents: [], setMessages: vi.fn(), sendMessage: vi.fn(), sendMessageWithPreflight: vi.fn() },
  }
})
vi.mock('@inspector/chat-ui', () => ({ useChatSession: () => mocks.base }))
vi.mock('../../src/renderer/features/chat/transport/browser-shell-chat-persistence', () => ({ browserShellChatPersistence: {} }))
vi.mock('../../src/renderer/features/chat/transport/browser-shell-chat-transport', () => ({ steerActiveBrowserShellChatTurn: mocks.transportSteer }))
vi.mock('../../src/renderer/features/chat/host/browser-shell-streaming-session', () => ({ BrowserShellStreamingSessionService: {
  setModel: vi.fn(), injectUserMessage: mocks.inject,
  isStreaming: () => mocks.sessionStreaming,
  subscribe: (_scope: string, _session: string, listener: (state: { messages: ChatMessage[] }) => void) => {
    mocks.sessionListeners.add(listener)
    listener({ messages: mocks.base.messages })
    return () => mocks.sessionListeners.delete(listener)
  },
} }))
vi.mock('../../src/renderer/features/chat/host/browser-shell-chat-host', () => ({ useBrowserShellChatHost: () => ({ resolveChatContext: () => mocks.context }) }))
vi.mock('../../src/renderer/features/chat/host/browser-shell-radius-turn-store', () => ({ browserShellRadiusTurnStore: {
  getSnapshot: mocks.getSnapshot,
  subscribe: (_scope: string, _session: string, listener: () => void) => {
    mocks.turnListeners.add(listener)
    return () => mocks.turnListeners.delete(listener)
  },
} }))
vi.mock('../../src/renderer/features/chat/host/hooks/use-browser-shell-radius-turn-snapshot', () => ({ useBrowserShellRadiusTurnSnapshot: () => mocks.snapshot }))
vi.mock('../../src/renderer/features/chat/host/browser-shell-chat-turn-hydration', () => ({ hydrateBrowserShellChatTurnJournal: vi.fn(), expandBrowserShellChatTurnHydration: vi.fn(), subscribeHydratedBrowserShellActiveTurn: vi.fn() }))

import { useBrowserShellChatSession, type BrowserShellUseChatSessionReturn } from '../../src/renderer/features/chat/host/hooks/use-browser-shell-chat-session'
import type { ActiveConversationIdentity } from '../../src/renderer/features/chat/context/chat-conversations-state'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let session: BrowserShellUseChatSessionReturn
let cleanup = () => {}
function Harness() {
  session = useBrowserShellChatSession({} as ActiveConversationIdentity)
  return null
}
beforeEach(async () => {
  vi.clearAllMocks()
  mocks.snapshot.activeTurnId = 'original'
  mocks.snapshot.activeRequestId = 'request-original'
  mocks.snapshot.isStreaming = true
  mocks.sessionStreaming = true
  mocks.turnListeners.clear()
  mocks.sessionListeners.clear()
  mocks.base.messages = []
  mocks.inject.mockImplementation((_scope, _session, input) => {
    mocks.base.messages = [...mocks.base.messages, { id: input.metadata.clientMessageId, role: 'user', parts: [{ type: 'text', text: input.text }], metadata: input.metadata }]
    for (const listener of mocks.sessionListeners) listener({ messages: mocks.base.messages })
  })
  mocks.getSnapshot.mockImplementation(() => mocks.snapshot)
  mocks.transportSteer.mockResolvedValue(false)
  mocks.ipcSteer.mockResolvedValue({ ok: true })
  Object.defineProperty(window, 'browserShell', { configurable: true, value: { chatTurnSteer: mocks.ipcSteer } })
  const container = document.createElement('div')
  const root = createRoot(container)
  cleanup = () => { act(() => root.unmount()); container.remove() }
  await act(async () => root.render(<Harness />))
})
afterEach(() => cleanup())
async function steer(...args: Parameters<BrowserShellUseChatSessionReturn['steerMessage']>) {
  let delivered = false
  await act(async () => { delivered = await session.steerMessage(...args) })
  return delivered
}


it.each(['ready', 'cancelled'])('holds an immediate composer steer until its starting turn is %s', async state => {
  Object.assign(mocks.snapshot, { activeTurnId: null, activeRequestId: null, isStreaming: false })
  let delivery!: Promise<boolean>
  await act(async () => { delivery = session.steerMessage({ text: 'Use the new approach' }) })
  expect(session.messages).toHaveLength(1)
  expect(session.messages[0].metadata).toMatchObject({ delivery: 'steer', clientMessageId: expect.any(String) })
  expect(mocks.ipcSteer).not.toHaveBeenCalled()
  expect(mocks.transportSteer).not.toHaveBeenCalled()
  await act(async () => {
    if (state === 'ready') {
      Object.assign(mocks.snapshot, { activeTurnId: 'new-turn', activeRequestId: 'new-request', isStreaming: true })
      for (const listener of mocks.turnListeners) listener()
    } else {
      mocks.sessionStreaming = false
      for (const listener of mocks.sessionListeners) listener({ messages: mocks.base.messages })
    }
    expect(await delivery).toBe(state === 'ready')
  })
  expect(session.messages).toHaveLength(state === 'ready' ? 1 : 0)
  expect(mocks.turnListeners.size + mocks.sessionListeners.size).toBe(0)
  if (state === 'ready') expect(mocks.ipcSteer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    turnId: 'new-turn', requestId: 'new-request', message: 'Use the new approach',
  }))
  else expect(mocks.ipcSteer).not.toHaveBeenCalled()
})

it('rejects a stale question before contacting any transport', async () => {
  mocks.snapshot.activeTurnId = 'later'
  expect(await steer({ text: 'answer' }, { expectedTurnId: 'original' })).toBe(false)
  expect(mocks.transportSteer).not.toHaveBeenCalled()
  expect(mocks.ipcSteer).not.toHaveBeenCalled()
  expect(mocks.base.sendMessage).not.toHaveBeenCalled()
})

it.each(['completed', 'replaced'])('does not redirect the answer when the turn is %s during transport delivery', async (state) => {
  mocks.transportSteer.mockImplementationOnce(async () => {
    mocks.snapshot.isStreaming = state !== 'completed'
    mocks.snapshot.activeTurnId = state === 'replaced' ? 'later' : 'original'
    throw new Error('Original turn ended')
  })
  expect(await steer({ text: 'answer' }, { expectedTurnId: 'original' })).toBe(false)
  expect(mocks.transportSteer).toHaveBeenCalledWith(expect.objectContaining({ expectedTurnId: 'original' }))
  expect(mocks.ipcSteer).not.toHaveBeenCalled()
  expect(mocks.inject).not.toHaveBeenCalled()
  expect(mocks.base.sendMessage).not.toHaveBeenCalled()
  expect(mocks.base.sendMessageWithPreflight).not.toHaveBeenCalled()
})

it('answers a hydrated active turn through the exact original request and persists only after acceptance', async () => {
  let accept: (value: { ok: boolean }) => void = () => {}
  mocks.ipcSteer.mockImplementationOnce(() => new Promise((resolve) => { accept = resolve }))
  const answer = session.steerMessage({ text: 'answer' }, { expectedTurnId: 'original' })
  await act(async () => {})
  expect(mocks.ipcSteer).toHaveBeenCalledExactlyOnceWith({ turnId: 'original', requestId: 'request-original', message: 'answer', clientMessageId: expect.any(String) })
  expect(mocks.inject).not.toHaveBeenCalled()
  accept({ ok: true })
  expect(await answer).toBe(true)
  expect(mocks.inject).toHaveBeenCalledWith('scope', 'session', expect.objectContaining({ text: 'answer', metadata: expect.objectContaining({ delivery: 'steer', turnId: 'original' }) }))
})

it('a rejected IPC answer never starts a turn or leaves a user bubble', async () => {
  mocks.ipcSteer.mockResolvedValueOnce({ ok: false, error: 'turn completed' })
  expect(await steer({ text: 'answer' }, { expectedTurnId: 'original' })).toBe(false)
  expect(mocks.inject).not.toHaveBeenCalled()
  expect(mocks.base.sendMessage).not.toHaveBeenCalled()
  expect(mocks.base.sendMessageWithPreflight).not.toHaveBeenCalled()
})

it('does not send an ordinary file steer to a replacement turn when no live transport exists', async () => {
  mocks.transportSteer.mockImplementationOnce(async () => {
    mocks.snapshot.activeTurnId = 'replacement'
    return false
  })
  expect(await steer({ text: 'Inspect the recording' }, { body: {
    attachments: [{ originalName: 'screen.mov', absolutePath: '/tmp/screen.mov', mimeType: 'video/quicktime' }],
  } })).toBe(false)
  expect(mocks.ipcSteer).not.toHaveBeenCalled()
  expect(mocks.inject).not.toHaveBeenCalled()
})

it('forwards mixed file attachments through both live and hydrated steering without dropping metadata', async () => {
  const recording = { id: 'recording', originalName: 'screen.mov', mimeType: 'video/quicktime', absolutePath: '/tmp/screen.mov' }
  const text = { id: 'text', originalName: 'notes.txt', mimeType: 'text/plain', dataUrl: 'data:text/plain;base64,aGk=' }
  const image = { id: 'image', originalName: 'image.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,aW1hZ2U=' }
  const files = [recording, text]
  const metadata = { clientMessageId: 'steer-1', imageAttachments: [image, ...files] }
  expect(await steer({ text: 'inspect these', metadata }, { body: { imageAttachments: [image, ...files] } })).toBe(true)
  expect(mocks.transportSteer).toHaveBeenCalledWith(expect.objectContaining({ attachments: files, imageAttachments: [image] }))
  expect(mocks.ipcSteer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    attachments: files, clientMessageId: 'steer-1', images: [{ type: 'image', mimeType: 'image/png', data: 'aW1hZ2U=' }],
  }))
  expect(mocks.inject).toHaveBeenCalledWith('scope', 'session', expect.objectContaining({ metadata: expect.objectContaining(metadata) }))
})

it('does not retry a rejected live file steer through the hydrated fallback', async () => {
  mocks.transportSteer.mockRejectedValueOnce(new Error('Attachment is no longer readable'))
  expect(await steer({ text: 'inspect recording' })).toBe(false)
  expect(mocks.ipcSteer).not.toHaveBeenCalled()
  expect(mocks.inject).not.toHaveBeenCalled()
})
