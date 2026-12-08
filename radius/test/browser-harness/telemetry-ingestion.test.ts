import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import vm from 'node:vm'
import ts from 'typescript'
import * as contracts from '@inspector/contracts'
import { traceBrowserTool, recordBrowserMetric } from '../../src/main/features/browser-harness/telemetry/scope.ts'
import { createBrowserTelemetryDelivery } from '../../src/main/lib/browser-telemetry-delivery.ts'

// Exercise the actual backend source without importing desktop dependencies
// into the website's filtered install / production TypeScript build graph.
function loadModule<T>(file: string, dependencies: Record<string, unknown>, globals: Record<string, unknown> = {}): T {
  const executable = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {} as T
  vm.runInNewContext(executable, { exports, Request, Response, TextEncoder, AbortController, setTimeout, clearTimeout, ...globals,
    require: (name: string) => { assert.ok(name in dependencies, `Unexpected dependency: ${name}`); return dependencies[name] },
  })
  return exports
}

test('producer -> delivery -> authenticated route -> capture preserves outcomes, recovery and retry identity', {
  skip: !existsSync(new URL('../../../website/src/lib/posthog.ts', import.meta.url))
    && 'Requires private website/ backend sources outside the standalone OSS repo',
}, async () => {
  const captured: Array<{ event: string; uuid: string; timestamp: string; properties: contracts.BrowserTelemetryProperties }> = []
  const posthog = loadModule<Record<string, unknown>>('../../../website/src/lib/posthog.ts', {
    '@inspector/contracts': contracts,
    '@inspector/logger': { createLogger: () => ({ info() {}, warn() {} }) },
  }, {
    process: { env: { POSTHOG_API_KEY: 'phc_test', POSTHOG_HOST: 'https://capture.test' } },
    fetch: async (_url: unknown, init?: RequestInit) => {
      captured.push(JSON.parse(String(init?.body)))
      return new Response(null, { status: captured.length === 1 ? 503 : 200 })
    },
  })
  const { POST } = loadModule<{ POST: (request: Request) => Promise<Response> }>(
    '../../../website/src/app/api/analytics/events/route.ts', {
      '@inspector/contracts': contracts,
      '@/lib/posthog': posthog,
      '@/lib/auth-verify': {
        extractBearerToken: (header: string | null) => header === 'Bearer test-token' ? 'test-token' : null,
        verifyAccessToken: async () => ({ sub: 'telemetry-test-user', provider: 'workos' }),
      },
    },
  )
  const losses: unknown[] = []
  const delivery = createBrowserTelemetryDelivery({ retryMs: 1,
    send: async event => {
      const response = await POST(new Request('http://localhost/api/analytics/events', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' }, body: JSON.stringify(event),
      }))
      return response.ok ? 'sent' : 'retry'
    },
    health: health => { losses.push(health) },
  })
  for (const mode of ['success', 'failure', 'timeout', 'recovery']) {
    await traceBrowserTool({
      tool: 'browser_run', provider: 'codex', app_version: '1.0.0', build_sha: 'abcdef1234567',
      release_channel: 'nightly', environment: 'eval', timeout_ms: 1000, unresolved_after_ms: 61000,
    }, (event, properties) => delivery.enqueue({ event, properties }), async admit => {
      admit()
      if (mode === 'recovery') { recordBrowserMetric('overlay_recovery_attempts'); recordBrowserMetric('overlay_recovery_succeeded') }
      if (mode === 'failure') return { ok: false, error: 'No elements matched private selector' }
      if (mode === 'timeout') throw new Error('browser_run timed out after 1000ms')
      return { ok: true }
    }).catch(() => {})
  }
  const until = Date.now() + 5000
  while (delivery.size() && Date.now() < until) await delay(5)
  assert.equal(delivery.size(), 0)
  assert.deepEqual(losses, [])
  assert.equal(captured.length, 9) // Eight events plus the first start retried.
  assert.equal(new Set(captured.map(event => event.uuid)).size, 8)
  assert.equal(captured[0].uuid, captured[1].uuid)
  assert.equal(captured[0].timestamp, captured[1].timestamp)
  const terminal = captured.filter(event => event.event === 'radius_browser_tool_completed').map(event => event.properties)
  assert.deepEqual(terminal.map(event => event.outcome), ['success', 'failure', 'timeout', 'success'])
  assert.equal(terminal[3].overlay_recovery_succeeded, 1)
  assert.doesNotMatch(JSON.stringify(captured), /private selector/)
})
