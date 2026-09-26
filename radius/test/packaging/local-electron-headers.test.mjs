import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import helpers from '../../scripts/lib/local-electron-headers.cjs'

function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'radius-header-test-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const out = path.join(root, 'src/out/TestingSisoLocal')
  const executable = path.join(out, 'Electron.app/Contents/MacOS/Electron')
  mkdirSync(path.dirname(executable), { recursive: true })
  writeFileSync(executable, '')
  const tarball = path.join(out, 'gen/node_headers.tar.gz')
  mkdirSync(path.dirname(tarball), { recursive: true })
  writeFileSync(tarball, 'headers-a')
  const receipt = {
    worktreeRoot: root, build: { build: 'TestingSisoLocal' },
    binary: { path: executable, version: 'v44.2.0-sandbox.1.0.16' },
    source: { fingerprint: 'test-source' },
  }
  const save = () => writeFileSync(path.join(out, 'build-receipt.json'), JSON.stringify(receipt))
  save()
  return { root, out, executable, tarball, receipt, save }
}

test('local headers are tied to the exact receipt and source, not installed Electron', t => {
  const f = fixture(t)
  assert.deepEqual(helpers.localElectronHeaders(f.executable), {
    version: '44.2.0', tarball: f.tarball, execPath: f.executable, sourceFingerprint: 'test-source',
  })
})
test('no override and packaged binaries retain the package-header path', t => {
  assert.equal(helpers.localElectronHeaders(), null)
  const f = fixture(t)
  rmSync(path.join(f.out, 'build-receipt.json'))
  assert.equal(helpers.localElectronHeaders(f.executable), null)
})
test('selector symlinks resolve to the canonical lane', t => {
  const f = fixture(t)
  const selector = path.join(f.root, 'selector')
  symlinkSync(f.out, selector)
  const local = helpers.localElectronHeaders(path.join(selector, 'Electron.app/Contents/MacOS/Electron'))
  assert.equal(local.execPath, f.executable)
  assert.equal(local.tarball, f.tarball)
})
test('a receipt for another binary is rejected', t => {
  const f = fixture(t)
  f.receipt.binary.path = f.tarball
  f.save()
  assert.throws(() => helpers.localElectronHeaders(f.executable), /does not identify/)
})
test('missing local headers fail instead of silently using installed package headers', t => {
  const f = fixture(t)
  rmSync(f.tarball)
  assert.throws(() => helpers.localElectronHeaders(f.executable), /build electron:node_headers/)
})
test('same-version header changes invalidate the native stamp', t => {
  const f = fixture(t)
  const config = { version: '44.2.0', artifactVersion: '44.2.0', tarball: f.tarball, arch: 'arm64' }
  const before = helpers.headerIdentity(config)
  writeFileSync(f.tarball, 'headers-b')
  assert.notDeepEqual(helpers.headerIdentity(config), before)
})
test('architecture and lane source changes invalidate the native stamp', t => {
  const f = fixture(t)
  const config = { version: '44.2.0', tarball: f.tarball, arch: 'arm64', local: { sourceFingerprint: 'a' } }
  const before = helpers.headerIdentity(config)
  assert.notDeepEqual(helpers.headerIdentity({ ...config, arch: 'x64' }), before)
  assert.notDeepEqual(helpers.headerIdentity({ ...config, local: { sourceFingerprint: 'b' } }), before)
})
