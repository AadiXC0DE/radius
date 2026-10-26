import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { chatSteerAttachments, chatSteerFileAttachments } from '../../src/shared/chat/steer-attachments'
import { chatSteerBlockReason } from '../../src/renderer/features/chat/host/chat-steer-policy'
import type { BrowserShellChatTurnSteerRequest, BrowserShellChatTurnSteerResponse } from '../../src/shared/chat/contracts'
import type { BrowserShellQueuedMessagesStore } from '../../src/renderer/features/chat/host/browser-shell-queued-messages-store'

function parse(relative: string) {
  return ts.createSourceFile(relative, readFileSync(new URL(relative, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true)
}
const bridge = parse('../../src/renderer/features/tabs/hooks/chat-command-bridge.ts')
const install = bridge.statements.find((node): node is ts.FunctionDeclaration =>
  ts.isFunctionDeclaration(node) && node.name?.text === 'installChatCommandBridge')!
const handlers = install.body!.statements.filter(node => ts.isVariableStatement(node)
  && node.declarationList.declarations.some(declaration => ['handleSteerCommand', 'handleQueueSteerCommand'].includes(declaration.name.getText(bridge))))
const toImage = bridge.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'toSteerImage')!
const store = parse('../../src/renderer/features/chat/host/browser-shell-queued-messages-store.ts')
const storeDeclarations = store.statements.filter(node =>
  ts.isClassDeclaration(node) && node.name?.text === 'BrowserShellQueuedMessagesStore'
  || ts.isFunctionDeclaration(node) && node.name?.text === 'queueKey'
  || ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration => ['EMPTY_QUEUE', 'MAX_BACKGROUND_SEND_ATTEMPTS'].includes(declaration.name.getText(store))))
// Execute the production bridge handlers and queue, with only IPC/provider boundaries replaced.
const compiled = ts.transpileModule([
  ...storeDeclarations.map(node => node.getText(store)),
  'const browserShellQueuedMessagesStore = new BrowserShellQueuedMessagesStore(probe)',
  'const handledClientMessageIds = new Set()',
  toImage.getText(bridge),
  ...handlers.map(node => node.getText(bridge)),
  'exports.store = browserShellQueuedMessagesStore; exports.steer = handleQueueSteerCommand',
].join('\n'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText

function fixture() {
  const requests: BrowserShellChatTurnSteerRequest[] = []
  const injected: unknown[] = []
  const results: { queued?: boolean; error?: string }[] = []
  let reply!: (response: BrowserShellChatTurnSteerResponse) => void
  const exports = {} as { store: BrowserShellQueuedMessagesStore; steer: (command: unknown) => unknown }
  const context = { identity: { scopeId: 'scope', sessionId: 'session', conversationId: 'chat' }, runtime: { provider: 'codex-bridge', model: 'test' }, openBrowserTabs: [] }
  vm.runInNewContext(compiled, {
    exports, Error, chatSteerAttachments, chatSteerFileAttachments, chatSteerBlockReason,
    probe: { isStreaming: () => true, subscribe: () => () => {}, send: () => assert.fail('Queue must not drain during the steer') },
    logChatSendDebug() {}, warnChatSendDebug() {}, debugChatSend() {}, warnChatSend() {}, wc: {},
    ensureCommandSession: () => ({ context, identity: { scopeId: 'scope', conversation: { id: 'chat' } } }),
    getDeps: () => ({ beginConversationTurn() {} }),
    browserShellRadiusTurnStore: { getSnapshot: () => ({ activeTurnId: 'turn', activeRequestId: 'request', isStreaming: true }) },
    stripTransientAttachmentData: (files: unknown[]) => files,
    window: { browserShell: { chatTurnSteer: (request: BrowserShellChatTurnSteerRequest) => {
      requests.push(request)
      return new Promise<BrowserShellChatTurnSteerResponse>(resolve => { reply = resolve })
    } } },
    BrowserShellStreamingSessionService: { injectUserMessage: (...args: unknown[]) => injected.push(args) },
    fanOutInternalPageMessage: (_wc: unknown, _channel: unknown, result: { queued?: boolean; error?: string }) => results.push(result),
  })
  const file = { id: 'movie', originalName: 'screen.mov', absolutePath: '/tmp/screen.mov', mimeType: 'video/quicktime' }
  const image = { id: 'image', originalName: 'screen.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,aW1hZ2U=' }
  const queued = exports.store.enqueue({
    scopeId: 'scope', sessionId: 'session', conversationId: 'chat', origin: 'page',
    text: 'Inspect the files', inputText: 'Inspect the files', html: '<p>Inspect the files</p>', quoteAttachments: [],
    prepared: { text: 'Inspect the files', displayText: 'Inspect the files', body: { attachments: [file, image] }, metadata: {} },
    chatContext: context,
  })
  return { ...exports, queued, file, requests, injected, results,
    click: () => exports.steer({ type: 'queue-steer', chatId: 'chat', queuedMessageId: queued.id }),
    reply: (response: BrowserShellChatTurnSteerResponse) => reply(response),
  }
}

test('queued mixed files and images dispatch once across duplicate bridge events', async () => {
  const f = fixture()
  f.click(); f.click()
  assert.equal(f.requests.length, 1)
  assert.equal(f.requests[0].attachments?.[0], f.file)
  assert.equal(f.requests[0].images?.[0].mimeType, 'image/png')
  assert.equal(f.store.getQueue('scope', 'chat').length, 0)
  assert.equal(f.injected.length, 0)
  f.reply({ ok: true })
  await setImmediate()
  assert.equal(f.injected.length, 1)
  assert.equal(f.store.beginSteerReservation('scope', 'chat'), true)
})

test('rejected file steering restores all queue metadata, reports the reason, and remains retryable', async () => {
  const f = fixture()
  f.click()
  f.reply({ ok: false, error: 'Attachment is no longer readable: screen.mov' })
  await setImmediate()
  const restored = f.store.getQueue('scope', 'chat')[0]
  assert.equal(restored.prepared, f.queued.prepared)
  assert.equal(restored.html, f.queued.html)
  assert.equal(restored.quoteAttachments, f.queued.quoteAttachments)
  assert.equal(restored.steerError, 'Attachment is no longer readable: screen.mov')
  assert.equal(f.results[0].queued, true)
  assert.equal(f.injected.length, 0)
  f.click()
  assert.equal(f.requests.length, 2)
  assert.equal(f.requests[1].clientMessageId, f.requests[0].clientMessageId)
  f.reply({ ok: true })
  await setImmediate()
  assert.equal(f.store.getQueue('scope', 'chat').length, 0)
  assert.equal(f.injected.length, 1)
})
