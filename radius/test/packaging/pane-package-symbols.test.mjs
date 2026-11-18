import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { machOSectionFingerprint, stripLocalSymbolsPreservingRuntime } from '../../scripts/lib/pane-package-symbols.mjs'

function fixture() {
  const bytes = Buffer.alloc(188)
  bytes.writeUInt32LE(0xfeedfacf); bytes.writeUInt32LE(1, 16); bytes.writeUInt32LE(152, 20)
  bytes.writeUInt32LE(0x19, 32); bytes.writeUInt32LE(152, 36); bytes.writeUInt32LE(1, 96)
  bytes.write('__text', 104); bytes.write('__TEXT', 120)
  bytes.writeBigUInt64LE(4n, 144); bytes.writeUInt32LE(184, 152)
  bytes.writeUInt32LE(0x80000400, 168); bytes.writeUInt32LE(0xd65f03c0, 184)
  return bytes
}

test('fingerprints mapped section bytes and rejects malformed ranges', () => {
  const root = mkdtempSync(join(tmpdir(), 'radius-pane-symbols-')), file = join(root, 'fixture')
  try {
    const bytes = fixture(); writeFileSync(file, bytes)
    assert.deepEqual(machOSectionFingerprint(file), [{ segment: '__TEXT', name: '__text', size: 4,
      sha256: createHash('sha256').update(bytes.subarray(184)).digest('hex') }])
    for (const corrupt of [b => b.writeUInt32LE(0, 0), b => b.writeUInt32LE(4096, 36),
      b => b.writeUInt32LE(500, 152), b => b.writeBigUInt64LE(999999n, 144)]) {
      const invalid = fixture(); corrupt(invalid); writeFileSync(file, invalid)
      assert.throws(() => machOSectionFingerprint(file))
    }
  } finally { rmSync(root, {recursive:true,force:true}) }
})

test('local-symbol stripping preserves compiled code, exported API and signature', {skip:process.platform !== 'darwin'}, () => {
  const root = mkdtempSync(join(tmpdir(), 'radius-pane-symbols-live-')), file = join(root, 'fixture.dylib')
  try {
    execFileSync('xcrun', ['clang', '-x', 'c', '-dynamiclib', '-O0', '-g', '-o', file, '-'], {
      input: 'static int pane_local(int x) { return x + 42; } int pane_export(int x) { return pane_local(x); }',
    })
    const result = stripLocalSymbolsPreservingRuntime(file)
    execFileSync('codesign', ['--verify', file], { stdio: 'pipe' })
    assert(result.removedBytes > 0)
    assert.equal(result.exportCount, 1)
    assert.equal(result.runtimeSectionsSHA256.length, 64)
  } finally { rmSync(root, {recursive:true,force:true}) }
})
