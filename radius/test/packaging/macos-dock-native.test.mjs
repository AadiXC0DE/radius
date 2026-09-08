import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

test('native Dock reconciliation preserves real plist values in an isolated preference domain', {
  skip: process.platform !== 'darwin',
  timeout: 60_000,
}, (context) => {
  const root = mkdtempSync(join(homedir(), '.radius-dock-test-'))
  try {
    const binary = join(root, 'dock-test')
    const source = fileURLToPath(new URL('./macos-dock-native.mm', import.meta.url))
    execFileSync('/usr/bin/xcrun', [
      'clang++', '-std=c++20', '-fobjc-arc', '-framework', 'Foundation', source, '-o', binary,
    ], { timeout: 45_000, encoding: 'utf8' })
    const output = execFileSync(binary, [root], { timeout: 10_000, encoding: 'utf8' })
    assert.match(output, /\d+ native Dock checks passed/)
    context.diagnostic(output.trim())
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
