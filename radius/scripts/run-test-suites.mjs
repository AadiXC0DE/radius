#!/usr/bin/env node
// Runs every Radius test suite and reports all failing suites at the end.
// A `&&` chain stopped at the first failing suite, so one failure hid every
// suite after it (most suites never ran in CI because of that).
//
//   node scripts/run-test-suites.mjs            all suites
//   node scripts/run-test-suites.mjs settings   only test:settings (names without the test: prefix)

import { spawnSync } from 'node:child_process'

export const SUITES = [
  'sync', 'rampart:unit', 'dev-launch', 'content-blocking', 'bookmarks', 'passwords', 'pip', 'profiles',
  'replay', 'observability', 'process-env', 'settings', 'keybindings', 'updates', 'project-git',
  'file-viewer', 'worktrees', 'browser-harness', 'automation', 'browser-surfaces', 'native-shell',
  'tab-layout', 'chat-streaming', 'chat-pages', 'chat-delivery', 'chat-blobs', 'last-turn-diffs',
  'windows', 'extensions', 'release-packaging',
]

function main(selected) {
  const unknown = selected.filter((name) => !SUITES.includes(name))
  if (unknown.length) {
    console.error(`Unknown suites: ${unknown.join(', ')}`)
    return 2
  }
  const suites = selected.length ? selected : SUITES
  const results = []
  for (const suite of suites) {
    const started = Date.now()
    console.log(`\n=== test:${suite}`)
    const result = spawnSync('pnpm', ['run', `test:${suite}`], { stdio: 'inherit', shell: process.platform === 'win32' })
    const seconds = Math.round((Date.now() - started) / 1000)
    results.push({ suite, ok: result.status === 0, seconds })
  }
  console.log('\n=== Radius test suites')
  for (const { suite, ok, seconds } of results) console.log(`${ok ? 'pass' : 'FAIL'}  test:${suite}  ${seconds}s`)
  const failed = results.filter((result) => !result.ok)
  console.log(failed.length ? `\n${failed.length} of ${results.length} suites failed` : `\nAll ${results.length} suites passed`)
  return failed.length ? 1 : 0
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv.slice(2))
