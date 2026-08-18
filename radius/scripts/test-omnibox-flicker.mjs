#!/usr/bin/env node
// Deterministic suite for the renderer ordering gate, end-to-end wiring,
// onboarding Shortcuts DB import contract, and native AppKit decision.

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const radiusRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function run(label, command, args) {
  process.stdout.write(`\n=== ${label} ===\n`)
  const result = spawnSync(command, args, {
    cwd: radiusRoot,
    stdio: 'inherit',
  })
  const ok = result.status === 0
  process.stdout.write(`--- ${label}: ${ok ? 'PASS' : 'FAIL'} ---\n`)
  return ok
}

const results = [
  run('renderer ordering, wiring, and onboarding import contract', 'pnpm', [
    'exec',
    'tsx',
    '--tsconfig',
    'tsconfig.test.json',
    '--test',
    'test/navigation/omnibar-presentation-controller.test.ts',
    'test/navigation/omnibox-batch-gate.test.ts',
    'test/navigation/omnibox-inline-flicker-wiring.test.ts',
    'test/profiles/omnibox-shortcuts-import-contract.test.ts',
  ]),
]

const nativeRunner = resolve(radiusRoot, 'native/macos-omnibar-overlay/test/run.sh')
if (process.platform === 'darwin' && existsSync(nativeRunner)) {
  results.push(run('native inline stickiness', 'bash', [
    nativeRunner,
  ]))
} else {
  process.stdout.write('\n(skipping native inline-stickiness test: not macOS or runner missing)\n')
}

const failed = results.filter((ok) => !ok).length
process.stdout.write(
  `\n==================\nomnibox-flicker suite: ${
    failed === 0 ? 'ALL PASSED' : `${failed} LAYER(S) FAILED`
  }\n==================\n`,
)
process.exit(failed === 0 ? 0 : 1)
