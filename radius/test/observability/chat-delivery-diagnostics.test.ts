import assert from 'node:assert/strict'
import test from 'node:test'
import {
  chatStreamFailureReason,
  createChatDeliveryReporter,
  recordChatDeliveryDiagnostic,
  setChatDeliveryReporter,
  type ChatDeliveryContext,
} from '../../src/shared/observability/chat-delivery-diagnostics'
import { CORONA_ERROR_CODES, CoronaApiError, type CoronaErrorCode } from '../../src/shared/radius-core-surfaces/corona-api'
import { FirstChatSubmit } from '../../src/renderer/internal-pages/chat/first-chat-submit'

test('delivery issues keep correlation and stable grouping without raw message data', () => {
  const captured: unknown[] = []
  const reporter = createChatDeliveryReporter({
    captureMessage: (message, context) => captured.push({ message, ...context }),
  })
  reporter('submit.ack_timeout', {
    clientMessageId: 'request-1', elapsedMs: 30_000,
    prompt: 'private message', attachments: ['private file'], url: '/private/project',
  } as ChatDeliveryContext)
  assert.deepEqual(captured, [{
    message: 'chat.delivery.submit.ack_timeout', level: 'warning',
    extra: { component: 'chat-delivery', stage: 'submit.ack_timeout', clientMessageId: 'request-1', elapsedMs: 30_000 },
    tags: { component: 'chat-delivery', stage: 'submit.ack_timeout' },
    fingerprint: ['chat-delivery', 'submit.ack_timeout'],
  }])
})

test('repeated failures are rate limited without hiding other requests or their counts', () => {
  let now = 0
  let issues = 0
  let metrics = 0
  const reporter = createChatDeliveryReporter({
    captureMessage: () => { issues += 1 },
    metrics: { count: () => { metrics += 1 } },
  }, () => now)
  reporter('subscription.failed', { webContentsId: 1 })
  reporter('subscription.failed', { webContentsId: 1 })
  reporter('subscription.failed', { webContentsId: 2 })
  assert.equal(issues, 2)
  now = 60_000
  reporter('subscription.failed', { webContentsId: 1 })
  assert.equal(issues, 3)
  assert.equal(metrics, 4)
})

test('normal lifecycle events are searchable logs and breadcrumbs, not issues', () => {
  const logs: string[] = []
  const breadcrumbs: string[] = []
  const reporter = createChatDeliveryReporter({
    captureMessage: () => assert.fail('successful delivery should not create an issue'),
    addBreadcrumb: ({ message }) => breadcrumbs.push(message!),
    logger: { info: message => logs.push(message) },
  })
  reporter('submit.accepted', { clientMessageId: 'request-1' })
  reporter('worktree.retry', { operationId: 'operation-1' })
  assert.deepEqual(logs, ['chat.delivery.submit.accepted', 'chat.delivery.worktree.retry'])
  assert.deepEqual(breadcrumbs, logs)
})

test('outbox reports the timeout and late acceptance using the same request', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] })
  const events: Array<{ stage: string; context: ChatDeliveryContext }> = []
  const restore = setChatDeliveryReporter((stage, context) => events.push({ stage, context }))
  const outbox = new FirstChatSubmit(100, 1_000)
  t.after(() => { outbox.dispose(); restore() })
  const pending = outbox.submit({ clientMessageId: 'request-1', prompt: 'private' }, () => {})
  t.mock.timers.tick(1_000)
  assert.equal((await pending).ok, false)
  outbox.settle({ clientMessageId: 'request-1', ok: true, browserTabId: 7, chatId: 'conversation-1' })
  assert.deepEqual(events.map(event => event.stage), [
    'submit.started', 'submit.retry', 'submit.ack_timeout', 'submit.accepted',
  ])
  assert.ok(events.every(event => event.context.clientMessageId === 'request-1'))
  assert.equal(events[2].context.elapsedMs, 1_000)
  assert.ok(!JSON.stringify(events).includes('private'))
})

test('a broken telemetry sink cannot interrupt delivery or settlement', async () => {
  const restore = setChatDeliveryReporter(() => { throw new Error('telemetry unavailable') })
  const outbox = new FirstChatSubmit()
  try {
    assert.doesNotThrow(() => recordChatDeliveryDiagnostic('subscription.failed'))
    const pending = outbox.submit({ clientMessageId: 'request-1', prompt: 'hello' }, () => {})
    outbox.settle({ clientMessageId: 'request-1', ok: true, browserTabId: 1, chatId: 'conversation-1' })
    assert.equal((await pending).ok, true)
  } finally { outbox.dispose(); restore() }
})

test('workspace monitoring groups failures, counts resolutions, and excludes workspace contents', () => {
  const captured: unknown[] = []
  const metrics: unknown[] = []
  const reporter = createChatDeliveryReporter({
    captureMessage: (message, context) => captured.push({ message, ...context }),
    metrics: { count: (_name, _value, options) => metrics.push(options) },
  })
  reporter('workspace.resolved', { browserTabId: 7, entryPoint: 'page-chat-split',
    workspaceKind: 'worktree', workspaceSource: 'group', correctedTabProject: true })
  const context = { browserTabId: 7, entryPoint: 'page-chat-split', cwdMatches: false,
    projectPath: '/private/repo', sourceProjectPath: '/private/source', workspaceId: '/private/id',
    url: 'https://private.test', error: new Error('/private/error'),
  } as ChatDeliveryContext
  reporter('workspace.binding_mismatch', context)
  reporter('workspace.binding_mismatch', context)
  assert.equal(captured.length, 1)
  assert.equal(metrics.length, 3)
  assert.deepEqual(metrics[0], { attributes: { stage: 'workspace.resolved',
    entryPoint: 'page-chat-split', workspaceSource: 'group', workspaceKind: 'worktree' } })
  assert.ok(!JSON.stringify(captured).includes('private'))
  assert.match(JSON.stringify(captured), /chat-delivery.*workspace.binding_mismatch/)
  reporter('workspace.unresolved', { workspaceSource: '/private/path', workspaceKind: '/private/path',
    entryPoint: '/private/path' } as unknown as ChatDeliveryContext)
  assert.ok(!JSON.stringify(captured).includes('private'))
})


test('native workspace seed diagnostics retain bounded dimensions without private metadata', () => {
  const events: unknown[] = []
  const reporter = createChatDeliveryReporter({ captureMessage: (message, context) => events.push({ message, ...context }) })
  reporter('workspace.binding_mismatch', { browserTabId: 7, entryPoint: 'tab-metadata-sync',
    workspaceSource: 'native', workspaceKind: 'worktree', reason: 'initial-workspace-seed', metadataMatches: false,
    projectPath: '/private/worktree', workspaceId: 'private-id' } as ChatDeliveryContext)
  assert.equal(events.length, 1)
  assert.match(JSON.stringify(events), /tab-metadata-sync/)
  assert.match(JSON.stringify(events), /native/)
  assert.ok(!JSON.stringify(events).includes('private'))
})


test('workspace diagnostics omit identifiers and arbitrary strings from every telemetry sink', () => {
  const outputs: unknown[] = []
  const reporter = createChatDeliveryReporter({
    captureMessage: (message, context) => outputs.push({ sink: 'issue', message, ...context }),
    addBreadcrumb: breadcrumb => outputs.push({ sink: 'breadcrumb', ...breadcrumb }),
    logger: {
      info: (message, context) => outputs.push({ sink: 'info', message, context }),
      warn: (message, context) => outputs.push({ sink: 'warn', message, context }),
      error: (message, context) => outputs.push({ sink: 'error', message, context }),
    },
    metrics: { count: (name, value, options) => outputs.push({ sink: 'metric', name, value, options }) },
  })
  const context = {
    browserTabId: 73129, webContentsId: 73130, conversationId: 'private-chat', groupId: 'private-group',
    clientMessageId: 'private-message', turnId: 'private-turn', operationId: 'private-operation',
    channel: 'private-channel', status: 'private-status', reason: '/private/reason',
    entryPoint: 'page-chat-split', workspaceKind: 'worktree', workspaceSource: 'group',
    cwdMatches: false, metadataMatches: false,
  } as const
  for (const stage of ['workspace.bound', 'workspace.binding_mismatch', 'workspace.resolved',
    'workspace.unresolved', 'workspace.split_failed'] as const) {
    reporter(stage, context)
  }
  assert.equal(outputs.length, 18)
  assert.doesNotMatch(JSON.stringify(outputs), /private|73129|73130/)
  for (const output of outputs) assert.match(JSON.stringify(output), /page-chat-split/)
  outputs.length = 0
  reporter('workspace.binding_mismatch', { browserTabId: 1 })
  reporter('workspace.binding_mismatch', { browserTabId: 1 })
  reporter('workspace.binding_mismatch', { browserTabId: 2 })
  assert.equal(outputs.length, 9, 'local tab identities still deduplicate issues per tab while counting every occurrence')
  reporter('workspace.bound', { cwdMatches: '/private/path', metadataMatches: 'private-metadata' } as unknown as ChatDeliveryContext)
  assert.doesNotMatch(JSON.stringify(outputs), /browserTabId|private/)
})

test('a bridge error is reported by its code and every other failure as an exception', () => {
  for (const code of CORONA_ERROR_CODES) {
    assert.equal(chatStreamFailureReason(new CoronaApiError(code, 'private message', { path: '/private/path' })), code)
  }
  const lookalike = Object.assign(new Error('private message'), { name: 'CoronaApiError', code: 'REQUEST_TIMEOUT' })
  const unknownCode = new CoronaApiError('/private/code' as CoronaErrorCode, 'private message')
  for (const thrown of [new Error('private message'), new TypeError('private message'), 'private message',
    { code: 'HOST_NOT_READY' }, lookalike, unknownCode, null, undefined]) {
    assert.equal(chatStreamFailureReason(thrown), 'exception')
  }
})

test('stream failures reach every sink with a known reason or none at all', () => {
  const outputs: unknown[] = []
  const reporter = createChatDeliveryReporter({
    captureMessage: (message, context) => outputs.push({ sink: 'issue', message, ...context }),
    addBreadcrumb: breadcrumb => outputs.push({ sink: 'breadcrumb', ...breadcrumb }),
    logger: { warn: (message, context) => outputs.push({ sink: 'warn', message, context }) },
  })
  const reasons = [...CORONA_ERROR_CODES, 'rejected', 'exception']
  for (const stage of ['stream.hydrate_failed', 'stream.backfill_failed'] as const) {
    reasons.forEach((reason, index) => reporter(stage, { turnId: `turn-${index}`, reason }))
    reporter(stage, { turnId: 'turn-unknown', reason: 'Corona API request timed out: /private/path' })
  }
  const issues = outputs.filter(output => (output as { sink: string }).sink === 'issue') as Array<{ extra: { reason?: string } }>
  assert.deepEqual(issues.map(issue => issue.extra.reason), [...reasons, undefined, ...reasons, undefined])
  assert.doesNotMatch(JSON.stringify(outputs), /private|timed out/)
})

test('a delayed flush raises an issue only while the document is visible', () => {
  const issues: Array<{ extra: Record<string, unknown> }> = []
  const breadcrumbs: Array<Record<string, unknown> | undefined> = []
  const warnings: string[] = []
  let metrics = 0
  const reporter = createChatDeliveryReporter({
    captureMessage: (_message, context) => issues.push(context),
    addBreadcrumb: ({ data }) => breadcrumbs.push(data),
    logger: { warn: message => warnings.push(message) },
    metrics: { count: () => { metrics += 1 } },
  })
  reporter('stream.flush_delayed', { turnId: 'turn-1', elapsedMs: 6_000, eventCount: 2, documentVisible: false })
  assert.equal(issues.length, 0)
  assert.equal(warnings.length, 0)
  assert.deepEqual(breadcrumbs, [{ component: 'chat-delivery', stage: 'stream.flush_delayed',
    turnId: 'turn-1', elapsedMs: 6_000, eventCount: 2, documentVisible: false }])
  // The hidden report must not use up the visible report's rate-limit slot.
  reporter('stream.flush_delayed', { turnId: 'turn-1', elapsedMs: 7_000, eventCount: 3, documentVisible: true })
  reporter('stream.flush_delayed', { turnId: 'turn-2', elapsedMs: 8_000, eventCount: 1 })
  assert.deepEqual(issues.map(issue => issue.extra.elapsedMs), [7_000, 8_000])
  assert.deepEqual(warnings, ['chat.delivery.stream.flush_delayed', 'chat.delivery.stream.flush_delayed'])
  assert.equal(breadcrumbs.length, 3)
  assert.equal(metrics, 3)
  // Other failures are unaffected by visibility.
  reporter('stream.backfill_failed', { turnId: 'turn-1', reason: 'REQUEST_TIMEOUT', documentVisible: false })
  assert.equal(issues.length, 3)
})

test('the recorded document visibility decides whether a delayed flush is an issue', (t) => {
  const issues: string[] = []
  const restore = setChatDeliveryReporter(createChatDeliveryReporter({ captureMessage: message => issues.push(message) }))
  const scope = globalThis as { document?: unknown }
  const previous = Object.getOwnPropertyDescriptor(scope, 'document')
  t.after(() => {
    restore()
    if (previous) Object.defineProperty(scope, 'document', previous)
    else delete scope.document
  })
  const setVisibility = (visibilityState: string) =>
    Object.defineProperty(scope, 'document', { configurable: true, value: { visibilityState } })
  setVisibility('hidden')
  recordChatDeliveryDiagnostic('stream.flush_delayed', { turnId: 'turn-1', elapsedMs: 6_000 })
  assert.deepEqual(issues, [])
  setVisibility('visible')
  recordChatDeliveryDiagnostic('stream.flush_delayed', { turnId: 'turn-1', elapsedMs: 6_000 })
  assert.deepEqual(issues, ['chat.delivery.stream.flush_delayed'])
})
