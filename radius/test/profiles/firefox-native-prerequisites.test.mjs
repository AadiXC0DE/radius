import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

test('macOS Firefox credential prerequisites compile and operate on synthetic in-memory data only', { skip: process.platform !== 'darwin', timeout: 60000 }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'radius-firefox-native-prerequisites-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const source = fileURLToPath(new URL('../../native/firefox-import/Tests/Prerequisites.swift', import.meta.url))
  const executable = join(dir, 'prerequisites')
  execFileSync('/usr/bin/xcrun', ['swiftc', '-O', source, '-o', executable], { timeout: 45000, stdio: ['ignore', 'pipe', 'pipe'] })
  const output = execFileSync(executable, { encoding: 'utf8', timeout: 10000 })
  assert.match(output, /CommonCrypto PBKDF2, CryptoKit AES-GCM, SQLite3 OK; importer NOT implemented/)
})
