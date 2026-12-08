import assert from 'node:assert/strict'
import test from 'node:test'
import { redactDiagnosticText, sanitizeDiagnosticData, sanitizeSentryBreadcrumb, sanitizeSentryEvent, sanitizeSentryLog, validTraceCarrier, withOptionalInstrumentation } from '../../../packages/observability/src/index.ts'
import { installOperationalWarningReporter, inDiagnosticCohort } from '../../src/shared/observability/operational-warnings.ts'

test('large and circular diagnostic data is bounded without losing stack identity or trace IDs', () => {
  const extra: Record<string, unknown> = { password: 'secret', prompt: 'private prompt', items: Array(1000).fill('x'.repeat(10_000)) }
  extra.self = extra
  const input = {
    event_id: 'event', fingerprint: ['persistence'],
    extra, contexts: { trace: { trace_id: 'a'.repeat(32), span_id: 'b'.repeat(16) } },
    exception: { values: [{ type: 'Error', value: 'Cannot write /Users/private/settings', stacktrace: { frames: [{ filename: 'app.ts', function: 'save', lineno: 4 }] } }] },
    request: { url: 'https://radiusbrowser.com/api/auth?token=secret', data: 'private body', headers: { authorization: 'Bearer secret' } },
    user: { id: 'user', email: 'private@example.com', ip_address: '192.0.2.1' },
    breadcrumbs: Array.from({ length: 200 }, () => ({ message: 'write', data: { accessToken: 'secret' } })),
  }
  const result = sanitizeSentryEvent(input)
  assert.equal(result.contexts.trace.trace_id, input.contexts.trace.trace_id)
  assert.deepEqual(result.exception.values[0].stacktrace.frames, input.exception.values[0].stacktrace.frames)
  assert.deepEqual(result.fingerprint, ['persistence'])
  assert.equal(result.breadcrumbs.length, 60)
  const serialized = JSON.stringify(result)
  assert.ok(Buffer.byteLength(serialized) < 200_000)
  assert.doesNotMatch(serialized, /secret|private prompt|private body|private@example|192\.0\.2\.1|Users\/private/)
  assert.equal(input.user.email, 'private@example.com')
})

test('logs preserve token measurements but remove credentials, visited URLs, and arbitrary tool content', () => {
  const result = sanitizeSentryLog({ message: 'request Bearer abcdefg https://private.example/doc/42', attributes: { inputTokens: 17, cachedTokens: 2, url: 'https://private.example/secret', apiKey: 'secret', access_token: 'private-access-token', refresh_token: 'private-refresh-token', client_secret: 'private-client-secret', args: { command: 'private code' }, result: 'private output' } })
  assert.equal(result.attributes?.inputTokens, 17)
  assert.equal(result.attributes?.cachedTokens, 2)
  assert.equal(result.attributes?.url, '[Filtered URL]')
  assert.doesNotMatch(JSON.stringify(result), /abcdefg|"secret"|private\.example|private code|private output|private-access-token|private-refresh-token|private-client-secret/)
  assert.deepEqual(sanitizeDiagnosticData({ count: Infinity }), { count: null })
})

test('breadcrumbs are scrubbed when recorded, so the scope cached on disk holds no console arguments', () => {
  const crumb = {
    category: 'console', level: 'info', timestamp: 1,
    message: '[permission-site-trace][radius.renderer.permission-service] subscribing to prompt requests [object Object]',
    data: { logger: 'console', arguments: ['[permission-site-trace]', 'subscribing', { url: 'https://private.example/account/42?session=abc' }] },
  }
  const result = sanitizeSentryBreadcrumb(crumb)
  assert.deepEqual(result.data, { logger: 'console', arguments: '[Filtered]' })
  assert.equal(result.message, crumb.message)
  assert.equal(result.category, 'console')
  assert.doesNotMatch(JSON.stringify(result), /private\.example/)
  assert.equal(crumb.data.arguments.length, 3)

  const net = sanitizeSentryBreadcrumb({ category: 'electron.net', data: { url: 'https://radiusbrowser.com/api/updates?signature=abc123', status_code: 200 } })
  assert.deepEqual(net.data, { url: 'https://radiusbrowser.com/api/updates?signature=[Filtered]', status_code: 200 })
  assert.equal(sanitizeSentryBreadcrumb({ message: 'read /Users/private/file with Bearer abcdefg' }).message, 'read /[home]/file with Bearer [Filtered]')
  assert.deepEqual(sanitizeSentryBreadcrumb({ category: 'electron' }), { category: 'electron' })
})

test('trace carriers reject malformed IDs and header injection', () => {
  assert.equal(validTraceCarrier({ sentryTrace: 'x', baggage: 'x\r\ninjected' }).sentryTrace, undefined)
  assert.equal(validTraceCarrier({ baggage: 'x\r\ninjected' }).baggage, undefined)
  const trace = `${'a'.repeat(32)}-${'b'.repeat(16)}-1`
  assert.equal(validTraceCarrier({ sentryTrace: trace }).sentryTrace, trace)
})

test('operational forwarding is selective, content-free, and never replaces console behavior', () => {
  const calls: unknown[] = []
  const logs: unknown[] = []
  const target = { warn: (...args: unknown[]) => calls.push(args), error: (...args: unknown[]) => calls.push(args) }
  const dispose = installOperationalWarningReporter(target, (...args) => { logs.push(args) })
  target.warn('unrelated private console output')
  target.error('[updates] failed for /Users/private/file', Object.assign(new Error('private secret'), { code: 'ENOENT' }))
  assert.equal(calls.length, 2)
  assert.equal(logs.length, 1)
  assert.doesNotMatch(JSON.stringify(logs), /private|secret|Users/)
  assert.match(JSON.stringify(logs), /ENOENT/)
  dispose()
  target.warn('[updates] restored')
  assert.equal(logs.length, 1)
  assert.equal(inDiagnosticCohort('install', 5), inDiagnosticCohort('install', 5))
  assert.equal(inDiagnosticCohort('install', 0), false)
})

test('native thread payloads and span data cannot bypass the serialized event limit', () => {
  const event = { event_id: 'a'.repeat(32), message: 'large event', contexts: {trace:{trace_id:'b'.repeat(32)}}, threads: {values:Array(100).fill({stacktrace:{frames:Array(100).fill({function:'f'.repeat(1000),vars:{content:'PRIVATE'}})}})}, spans:Array(300).fill({description:'request',data:{prompt:'PRIVATE',details:'x'.repeat(3000)}}) }
  const result = sanitizeSentryEvent(event)
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 200_000)
  assert.equal(result.event_id,event.event_id)
  assert.equal(result.contexts.trace.trace_id,event.contexts.trace.trace_id)
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE/)
})


test('oversized native reports retain the crashed stack and symbolication IDs', () => {
  const event = {
    event_id: 'a'.repeat(32),
    debug_meta: { images: [{ type: 'macho', debug_id: 'native-debug-id', code_file: '/Users/private/Radius' }] },
    unknownLargeField: 'x'.repeat(300_000),
    threads: { values: [{ id: 1, crashed: true, stacktrace: { frames: [{ function: 'nativeSave', instruction_addr: '0xabc', vars: { content: 'PRIVATE' } }] } }] },
  }
  const result = sanitizeSentryEvent(event)
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 200_000)
  assert.equal(result.debug_meta.images[0].debug_id, 'native-debug-id')
  assert.equal(result.threads.values[0].stacktrace.frames[0].instruction_addr, '0xabc')
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|Users\/private/)
})

test('optional server instrumentation preserves work and original failures exactly once', async () => {
  const original = new Error('application failure')
  for (const instrument of [
    () => { throw new Error('SDK setup failed') },
    (run: () => Promise<number>) => { void run(); return Promise.reject(new Error('SDK cleanup failed')) },
  ]) {
    let calls = 0
    assert.equal(await withOptionalInstrumentation(async () => { calls++; return 42 }, instrument), 42)
    assert.equal(calls, 1)
    await assert.rejects(withOptionalInstrumentation(async () => { calls++; throw original }, instrument), error => error === original)
    assert.equal(calls, 2)
  }
})

test('diagnostic text keeps the 1,024 event bound by default, and redacts the same way at an explicit attachment bound', () => {
  const text = `/Users/alice/project?token=secret ${'x'.repeat(5_000)}`
  const event = redactDiagnosticText(text)
  const attachment = redactDiagnosticText(text, 64_000)
  assert.equal(event.length, 1_024)
  assert.ok(attachment.length > 5_000)
  for (const value of [event, attachment]) assert.doesNotMatch(value, /alice|secret/)
})
