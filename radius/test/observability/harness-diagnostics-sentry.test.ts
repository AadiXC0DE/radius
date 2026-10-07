import assert from 'node:assert/strict'
import test from 'node:test'

import {
  HARNESS_DIAGNOSTIC_PREFIX,
  classifyCodexAppServerLogLine,
  parseHarnessDiagnosticLine,
} from '../../src/main/lib/agent-runtime/harness-diagnostics.ts'
import { buildHarnessDiagnosticBreadcrumb } from '../../src/main/lib/agent-runtime/harness-diagnostics-sentry.ts'
import { buildTurnStallData } from '../../src/main/lib/observability/agent-turn-stall-data.ts'
import {
  checkTurnStall,
  createTurnStallState,
  noteTurnActivity,
  type TurnStallReport,
} from '../../src/main/lib/observability/agent-turn-stall-monitor.ts'

// Regression model of Relay's default @password:filter rule, whose _meta
// annotations identified the loss in ISSUE-0. This is not a full Relay SDK.
// Source: getsentry/relay, relay-pii/src/regexes.rs (verified 2026-10-07).
// TOKEN_KEY_REGEX applies to keys; PASSWORD_KEY_REGEX applies to keys AND values.
// The real Relay check also confirms filtered numeric fields become null.
const TOKEN_KEY = /token/i
const PASSWORD_KEY = /password|secret|passwd|api[-_]key|apikey|auth|credentials|mysql_pwd|privatekey|private[-_]key|token[^\s]*[:=]|^otp$|^two[-_]factor$/i
function passwordFilter(value: unknown, key = ''): unknown {
  if (TOKEN_KEY.test(key) || PASSWORD_KEY.test(key)) return typeof value === 'string' ? '[Filtered]' : null
  if (typeof value === 'string') {
    if (PASSWORD_KEY.test(value)) return '[Filtered]'
    return value.replace(/\b(Bearer\s+)([^\s]+)/gi, '$1[Filtered]')
  }
  if (Array.isArray(value)) return value.map((entry) => passwordFilter(entry))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, passwordFilter(v, k)]))
  }
  return value
}

const context = { requestId: 'req-1', turnId: 'turn-1', runId: 'run-1', conversationId: 'conv-1', provider: 'codex-bridge', model: 'gpt-5.6-sol' }
const at = '2026-10-07T15:00:00.000Z'

function breadcrumbFor(line: string) {
  const classified = classifyCodexAppServerLogLine(line)
  assert.ok(classified)
  const parsed = parseHarnessDiagnosticLine(HARNESS_DIAGNOSTIC_PREFIX + JSON.stringify({
    source: 'codex-app-server', requestId: context.requestId, at, ...classified,
  }))
  assert.ok(parsed)
  return buildHarnessDiagnosticBreadcrumb(parsed, 'codex')
}

test('diagnostic classification and correlation survive when Relay filters the message', () => {
  const breadcrumb = breadcrumbFor(`${at} ERROR codex_core::auth: refresh failed: request timed out (ETIMEDOUT)`)
  assert.equal(passwordFilter(breadcrumb.message), '[Filtered]', 'reproduce the original message loss')
  assert.equal(breadcrumb.data.diagnosticCategory, 'log.error')
  assert.equal(breadcrumb.data.component, 'identity')
  assert.equal(breadcrumb.data.failureKind, 'timeout')
  assert.equal(breadcrumb.data.errorCode, 'ETIMEDOUT')
  assert.equal(breadcrumb.data.requestId, context.requestId)
  assert.equal(breadcrumb.data.at, at)
  assert.deepEqual(passwordFilter(breadcrumb), { ...breadcrumb, message: '[Filtered]' })
})

test('provider and retry diagnostics retain numeric evidence separately from redacted text', () => {
  const samples = [
    { message: 'codex_core::client: request failed with status 429 Too Many Requests; Authorization: Bearer fake-value', expected: { httpStatus: 429, failureKind: 'rate-limit' } },
    { message: 'codex_api::transport: unexpected HTTP/2 503 Service Unavailable', expected: { httpStatus: 503, failureKind: 'server' } },
    { message: 'codex_core::auth: request failed: status_code=401', expected: { httpStatus: 401, failureKind: 'identity' } },
    { message: 'codex_core::session: startup auth prewarm failed: Missing environment variable: `AZURE_OPENAI_API_KEY`.', expected: { failureKind: 'configuration' } },
    { message: 'codex_core::client: stream disconnected - retrying sampling request (2/5): ECONNRESET', expected: { retryAttempt: 2, retryLimit: 5, errorCode: 'ECONNRESET', failureKind: 'connection' } },
    { message: 'codex_core::models_manager::manager: model catalog request timed out', expected: { component: 'model-catalog', failureKind: 'timeout' } },
  ]
  for (const { message, expected } of samples) {
    const breadcrumb = breadcrumbFor(`${at} WARN ${message}`)
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(breadcrumb.data[key as keyof typeof breadcrumb.data], value, message)
    }
    assert.deepEqual(passwordFilter(breadcrumb.data), breadcrumb.data, message)
    assert.doesNotMatch(JSON.stringify(breadcrumb), /fake-value/)
  }
})

test('span numbers do not become HTTP statuses or retry counts; summaries precede truncation', () => {
  const breadcrumb = breadcrumbFor(`${at} WARN turn{turn.id=503 usedTokens=429}: codex_core::client: request failed ${'x'.repeat(650)} status 502`)
  assert.equal(breadcrumb.data.httpStatus, 502)
  assert.equal(breadcrumb.data.retryAttempt, undefined)
  assert.equal(breadcrumb.data.failureKind, 'server')
  assert.doesNotMatch(breadcrumb.message, /status 502/, 'detail can be truncated without losing the structured status')
  const noStatus = breadcrumbFor(`${at} WARN turn{turn.id=503 usedTokens=429}: codex_core::client: model request failed`)
  assert.equal(noStatus.data.httpStatus, undefined)
})

test('worker extras cannot leak credentials or override diagnostic correlation', () => {
  const breadcrumb = buildHarnessDiagnosticBreadcrumb({
    source: 'codex-app-server', category: 'log.error', level: 'error',
    requestId: context.requestId, at,
    message: 'Authorization: Bearer fake-bearer OPENAI_API_KEY=sk-fake-assignment https://user:pass@example.test/path?key=fake-query',
    data: {
      requestId: 'wrong-request', at: 'wrong-time', extensionId: 'wrong-extension', diagnosticCategory: 'wrong-category',
      accessToken: 'fake-access', password: 'fake-password', nested: { arbitrary: 'fake-nested' },
      component: 'auth=unused-value', failureKind: 'fake-kind', errorCode: 'sk-fake-code',
      httpStatus: '401', retryAttempt: Infinity, retryLimit: -1,
    },
  }, 'codex')
  assert.doesNotMatch(JSON.stringify(breadcrumb), /fake-|wrong-|unused-value|user:pass|\?key=/)
  assert.equal(breadcrumb.data.requestId, context.requestId)
  assert.equal(breadcrumb.data.at, at)
  assert.equal(breadcrumb.data.extensionId, 'codex')
  assert.equal(breadcrumb.data.diagnosticCategory, 'log.error')
  assert.equal(breadcrumb.data.errorCode, undefined)
  assert.equal(breadcrumb.data.httpStatus, undefined)
  assert.equal(breadcrumb.data.retryAttempt, undefined)
  assert.deepEqual(passwordFilter(breadcrumb.data), breadcrumb.data)
  assert.deepEqual(passwordFilter({ accessToken: 'a', password: 'b' }), { accessToken: '[Filtered]', password: '[Filtered]' })
})

test('usage and timing survive all stall lifecycle payloads without changing canonical counts', () => {
  assert.deepEqual(passwordFilter({ usedTokens: 30_903 }), { usedTokens: null })
  assert.equal(passwordFilter(JSON.stringify({ usedTokens: 30_903 })), '[Filtered]')
  const state = createTurnStallState(0)
  const reports: ReturnType<typeof buildTurnStallData>[] = []
  let now = 0
  const report = (event: TurnStallReport) => reports.push(buildTurnStallData(event, now, false))
  noteTurnActivity(state, { kind: 'context.updated', seq: 1, payload: { usedTokens: 30_903 } }, context, report, 1_000)
  now = 100_000
  checkTurnStall(state, context, report, now)
  now = 200_000
  noteTurnActivity(state, { kind: 'reasoning.started', seq: 2 }, context, report, now)
  now = 300_000
  checkTurnStall(state, context, report, now)
  now = 400_000
  noteTurnActivity(state, { kind: 'turn.completed', seq: 3 }, context, report, now)
  assert.equal(reports.length, 4, 'initial stall, recovery, next stall, ended-stalled')
  for (const data of reports) {
    assert.equal(data.contextUsageCount, 30_903)
    assert.equal('usedTokens' in data, false)
    assert.deepEqual(passwordFilter(data), data)
    assert.equal(passwordFilter(JSON.stringify(data)), JSON.stringify(data))
    assert.equal(data.requestId, context.requestId)
  }
  assert.equal(reports[0].silentMs, 99_000)
  assert.equal(reports[0].turnAgeMs, 100_000)
  assert.equal(reports[1].silentMs, 199_000)
  assert.equal(state.usedTokens, 30_903)
})

test('unknown usage remains distinct from zero and a tool started at time zero retains its age', () => {
  const state = createTurnStallState(0)
  const report: TurnStallReport = { kind: 'stalled', silentMs: 90_000, state, context }
  assert.equal(buildTurnStallData(report, 90_000, false).contextUsageCount, null)
  state.usedTokens = 0
  state.pendingToolName = 'browser_run'
  state.pendingToolStartedAt = 0
  const data = buildTurnStallData(report, 90_000, false)
  assert.equal(data.contextUsageCount, 0)
  assert.equal(data.pendingToolMs, 90_000)
  assert.equal(data.phase, 'tool')
})
