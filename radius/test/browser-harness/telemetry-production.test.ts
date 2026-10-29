import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as contracts from '@inspector/contracts'
import * as scope from '../../src/main/features/browser-harness/telemetry/scope.ts'

const executable = ts.transpileModule(readFileSync(new URL('../../src/main/features/browser-harness/telemetry/production.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

test('production adapter emits sanitized logs; only unexpected/transport failures become issues', async () => {
  const analytics: unknown[] = [], logs: unknown[] = [], issues: unknown[] = []
  let breakMetadata = false, breakAnalytics = false
  const sentry = { logger: { info: (...args: unknown[]) => logs.push(args) }, captureMessage: (...args: unknown[]) => issues.push(args) }
  const deps: Record<string, unknown> = {
    electron: { app: { isPackaged: true, getVersion: () => '1.0.0' } },
    '@inspector/contracts': contracts,
    '@main/lib/build-metadata': { getRadiusBrowserBuildMetadata: () => { if (breakMetadata) throw new Error('bad metadata'); return { releaseChannel: 'nightly', source: { commitSha: 'abcdef1234567' } } } },
    '@main/lib/product-analytics': { captureBrowserProductAnalyticsEvent: (...args: unknown[]) => { if (breakAnalytics) throw new Error('sink down'); analytics.push(args) } },
    '@main/lib/observability/sentry-runtime': { withSentryMain: (fn: (sdk: typeof sentry) => void) => fn(sentry) },
    '../rpc/browser-harness-control-lease.ts': { browserHarnessLeaseProvider: () => 'codex-bridge' },
    './scope.ts': scope,
  }
  const exports = {} as typeof import('../../src/main/features/browser-harness/telemetry/production.ts')
  vm.runInNewContext(executable, { exports, process: { env: {} }, require: (name: string) => {
    assert.ok(name in deps, `Unexpected dependency: ${name}`)
    return deps[name]
  } })
  const call = (fn: () => Promise<unknown>) => exports.observeBrowserTool('browser_run', undefined, { code: 'secret-code', title: 'secret-title' }, async admit => { admit(); return fn() })
  await call(async () => ({ ok: false, error: 'No elements matched secret-selector' }))
  assert.equal(issues.length, 0)
  await assert.rejects(call(async () => { throw new Error('Protocol error with secret-page-content') }))
  assert.equal(issues.length, 1)
  assert.equal(analytics.length, 4)
  assert.equal(logs.length, 2)
  assert.doesNotMatch(JSON.stringify({ analytics, logs, issues }), /secret/)
  assert.match(JSON.stringify(issues), /"provider":"codex"/)
  breakMetadata = true
  breakAnalytics = true
  assert.equal(await call(async () => 42), 42)
  assert.equal(logs.length, 3, 'Sentry remains independent from the analytics sink')
})

test('tool normalization handles native, nested and MCP names without free-form tags', () => {
  for (const tool of ['browser_run', 'functions.browser_run', 'mcp__radius__browser_run']) assert.equal(contracts.normalizeBrowserTelemetryTool(tool), 'browser_run')
  assert.equal(contracts.normalizeBrowserTelemetryTool('secret code or URL'), 'unknown')
})
