import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  chromiumExtensionCount,
  discoverChromiumExtensions,
} from '../src/index.ts'

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2))
}

function makeExtension(profilePath: string, id: string, versionDirectory: string, manifest: Record<string, unknown>): string {
  const extensionPath = join(profilePath, 'Extensions', id, versionDirectory)
  mkdirSync(extensionPath, { recursive: true })
  writeJson(join(extensionPath, 'manifest.json'), {
    manifest_version: 3,
    name: 'Fixture extension',
    version: versionDirectory.replace(/_0$/, ''),
    ...manifest,
  })
  mkdirSync(join(extensionPath, '_metadata'), { recursive: true })
  return extensionPath
}

test('Chromium extension discovery returns enabled latest unpacked extension versions', () => {
  const profilePath = mkdtempSync(join(tmpdir(), 'profile-extractor-extension-import-'))
  try {
    const enabledId = 'fdpohaocaechififmbbbbbknoalclacl'
    const disabledId = 'liecbddmkiiihnedobmlmillhodjkdmb'
    const nonDisabledId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    makeExtension(profilePath, enabledId, '8.5_0', { name: 'GoFullPage', version: '8.5' })
    const latestPath = makeExtension(profilePath, enabledId, '8.6_0', { name: 'GoFullPage', version: '8.6' })
    makeExtension(profilePath, disabledId, '5.5.194_0', { name: 'Loom', version: '5.5.194' })
    makeExtension(profilePath, nonDisabledId, '1.0_0', { name: 'Non-disabled', version: '1.0' })
    writeJson(join(profilePath, 'Preferences'), {
      extensions: {
        settings: {
          [enabledId]: { state: 1 },
          [disabledId]: { state: 0 },
          [nonDisabledId]: { state: 2 },
        },
      },
    })

    const extensions = discoverChromiumExtensions(profilePath)
    assert.equal(extensions.length, 2)
    const enabled = extensions.find((extension) => extension.id === enabledId)
    assert.equal(enabled?.version, '8.6')
    assert.equal(enabled?.versionDirectory, '8.6_0')
    assert.equal(enabled?.path, latestPath)
    assert.ok(extensions.some((extension) => extension.id === nonDisabledId))
    assert.equal(chromiumExtensionCount(profilePath), 2)
  } finally {
    rmSync(profilePath, { recursive: true, force: true })
  }
})
