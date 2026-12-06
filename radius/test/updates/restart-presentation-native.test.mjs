import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

test('native restart retains card, controls, focus and bounded text across phases', {
  skip: process.platform !== 'darwin', timeout: 120_000,
}, () => {
  const headers = process.env.RADIUS_NODE_HEADERS ?? process.env.RADIUS_ELECTRON_HEADERS_DIR
    ?? resolve(dirname(realpathSync(process.execPath)), '../include/node')
  assert(existsSync(join(headers, 'node_api.h')), 'Set RADIUS_NODE_HEADERS to a directory containing node_api.h')
  const output = mkdtempSync(join(tmpdir(), 'radius-restart-presentation-'))
  try {
    const binary = join(output, 'test')
    execFileSync('clang++', ['-fobjc-arc', '-std=c++20', '-mmacosx-version-min=13.0', '-I', headers,
      resolve(import.meta.dirname, '../../native/macos-worktree-delete-dialog/tests/restart-presentation.mm'),
      '-o', binary, '-framework', 'AppKit', '-framework', 'QuartzCore', '-Wl,-undefined,dynamic_lookup'],
    { timeout: 100_000, stdio: 'pipe' })
    execFileSync(binary, [], { timeout: 15_000, stdio: 'pipe' })
  } finally { rmSync(output, { recursive: true, force: true }) }
})
