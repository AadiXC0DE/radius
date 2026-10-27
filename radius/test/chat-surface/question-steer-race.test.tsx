// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const snapshot = {
    activeTurnId: 'original', activeRequestId: 'request-original', isStreaming: true,
    agentRuns: [], state: { events: [{}], agentEvents: [], planProgress: [] },
  }
  const context = {
    identity: { scopeId: 'scope', sessionId: 'session', conversationId: 'chat' },
    runtime: { provider: 'codex-bridge', model: 'test-model' }, openBrowserTabs: [],
  }
  return {
    snapshot, context,
    transportSteer: vi.fn(), ipcSteer: vi.fn(), inject: vi.fn(),
    getSnapshot: vi.fn(() => snapshot),
    base: { messages: [], agentRuns: [], agentEvents: [], setMessages: vi.fn(), sendMessage: vi.fn(), sendMessageWithPreflight: vi.fn() },
  }
})
vi.mock('@inspector/chat-ui', () => ({ useChatSession: () => mocks.base }))
vi.mock('../../src/renderer/features/chat/transport/browser-shell-chat-persistence', () => ({ browserShellChatPersistence: {} }))
vi.mock('../../src/renderer/features/chat/transport/browser-shell-chat-transport', () => ({ steerActiveBrowserShellChatTurn: mocks.transportSteer }))
vi.mock('../../src/renderer/features/chat/host/browser-shell-streaming-session', () => ({ BrowserShellStreamingSessionService: { setModel: vi.fn(), injectUserMessage: mocks.inject } }))
vi.mock('../../src/renderer/features/chat/host/browser-shell-chat-host', () => ({ useBrowserShellChatHost: () => ({ resolveChatContext: () => mocks.context }) }))
vi.mock('../../src/renderer/features/chat/host/browser-shell-radius-turn-store', () => ({ browserShellRadiusTurnStore: { getSnapshot: mocks.getSnapshot } }))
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
  mocks.snapshot.isStreaming = true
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

it('rejects a stale question before contacting any transport', async () => {
  mocks.snapshot.activeTurnId = 'later'
  expect(await session.steerMessage({ text: 'answer' }, { expectedTurnId: 'original' })).toBe(false)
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
  expect(await session.steerMessage({ text: 'answer' }, { expectedTurnId: 'original' })).toBe(false)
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
  expect(await session.steerMessage({ text: 'answer' }, { expectedTurnId: 'original' })).toBe(false)
  expect(mocks.inject).not.toHaveBeenCalled()
  expect(mocks.base.sendMessage).not.toHaveBeenCalled()
  expect(mocks.base.sendMessageWithPreflight).not.toHaveBeenCalled()
})

it('does not send an ordinary file steer to a replacement turn when no live transport exists', async () => {
  mocks.transportSteer.mockImplementationOnce(async () => {
    mocks.snapshot.activeTurnId = 'replacement'
    return false
  })
  expect(await session.steerMessage({ text: 'Inspect the recording' }, { body: {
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
  expect(await session.steerMessage({ text: 'inspect these', metadata }, { body: { imageAttachments: [image, ...files] } })).toBe(true)
  expect(mocks.transportSteer).toHaveBeenCalledWith(expect.objectContaining({ attachments: files, imageAttachments: [image] }))
  expect(mocks.ipcSteer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    attachments: files, clientMessageId: 'steer-1', images: [{ type: 'image', mimeType: 'image/png', data: 'aW1hZ2U=' }],
  }))
  expect(mocks.inject).toHaveBeenCalledWith('scope', 'session', expect.objectContaining({ metadata: expect.objectContaining(metadata) }))
})

it('does not retry a rejected live file steer through the hydrated fallback', async () => {
  mocks.transportSteer.mockRejectedValueOnce(new Error('Attachment is no longer readable'))
  expect(await session.steerMessage({ text: 'inspect recording' })).toBe(false)
  expect(mocks.ipcSteer).not.toHaveBeenCalled()
  expect(mocks.inject).not.toHaveBeenCalled()
})
