import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { verifyPackagedIconAssets } from '../../scripts/verify-packaged-icon-assets.mjs'

const expected = readFileSync(new URL('../../resources/build/icons/radius-prod.png', import.meta.url))
const files = ['icons/radius-prod.png', 'assets/app-icons/cobalt.png', 'assets/app-icons/default.png']

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-packaged-icons-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const file of files) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), expected)
  }
  return root
}

test('packaged bundle, updater, and runtime default icon agree', t => {
  assert.doesNotThrow(() => verifyPackagedIconAssets(fixture(t), expected))
})

for (const file of files) {
  test(`rejects a stale packaged ${file} even when source icons agree`, t => {
    const root = fixture(t)
    writeFileSync(path.join(root, file), 'old icon')
    assert.throws(() => verifyPackagedIconAssets(root, expected), /does not match the production app icon/)
  })
  test(`rejects a missing packaged ${file}`, t => {
    const root = fixture(t)
    rmSync(path.join(root, file))
    assert.throws(() => verifyPackagedIconAssets(root, expected), { code: 'ENOENT' })
  })
}

test('the release verifier calls the packaged asset guard, not only the source check', () => {
  const verifier = readFileSync(new URL('../../scripts/verify-packaged-icons.mjs', import.meta.url), 'utf8')
  assert.match(verifier, /verifyPackagedIconAssets\(resourcesPath, readFileSync\(prodIconPngPath\)\)/)
})

test('installer and app still use the production icon without changing the background', () => {
  const config = readFileSync(new URL('../../electron-builder.yml', import.meta.url), 'utf8')
  assert.match(config, /mac:\n(?:[^\n]*\n)*? {2}icon: resources\/build\/icons\/radius-prod\.icns/)
  assert.match(config, /dmg:\n {2}icon: resources\/build\/icons\/radius-prod\.icns\n {2}background: resources\/build\/dmg-background\.png/)
})
