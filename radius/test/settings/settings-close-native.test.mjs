import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import test from 'node:test'

// Included by test:settings and macos-only.json, so CI's macOS settings shard
// exercises the actual AppKit monitor. All test windows remain unordered.
test('Settings owns Cmd+W without stealing browser, recorder or modal input', {
  skip: process.platform !== 'darwin', timeout: 120_000,
}, () => {
  const radius = resolve(import.meta.dirname, '../..')
  // This standalone AppKit executable only needs N-API declarations, not an
  // Electron ABI. setup-node's distribution includes them beside bin/node.
  // Native addon builds use a private, ephemeral header cache: do not rely on it.
  const headers = process.env.RADIUS_NODE_HEADERS ?? process.env.RADIUS_ELECTRON_HEADERS_DIR
    ?? resolve(dirname(realpathSync(process.execPath)), '../include/node')
  assert(existsSync(join(headers, 'node_api.h')), 'Set RADIUS_NODE_HEADERS to a directory containing node_api.h')
  const output = mkdtempSync(join(tmpdir(), 'radius-settings-close-test-'))
  try {
    const binary = join(output, 'settings-close')
    execFileSync('clang++', ['-fobjc-arc', '-std=c++20', '-mmacosx-version-min=13.0', '-I', headers,
      join(radius, 'native/macos-settings/tests/settings-close-routing.mm'), '-o', binary,
      ...['AppKit', 'CoreImage', 'CoreText', 'QuartzCore', 'Metal', 'Security', 'SecurityInterface', 'UniformTypeIdentifiers']
        .flatMap(name => ['-framework', name]), '-Wl,-undefined,dynamic_lookup'], { timeout: 100_000, stdio: 'pipe' })
    const result = execFileSync(binary, [], { timeout: 15_000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1' } })
    assert.equal(result, '')
  } finally { rmSync(output, { recursive: true, force: true }) }
})
