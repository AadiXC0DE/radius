#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const solRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function run(label, command, args) {
  process.stdout.write(`\n=== ${label} ===\n`)
  const result = spawnSync(command, args, {
    cwd: solRoot,
    stdio: 'inherit',
  })
  if (result.status !== 0) {
    process.stderr.write(`--- ${label}: FAIL ---\n`)
    return false
  }
  process.stdout.write(`--- ${label}: PASS ---\n`)
  return true
}

const results = [
  run('renderer ordering and wiring', 'pnpm', [
    'exec',
    'tsx',
    '--tsconfig',
    'tsconfig.test.json',
    '--test',
    'test/navigation/omnibox-batch-gate.test.ts',
    'test/navigation/omnibox-inline-flicker-wiring.test.ts',
  ]),
]

if (process.platform === 'darwin') {
  results.push(run('native inline stickiness', 'bash', [
    'native/macos-omnibar-overlay/test/run.sh',
  ]))
}

process.exit(results.every(Boolean) ? 0 : 1)
