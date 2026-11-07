import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { chatSteerAttachments, chatSteerFileAttachments } from '../../src/shared/chat/steer-attachments'
import { chatSteerBlockReason } from '../../src/renderer/features/chat/host/chat-steer-policy'
import { isChatPageUrl, parseChatPageUrl } from '../../src/shared/chat/chat-url'
import { computeChatSnapshotSignature } from '../../src/shared/internal-pages/chat-snapshot-signature'
import type { ChatPageSnapshot } from '../../src/shared/internal-pages/contracts/chat'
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
const snapshotFlow = install.body!.statements.filter(node => ts.isVariableStatement(node)
  && node.declarationList.declarations.some(declaration => [
    'lastSnapshotSignatureByConversationId', 'sendChatSnapshot', 'handleReady',
    'runChatReadyForUrl', 'activeTabSnapshotRefreshTimer', 'scheduleActiveTabSnapshotRefresh',
    'pageReadyForDocument', 'hostReadySnapshotFallbackTimer', 'clearHostReadySnapshotFallback',
    'resetDocumentReadyState',
  ].includes(declaration.name.getText(bridge))))
const readyConstants = bridge.statements.filter(node => ts.isVariableStatement(node)
  && node.declarationList.declarations.some(declaration => ['HOST_READY_SNAPSHOT_FALLBACK_MS'].includes(declaration.name.getText(bridge))))
const queueSubscription = install.body!.statements.find(node => ts.isExpressionStatement(node)
  && node.getText(bridge).startsWith('commandCleanups.push(browserShellQueuedMessagesStore.subscribe('))!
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
  ...readyConstants.map(node => node.getText(bridge)),
  ...snapshotFlow.map(node => node.getText(bridge)),
  `if (enableSnapshots) { const commandCleanups = []; ${queueSubscription.getText(bridge)} }`,
  'exports.store = browserShellQueuedMessagesStore; exports.steer = handleQueueSteerCommand',
  // Queue refreshes target a document whose page already confirmed `ready`;
  // before that the bridge defers snapshots until the page can receive them.
  'exports.markPageReady = () => { pageReadyForDocument = true }',
].join('\n'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText

function fixture(enableSnapshots = false) {
  const requests: BrowserShellChatTurnSteerRequest[] = []
  const injected: unknown[] = []
  const results: { queued?: boolean; error?: string }[] = []
  const snapshots: ChatPageSnapshot[] = []
  let reply!: (response: BrowserShellChatTurnSteerResponse) => void
  const exports = {} as { store: BrowserShellQueuedMessagesStore; steer: (command: unknown) => unknown; markPageReady: () => void }
  const context = { identity: { scopeId: 'scope', sessionId: 'session', conversationId: 'chat' }, runtime: { provider: 'codex-bridge', model: 'test' }, openBrowserTabs: [] }
  const selected = { scopeId: 'scope', browserTabId: 1, conversation: { id: 'chat', label: 'Test', inputState: { inputValue: '' } } }
  const messages = [{ id: 'initial', role: 'user', parts: [{ type: 'text', text: 'Initial message' }] }]
  vm.runInNewContext(compiled, {
    exports, Error, chatSteerAttachments, chatSteerFileAttachments, chatSteerBlockReason,
    enableSnapshots, setTimeout, clearTimeout, computeChatSnapshotSignature, isChatPageUrl, parseChatPageUrl,
    disposed: false, turnHydrationMode: 'surface-owned', pendingHistoryLoads: new Set(), initializingHistorySessions: new Set(),
    probe: { isStreaming: () => true, subscribe: () => () => {}, send: () => assert.fail('Queue must not drain during the steer') },
    logChatSendDebug() {}, warnChatSendDebug() {}, debugChatSend() {}, warnChatSend() {},
    wc: { id: 1, internalPages: { postMessage: (channel: string, payload: ChatPageSnapshot) => {
      assert.equal(channel, 'chat:snapshot')
      snapshots.push(payload)
    } } },
    ensureCommandSession: () => ({ context, identity: { scopeId: 'scope', conversation: { id: 'chat' } } }),
    getDeps: () => ({ beginConversationTurn() {}, getBrowserTabExtras: () => null,
      conversationFaviconStatusById: { chat: 'streaming' }, setConversationHoverPreviewText() {},
    }),
    getTab: () => ({ tabId: 1, url: 'radius://chat/?id=chat' }),
    getSurfaceBinding: () => null,
    dispatchNewtabReady() {}, postAppearanceStateToInternalPage() {}, debugProjectGitBranchSync() {},
    selectConversationForSurface: () => selected, resolveSelectedChatContext: () => context,
    getPendingSeedForBrowserTab: () => undefined, bindLiveSession() {}, refreshProjectGitSurfaceState() {},
    syncConversationFaviconStatus: () => 'streaming',
    buildProjectSnapshot: () => ({ projectPath: null }), bindProjectGitLiveStatus() {},
    buildGitSnapshot: () => ({ currentBranch: null, status: 'ready', branches: [] }),
    resolvePendingReplacementIndex: () => undefined, toConversationSnapshot: () => selected.conversation,
    queuedEditImageAttachments: () => [], setRadiusCoreSurfaceChatConversationScope() {},
    browserShellRadiusTurnStore: { getSnapshot: () => ({ activeTurnId: 'turn', activeRequestId: 'request', isStreaming: true, agentRuns: [] }) },
    stripTransientAttachmentData: (files: unknown[]) => files,
    window: { browserShell: { chatTurnSteer: (request: BrowserShellChatTurnSteerRequest) => {
      requests.push(request)
      return new Promise<BrowserShellChatTurnSteerResponse>(resolve => { reply = resolve })
    } } },
    BrowserShellStreamingSessionService: {
      injectUserMessage: (...args: unknown[]) => injected.push(args), getMessages: () => messages,
      // sendChatSnapshot consults the live session for streaming state (32de949d17).
      isStreaming: () => true,
    },
    fanOutInternalPageMessage: (_wc: unknown, _channel: unknown, result: { queued?: boolean; error?: string }) => results.push(result),
  })
  if (enableSnapshots) exports.markPageReady()
  const file = { id: 'movie', originalName: 'screen.mov', absolutePath: '/tmp/screen.mov', mimeType: 'video/quicktime' }
  const image = { id: 'image', originalName: 'screen.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,aW1hZ2U=' }
  const queued = exports.store.enqueue({
    scopeId: 'scope', sessionId: 'session', conversationId: 'chat', origin: 'page',
    text: 'Inspect the files', inputText: 'Inspect the files', html: '<p>Inspect the files</p>', quoteAttachments: [],
    prepared: { text: 'Inspect the files', displayText: 'Inspect the files', body: { attachments: [file, image] }, metadata: {} },
    chatContext: context,
  })
  return { ...exports, queued, file, requests, injected, results, snapshots,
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

for (const flushRemoval of [false, true]) {
  test(`failed steer reaches the chat page without a session update (${flushRemoval ? 'separate' : 'coalesced'} queue refreshes)`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const f = fixture(true)
    t.mock.timers.tick(1)
    const initial = f.snapshots.at(-1)!
    assert.equal(f.snapshots.length, 1)
    assert.equal(initial.composer?.queuedMessages?.[0].id, f.queued.id)
    assert.equal(initial.composer?.queuedMessages?.[0].steerError, undefined)

    f.click()
    if (flushRemoval) {
      t.mock.timers.tick(1)
      assert.equal(f.snapshots.at(-1)?.composer?.queuedMessages?.length, 0)
    }
    f.reply({ ok: false, error: 'Attachment is no longer readable: screen.mov' })
    await setImmediate()
    // No provider, transcript, Git, runtime, or page-ready event is emitted.
    // Only the production queue subscription schedules the deferred refresh.
    t.mock.timers.tick(1)
    const restored = f.snapshots.at(-1)!
    assert.equal(f.snapshots.length, flushRemoval ? 3 : 2)
    assert.deepEqual(restored.session, initial.session)
    assert.equal(restored.composer?.queuedMessages?.[0].id, f.queued.id)
    assert.equal(restored.composer?.queuedMessages?.[0].steerError, 'Attachment is no longer readable: screen.mov')
    assert.equal(f.injected.length, 0)
  })
}
