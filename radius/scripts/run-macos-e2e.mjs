#!/usr/bin/env node
// Runs the macOS end-to-end test files (test/macos-only.json "e2e": files no
// suite script lists). They launch Radius or Electron, so they run only on
// macOS. RADIUS_TEST_SHARD=i/n runs every n-th file starting at the i-th.

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { shard } from './run-test-suites.mjs'

const radiusRoot = fileURLToPath(new URL('..', import.meta.url))
const { e2e } = JSON.parse(readFileSync(new URL('../test/macos-only.json', import.meta.url), 'utf8'))
// RADIUS_E2E_FILES (space-separated, relative to radius/) narrows the run,
// e.g. to re-test one failing file from a ci-try branch or a manual run.
// A ci-try branch can instead commit test/ci-try-e2e-files.txt (push runs
// have no inputs); pull request and manual runs ignore it.
const tryList = new URL('../test/ci-try-e2e-files.txt', import.meta.url)
const fromTryBranch = process.env.GITHUB_EVENT_NAME === 'push' && existsSync(tryList)
  ? readFileSync(tryList, 'utf8') : ''
const requested = (process.env.RADIUS_E2E_FILES || fromTryBranch).split(/\s+/).filter(Boolean)
const files = shard(requested.length ? requested : e2e, process.env.RADIUS_TEST_SHARD)
if (process.platform !== 'darwin') {
  console.log('[e2e] macOS only; skipping')
  process.exit(0)
}
// An empty file list would make `node --test` discover every test instead.
if (!files.length) {
  console.log('[e2e] no files in this shard')
  process.exit(0)
}
console.log(`[e2e] ${files.length} of ${requested.length || e2e.length} files${process.env.RADIUS_TEST_SHARD ? ` (shard ${process.env.RADIUS_TEST_SHARD})` : ''}`)
// Each file launches its own app; two at a time keeps them from starving
// each other for CPU and window-server time on a 6-core runner.
const result = spawnSync('pnpm', ['exec', 'tsx', '--tsconfig', 'tsconfig.test.json', '--test', '--test-concurrency=2',
  // TAP whatever the terminal (the virtual-display wrapper gives a TTY), and no
  // single hung test may take a shard's whole time budget.
  '--test-reporter=tap', '--test-timeout=900000', ...files], {
  cwd: radiusRoot, stdio: 'inherit',
})
process.exit(result.status ?? 1)
