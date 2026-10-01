import assert from 'node:assert/strict'
import test from 'node:test'

import { resolveAutomationSocketPath } from '../../src/main/features/automation/automation-socket-path.ts'

const FILE = 'ISSUE-0-b1fc6c8ad9a3-88888.sock'

test('prefers TMPDIR when the socket path fits', () => {
  const resolution = resolveAutomationSocketPath({ fileName: FILE, candidateDirs: ['/var/folders/ab/cdefghijklmnopqrstuvwxyz0123456/T', '/tmp'], maxBytes: 103 })
  assert.equal(resolution.path, `/var/folders/ab/cdefghijklmnopqrstuvwxyz0123456/T/${FILE}`)
  assert.equal(resolution.fallback, false)
})

test('falls back to a shorter directory when TMPDIR overshoots the sun_path limit', () => {
  // The Sep 22 2026 eval-guest layout: 77-byte TMPDIR + 32-byte socket name = 109 > 104.
  const deep = '/Users/admin/eval-vm-vm-eval-2026-09-22T08-19-57-613Z-4a2eef-s2.noindex/tmp'
  assert.ok(Buffer.byteLength(`${deep}/${FILE}`) > 103)
  const resolution = resolveAutomationSocketPath({ fileName: FILE, candidateDirs: [deep, '/tmp', '/Users/admin/.radius'], maxBytes: 103 })
  assert.equal(resolution.path, `/tmp/${FILE}`)
  assert.equal(resolution.fallback, true)
})

test('throws when no candidate fits instead of binding a path listen() will reject', () => {
  assert.throws(
    () => resolveAutomationSocketPath({ fileName: FILE, candidateDirs: ['/'.padEnd(120, 'x')], maxBytes: 103 }),
    /No socket directory keeps/,
  )
})
