/* global __dirname, clearTimeout, console, process, require, setTimeout */
/* eslint-disable @typescript-eslint/no-require-imports */
// Run with the selected Electron executable, not the host Node installation.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { app } = require('electron')
const { validateAddonProvenance } = require('../lib/native-addon-provenance.cjs')

const root = path.resolve(__dirname, '../..')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'radius-abi-smoke-'))
app.setPath('userData', profile)
const deadline = setTimeout(() => app.exit(2), 45000)
const report = { execPath: process.execPath, versions: process.versions, addons: [], checks: [] }
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
let terminal

app.whenReady().then(async () => {
  assert.equal(process.versions.modules, process.env.RADIUS_EXPECTED_MODULE_ABI || '149')
  assert.ok(process.env.RADIUS_EXPECTED_ELECTRON_VERSION, 'provide the exact receipt version for this runtime')
  assert.equal(process.versions.electron, process.env.RADIUS_EXPECTED_ELECTRON_VERSION)
  const published = process.env.RADIUS_EXPECTED_PUBLISHED_ELECTRON
    ? JSON.parse(process.env.RADIUS_EXPECTED_PUBLISHED_ELECTRON) : null
  report.publishedArtifact = published
  for (const entry of fs.readdirSync(path.join(root, 'native'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = path.join(root, 'native', entry.name)
    if (!fs.existsSync(path.join(dir, 'binding.gyp'))) continue
    const stamp = JSON.parse(fs.readFileSync(path.join(dir, 'build/.radius-stamp.json'), 'utf8'))
    validateAddonProvenance(stamp, { version: process.versions.electron, arch: process.arch,
      sourceFingerprint: process.env.RADIUS_EXPECTED_ELECTRON_SOURCE_FINGERPRINT, published })
    const file = path.join(dir, 'build/Release', `${stamp.targetName}.node`)
    const exports = Object.getOwnPropertyNames(require(file))
    assert.ok(exports.length > 0, `${entry.name}: native exports`)
    report.addons.push({ name: entry.name, file, sha256: hash(file), exports })
  }
  assert.ok(report.addons.length > 0, 'native inventory must not be empty')
  const ptyRoot = path.dirname(require.resolve('node-pty/package.json'))
  const ptyStamp = JSON.parse(fs.readFileSync(path.join(ptyRoot, 'build/.radius-stamp.json'), 'utf8'))
  validateAddonProvenance(ptyStamp, { version: process.versions.electron, arch: process.arch,
    sourceFingerprint: process.env.RADIUS_EXPECTED_ELECTRON_SOURCE_FINGERPRINT, published })
  report.ptySha256 = hash(path.join(ptyRoot, 'build/Release', `${ptyStamp.targetName}.node`))
  const pty = require('node-pty')
  const output = await new Promise((resolve, reject) => {
    let text = ''
    terminal = pty.spawn('/bin/sh', ['-c', 'printf radius-abi-pty-ok'], { cols: 80, rows: 24, cwd: profile, env: process.env })
    terminal.onData(chunk => { text += chunk })
    terminal.onExit(({ exitCode }) => {
      terminal = null
      if (exitCode === 0) resolve(text)
      else reject(new Error(`PTY exited ${exitCode}: ${text}`))
    })
  })
  assert.match(output, /radius-abi-pty-ok/)
  report.checks.push('node-pty spawn/output/exit')
  const sharp = require('sharp')
  const png = await sharp({ create: { width: 2, height: 3, channels: 4, background: '#cc3344' } }).png().toBuffer()
  const metadata = await sharp(png).metadata()
  assert.equal(metadata.width, 2)
  assert.equal(metadata.height, 3)
  report.checks.push('sharp encode/decode')
  const { DatabaseSync } = require('node:sqlite')
  const dbFile = path.join(profile, 'persistence.sqlite')
  let db = new DatabaseSync(dbFile)
  db.exec('CREATE TABLE sample(value TEXT);')
  db.prepare('INSERT INTO sample VALUES (?)').run('persisted')
  db.exec('BEGIN; DELETE FROM sample; ROLLBACK;')
  db.close()
  db = new DatabaseSync(dbFile)
  assert.equal(db.prepare('SELECT value FROM sample').get().value, 'persisted')
  db.close()
  report.checks.push('node:sqlite transaction/reopen')
  report.pass = true
  console.log('RADIUS_NATIVE_ABI_RESULT', JSON.stringify(report))
  if (process.env.RADIUS_NATIVE_REPORT) fs.writeFileSync(process.env.RADIUS_NATIVE_REPORT, JSON.stringify(report, null, 2))
  clearTimeout(deadline)
  fs.rmSync(profile, { recursive: true, force: true })
  app.quit()
}).catch(error => {
  terminal?.kill()
  console.error('RADIUS_NATIVE_ABI_FAILURE', error)
  app.exit(1)
})
