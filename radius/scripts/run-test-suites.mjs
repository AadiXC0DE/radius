#!/usr/bin/env node
// Runs every Radius test suite and reports all failing suites at the end.
// A `&&` chain stopped at the first failing suite, so one failure hid every
// suite after it (most suites never ran in CI because of that).
//
//   node scripts/run-test-suites.mjs            all suites
//   node scripts/run-test-suites.mjs settings   only test:settings (names without the test: prefix)
//   RADIUS_TEST_SHARD=2/4 node scripts/run-test-suites.mjs   every 4th suite, starting at the 2nd (CI)

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// RADIUS_TEST_SCOPE=portable|macos splits test files between CI's Linux and
// macOS jobs (see test/helpers/test-scope.mjs and test/macos-only.json).
const scopeHook = fileURLToPath(new URL('../test/helpers/test-scope.mjs', import.meta.url))

export const SUITES = [
  'sync', 'rampart:unit', 'dev-launch', 'content-blocking', 'bookmarks', 'passwords', 'pip', 'profiles',
  'replay', 'observability', 'process-env', 'settings', 'keybindings', 'updates', 'project-git',
  'file-viewer', 'worktrees', 'browser-harness', 'automation', 'browser-surfaces', 'native-shell',
  'tab-layout', 'chat-streaming', 'chat-pages', 'chat-delivery', 'chat-blobs', 'chat-inspector',
  'last-turn-diffs', 'windows', 'extensions', 'release-packaging',
]

/** The suites shard `index/count` runs: every count-th suite from index (1-based). */
export function shard(suites, spec) {
  if (!spec) return suites
  const match = /^(\d+)\/(\d+)$/.exec(spec)
  const index = match ? Number(match[1]) : NaN
  const count = match ? Number(match[2]) : NaN
  if (!(count >= 1 && index >= 1 && index <= count)) throw new Error(`RADIUS_TEST_SHARD must be i/n with 1 <= i <= n, got ${spec}`)
  return suites.filter((_, position) => position % count === index - 1)
}

function main(selected) {
  const unknown = selected.filter((name) => !SUITES.includes(name))
  if (unknown.length) {
    console.error(`Unknown suites: ${unknown.join(', ')}`)
    return 2
  }
  const suites = shard(selected.length ? selected : SUITES, process.env.RADIUS_TEST_SHARD)
  const results = []
  for (const suite of suites) {
    const started = Date.now()
    console.log(`\n=== test:${suite}`)
    const env = { ...process.env }
    if (env.RADIUS_TEST_SCOPE) env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ''} --import=${scopeHook}`.trim()
    const result = spawnSync('pnpm', ['run', `test:${suite}`], { stdio: 'inherit', env, shell: process.platform === 'win32' })
    const seconds = Math.round((Date.now() - started) / 1000)
    results.push({ suite, ok: result.status === 0, seconds })
  }
  console.log(`\n=== Radius test suites${process.env.RADIUS_TEST_SCOPE ? ` (scope: ${process.env.RADIUS_TEST_SCOPE})` : ''}`)
  for (const { suite, ok, seconds } of results) console.log(`${ok ? 'pass' : 'FAIL'}  test:${suite}  ${seconds}s`)
  const failed = results.filter((result) => !result.ok)
  console.log(failed.length ? `\n${failed.length} of ${results.length} suites failed` : `\nAll ${results.length} suites passed`)
  return failed.length ? 1 : 0
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv.slice(2))
