import assert from 'node:assert/strict'
import test from 'node:test'

import {
  sendAutomationChat,
  type ChatAutomationServices,
} from '../../src/renderer/features/tabs/automation/renderer-chat-automation.ts'
import { TabAutomationAdapter } from '../../src/renderer/features/tabs/automation/tab-automation-adapter.ts'
import type { TabManager } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'
import {
  EMPTY_WORKSPACE_SNAPSHOT,
  type TabWorkspaceModel,
} from '../../src/renderer/features/tabs/workspace/tab-workspace-model.ts'
import { NEWTAB_URL } from '../../src/shared/internal-pages/urls.ts'

function services(overrides: Partial<ChatAutomationServices> = {}) {
  const calls: unknown[][] = []
  const value: ChatAutomationServices = {
    attachProject: async (...args) => { calls.push(['attachProject', ...args]); return { status: 'completed' } },
    continueConversation: async (...args) => { calls.push(['continueConversation', ...args]); return 31 },
    createMessageId: () => 'message-1',
    openTab: async (...args) => { calls.push(['openTab', ...args]); return 30 },
    submitInitialMessage: async (options) => {
      calls.push(['submitInitialMessage', options])
      return { browserTabId: 30, chatId: 'conv-new', clientMessageId: 'message-1', ok: true }
    },
    ...overrides,
  }
  return { calls, value }
}

test('a new chat opens a background project tab and hands its first message to the chat queue', async () => {
  const { calls, value } = services()
  const result = await sendAutomationChat({ projectPath: '/Users/me/code/app/', prompt: 'Run the tests' }, value)
  assert.deepEqual(result, { conversationId: 'conv-new', projectPath: '/Users/me/code/app', tabId: 30 })
  assert.deepEqual(calls, [
    // Never active: starting work on a Mac must not take over its screen.
    ['openTab', NEWTAB_URL, { active: false }],
    ['attachProject', 30, '/Users/me/code/app', 'app', { workspaceKind: 'project' }],
    ['submitInitialMessage', {
      browserTabId: 30,
      forceNewConversation: true,
      initialMessage: { clientMessageId: 'message-1', displayText: 'Run the tests', text: 'Run the tests' },
      transitionInPlace: true,
    }],
  ])
})

test('a chosen agent and model travel with the first message', async () => {
  const { calls, value } = services()
  await sendAutomationChat({
    projectPath: '/p', prompt: 'x', runtime: { model: 'gpt-6.1-sol', provider: 'codex-bridge' },
  }, value)
  const submitted = calls.find(([name]) => name === 'submitInitialMessage')?.[1] as { runtime?: unknown }
  assert.deepEqual(submitted.runtime, { model: 'gpt-6.1-sol', provider: 'codex-bridge' })
})

test('each step that fails stops the send and says why', async () => {
  await assert.rejects(
    sendAutomationChat({ projectPath: '/p', prompt: 'x' }, services({ openTab: async () => null }).value),
    { code: 'COMMAND_CONFLICT' },
  )
  const rejected = services({ attachProject: async () => ({ status: 'rejected', message: 'Not a folder.' }) })
  await assert.rejects(
    sendAutomationChat({ projectPath: '/p', prompt: 'x' }, rejected.value),
    { code: 'COMMAND_CONFLICT', message: 'Not a folder.' },
  )
  assert.equal(rejected.calls.some(([name]) => name === 'submitInitialMessage'), false)
  await assert.rejects(
    sendAutomationChat({ projectPath: '/p', prompt: 'x' }, services({
      submitInitialMessage: async () => ({ clientMessageId: 'message-1', error: 'The chat tab could not accept the message.', ok: false }),
    }).value),
    { code: 'COMMAND_CONFLICT', message: 'The chat tab could not accept the message.' },
  )
  await assert.rejects(sendAutomationChat({ prompt: 'x' }, services().value), { code: 'INVALID_REQUEST' })
})

test('continuing a conversation queues the message in its own tab and opens no new one', async () => {
  const { calls, value } = services()
  const result = await sendAutomationChat({ conversationId: 'conv-1', prompt: 'And lint too' }, value)
  assert.deepEqual(result, { conversationId: 'conv-1', projectPath: null, tabId: 31 })
  assert.deepEqual(calls, [['continueConversation', 'conv-1', 'And lint too', 'message-1']])
  await assert.rejects(
    sendAutomationChat({ conversationId: 'conv-gone', prompt: 'x' }, services({ continueConversation: async () => null }).value),
    { code: 'CHAT_NOT_FOUND' },
  )
})

function adapter(sendChat?: ConstructorParameters<typeof TabAutomationAdapter>[0]['sendChat']) {
  const snapshot = { ...EMPTY_WORKSPACE_SNAPSHOT, workspaceRevision: 4, nativeRevision: 7, nativeLayoutRevision: 2 }
  return new TabAutomationAdapter({
    manager: { list: () => [], observedState: () => undefined } as unknown as TabManager,
    navigate: async () => {},
    openTab: async () => null,
    ...(sendChat ? { sendChat } : {}),
    workspaceModel: { getLatest: () => snapshot, getSnapshot: () => snapshot } as unknown as TabWorkspaceModel,
  })
}

test('chat send over automation: validates before it touches the window, and returns public ids', async () => {
  const requests: unknown[] = []
  const live = adapter(async (request) => {
    requests.push(request)
    return { conversationId: 'conv-new', projectPath: '/Users/me/code/app', tabId: 30 }
  })
  const result = await live.execute({
    resource: 'chat', verb: 'send', subject: ' Run the tests ', options: { projectPath: '/Users/me/code/app' },
  }) as Record<string, unknown>
  assert.equal(result.conversationId, 'conv-new')
  assert.equal(result.tabId, 'tab_30')
  assert.deepEqual(requests, [{ projectPath: '/Users/me/code/app', prompt: 'Run the tests' }])

  await live.execute({
    resource: 'chat', verb: 'send', subject: 'x', options: { model: 'gpt-6.1-sol', projectPath: '/p', provider: 'codex-bridge' },
  })
  assert.deepEqual(requests.pop(), { projectPath: '/p', prompt: 'x', runtime: { model: 'gpt-6.1-sol', provider: 'codex-bridge' } })

  for (const command of [
    { resource: 'chat', verb: 'send', subject: 'x', options: { projectPath: '/p', provider: 'codex-bridge' } },
    { resource: 'chat', verb: 'send', subject: 'x', options: { conversationId: 'c', model: 'm', provider: 'p' } },
    { resource: 'chat', verb: 'send', options: { projectPath: '/p' } },
    { resource: 'chat', verb: 'send', subject: 'x' },
    { resource: 'chat', verb: 'send', subject: 'x', options: { projectPath: 'relative/path' } },
  ] as const) {
    await assert.rejects(live.execute(command), { code: 'INVALID_REQUEST' })
  }
  assert.equal(requests.length, 1)
  await assert.rejects(
    adapter().execute({ resource: 'chat', verb: 'send', subject: 'x', options: { projectPath: '/p' } }),
    { code: 'CAPABILITY_UNAVAILABLE' },
  )
  await assert.rejects(live.execute({ resource: 'chat', verb: 'events', subject: 'conv-new' }), { code: 'CAPABILITY_UNAVAILABLE' })
})
