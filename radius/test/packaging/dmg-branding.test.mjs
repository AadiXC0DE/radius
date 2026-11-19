import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { verifyDmgBackground } from '../../scripts/build-dmg-background.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const inputs = ['dmg-background.svg', 'dmg-background-scene.png', 'dmg-background.png', 'dmg-background.json', 'icons/radius-prod.png']

test('checked-in DMG artwork follows the current production icon and editable source', () => {
  assert.equal(verifyDmgBackground(root).schemaVersion, 1)
  const png = readFileSync(path.join(root, 'resources/build/dmg-background.png'))
  assert.equal(png.readUInt32BE(16), 640)
  assert.equal(png.readUInt32BE(20), 450)
  const config = readFileSync(path.join(root, 'electron-builder.yml'), 'utf8')
  assert.match(config, /background: resources\/build\/dmg-background\.png/)
  assert.match(config, /window:\s+width: 640\s+height: 450/)
})

for (const changed of ['scripts/build-dmg-background.mjs', ...['dmg-background.svg', 'dmg-background-scene.png', 'icons/radius-prod.png', 'dmg-background.png'].map(file => `resources/build/${file}`)]) {
  test(`DMG check rejects stale ${changed}`, () => {
    const fixture = mkdtempSync(path.join(tmpdir(), 'radius-dmg-branding-'))
    try {
      mkdirSync(path.join(fixture, 'resources/build/icons'), { recursive: true })
      mkdirSync(path.join(fixture, 'scripts'), { recursive: true })
      copyFileSync(path.join(root, 'scripts/build-dmg-background.mjs'), path.join(fixture, 'scripts/build-dmg-background.mjs'))
      for (const file of inputs) copyFileSync(path.join(root, 'resources/build', file), path.join(fixture, 'resources/build', file))
      writeFileSync(path.join(fixture, changed), 'different artwork')
      assert.throws(() => verifyDmgBackground(fixture), /Stale DMG artwork/)
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })
}
