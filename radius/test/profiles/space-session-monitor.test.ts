import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import type { SpaceSessionDecision } from '../../src/main/features/profiles/window-manager/space-session-router'

function monitor() {
  const breadcrumbs: unknown[] = [], events: Array<{ message: string; context: Record<string, unknown> }> = []
  const sentry = { addBreadcrumb: (value: unknown) => breadcrumbs.push(value),
    captureMessage: (message: string, context: Record<string, unknown>) => events.push({ message, context }) }
  const require = createRequire(import.meta.url), exports = {}
  const code = ts.transpileModule(readFileSync(new URL('../../src/main/features/profiles/window-manager/space-session-monitor.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  vm.runInNewContext(code, { exports, require: (id: string) => id.endsWith('sentry-runtime')
    ? { withSentryMain: (run: (s: typeof sentry) => void) => run(sentry) } : require(id) })
  return { api: exports as { reportSpaceSessionDecision(value: SpaceSessionDecision): void; reportSpaceSessionStorageFailure(operation: string): void }, breadcrumbs, events }
}

function decision(reason: SpaceSessionDecision['reason']): SpaceSessionDecision {
  const ref = { profileId: 'Private Profile', spaceId: 'Private Space', sessionId: 'private-session-id' }
  const saved = { id: ref.sessionId, updatedAt: 1, tabs: [{ id: 'private-tab-id', title: 'Private Title',
    url: 'https://private.example/?token=secret', metadata: { path: '/private/project' } }], groups: [], activeTabId: 'private-tab-id' }
  return { reason, source: ref, space: { id: ref.spaceId, profileId: ref.profileId }, selected: ref, saved, candidates: Array.from({ length: 50 }, () => saved) }
}

test('selection monitoring sends bounded structural evidence without browsing data or readable identifiers', () => {
  const { api, breadcrumbs, events } = monitor()
  api.reportSpaceSessionDecision(decision('last-active'))
  assert.equal(events.length, 0)
  assert.equal(breadcrumbs.length, 1)
  const data = (breadcrumbs[0] as { data: { candidates: unknown[]; candidateCount: number; selectedCounts: { tabs: number } } }).data
  assert.equal(data.candidates.length, 20)
  assert.equal(data.candidateCount, 50)
  assert.equal(data.selectedCounts.tabs, 1)
  assert.doesNotMatch(JSON.stringify(breadcrumbs), /private|Private|https:|secret|metadata|project|title/)
})

test('missing associations and unassigned saved state produce actionable Sentry issues', () => {
  const { api, events } = monitor()
  api.reportSpaceSessionDecision(decision('missing-associated'))
  api.reportSpaceSessionDecision(decision('unassigned'))
  assert.equal(events.length, 2)
  assert.deepEqual(Array.from(events[0].context.fingerprint as string[]), ['space-session-restore', 'missing-associated'])
  assert.equal(events[0].context.level, 'warning')
  assert.doesNotMatch(JSON.stringify(events), /private|Private|https:|secret/)
})

test('association storage errors are reported without exception text or filesystem paths', () => {
  const { api, events } = monitor()
  for (const operation of ['read', 'write', 'invalid']) api.reportSpaceSessionStorageFailure(operation)
  assert.equal(events.length, 3)
  assert(events.every(event => event.context.level === 'error'))
})

test('native persistence failures report once per failure class and honor Sentry availability', () => {
  let enabled = false
  const events: unknown[] = []
  const exports: Record<string, any> = {}
  const code = ts.transpileModule(readFileSync(new URL('../../src/main/features/tabs/tab-session-monitor.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  vm.runInNewContext(code, { exports, require: () => ({ withSentryMain: (run: (sdk: unknown) => void) => {
    if (enabled) run({ captureMessage: (message: string, context: unknown) => events.push({ message, context }) })
  } }) })
  exports.reportTabSessionFailure('read', 'native-error')
  assert.equal(events.length, 0)
  enabled = true
  for (let i = 0; i < 5; i++) exports.reportTabSessionFailure('read', 'native-error')
  exports.reportTabSessionFailure('write', 'round-trip-mismatch')
  exports.reportTabSessionFailure('flush', 'failed')
  assert.equal(events.length, 3)
})
