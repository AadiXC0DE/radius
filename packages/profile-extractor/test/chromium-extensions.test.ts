import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  chromiumExtensionImportCompatibility,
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
    assert.ok(extensions.every((extension) => extension.pinnedInSource === null))
    assert.equal(chromiumExtensionCount(profilePath), 2)
  } finally {
    rmSync(profilePath, { recursive: true, force: true })
  }
})

test('Chromium extension discovery honors Secure Preferences settings and disable_reasons', () => {
  const profilePath = mkdtempSync(join(tmpdir(), 'profile-extractor-extension-secure-'))
  try {
    const enabledId = 'fdpohaocaechififmbbbbbknoalclacl'
    const disabledByReasonsId = 'liecbddmkiiihnedobmlmillhodjkdmb'
    const disabledByStateId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    makeExtension(profilePath, enabledId, '1.0_0', { name: 'Enabled', version: '1.0' })
    makeExtension(profilePath, disabledByReasonsId, '1.0_0', { name: 'Disabled by reasons', version: '1.0' })
    makeExtension(profilePath, disabledByStateId, '1.0_0', { name: 'Disabled by state', version: '1.0' })
    writeJson(join(profilePath, 'Preferences'), {
      extensions: {
        pinned_extensions: [enabledId, disabledByReasonsId],
      },
    })
    writeJson(join(profilePath, 'Secure Preferences'), {
      extensions: {
        settings: {
          [enabledId]: { disable_reasons: [] },
          [disabledByReasonsId]: { disable_reasons: [1] },
          [disabledByStateId]: { state: 0 },
        },
      },
    })

    const extensions = discoverChromiumExtensions(profilePath)
    assert.deepEqual(extensions.map((extension) => extension.id), [enabledId])
    assert.equal(extensions[0]?.pinnedInSource, true)
  } finally {
    rmSync(profilePath, { recursive: true, force: true })
  }
})

test('Chromium extension discovery reports the source toolbar pinned state', () => {
  const profilePath = mkdtempSync(join(tmpdir(), 'profile-extractor-extension-pinned-'))
  try {
    const pinnedId = 'fdpohaocaechififmbbbbbknoalclacl'
    const unpinnedId = 'liecbddmkiiihnedobmlmillhodjkdmb'
    makeExtension(profilePath, pinnedId, '1.0_0', { name: 'Pinned', version: '1.0' })
    makeExtension(profilePath, unpinnedId, '1.0_0', { name: 'Unpinned', version: '1.0' })
    writeJson(join(profilePath, 'Preferences'), {
      extensions: {
        pinned_extensions: [pinnedId, 42],
      },
    })

    const extensions = discoverChromiumExtensions(profilePath)
    assert.equal(extensions.length, 2)
    assert.equal(extensions.find((extension) => extension.id === pinnedId)?.pinnedInSource, true)
    assert.equal(extensions.find((extension) => extension.id === unpinnedId)?.pinnedInSource, false)

    writeJson(join(profilePath, 'Preferences'), {
      extensions: {
        pinned_extensions: 'not-an-array',
      },
    })
    assert.ok(
      discoverChromiumExtensions(profilePath)
        .every((extension) => extension.pinnedInSource === null),
    )
  } finally {
    rmSync(profilePath, { recursive: true, force: true })
  }
})

test('extension imports preserve explicit file-access grants without broadening unknown or denied permissions', () => {
  const profilePath = mkdtempSync(join(tmpdir(), 'profile-extractor-extension-grants-'))
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  try {
    makeExtension(profilePath, id, '1.0_0', { name: 'Synthetic', version: '1.0' })
    for (const value of [undefined, false, 'true', 1, true]) {
      writeJson(join(profilePath, 'Preferences'), { extensions: { settings: { [id]: { newAllowFileAccess: value } } } })
      assert.equal(discoverChromiumExtensions(profilePath)[0]?.allowFileAccessInSource, value === true)
    }
    writeJson(join(profilePath, 'Secure Preferences'), { extensions: { settings: { [id]: { newAllowFileAccess: false } } } })
    assert.equal(discoverChromiumExtensions(profilePath)[0]?.allowFileAccessInSource, false, 'Secure Preferences overrides a plain-file grant')
  } finally {
    rmSync(profilePath, { recursive: true, force: true })
  }
})

test('Chromium extension discovery only returns loadable MV2 and MV3 browser extensions', () => {
  const profilePath = mkdtempSync(join(tmpdir(), 'profile-extractor-extension-compat-'))
  try {
    const mv1Id = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const mv2Id = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    const mv3Id = 'cccccccccccccccccccccccccccccccc'
    const appId = 'dddddddddddddddddddddddddddddddd'
    const themeId = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
    const sharedModuleId = 'ffffffffffffffffffffffffffffffff'
    const futureId = 'gggggggggggggggggggggggggggggggg'

    makeExtension(profilePath, mv1Id, '1.0_0', { manifest_version: 1 })
    makeExtension(profilePath, mv2Id, '2.0_0', {
      manifest_version: 2,
      background: { scripts: ['background.js'] },
      browser_action: { default_title: 'MV2' },
    })
    makeExtension(profilePath, mv3Id, '3.0_0', {
      manifest_version: 3,
      background: { service_worker: 'background.js' },
      action: { default_title: 'MV3' },
    })
    makeExtension(profilePath, appId, '1.0_0', {
      manifest_version: 2,
      app: { background: { scripts: ['background.js'] } },
    })
    makeExtension(profilePath, themeId, '1.0_0', {
      manifest_version: 2,
      theme: { colors: { frame: [255, 255, 255] } },
    })
    makeExtension(profilePath, sharedModuleId, '1.0_0', {
      manifest_version: 2,
      export: { resources: ['shared.js'] },
    })
    makeExtension(profilePath, futureId, '4.0_0', { manifest_version: 4 })

    const extensions = discoverChromiumExtensions(profilePath)

    const manifestVersionsById = new Map(
      extensions.map((extension) => [extension.id, extension.manifestVersion]),
    )
    assert.deepEqual([...manifestVersionsById.keys()].sort(), [mv2Id, mv3Id])
    assert.equal(manifestVersionsById.get(mv2Id), 2)
    assert.equal(manifestVersionsById.get(mv3Id), 3)
    assert.equal(chromiumExtensionCount(profilePath), 2)
  } finally {
    rmSync(profilePath, { recursive: true, force: true })
  }
})

test('Chromium extension import compatibility reports precise skip reasons', () => {
  assert.deepEqual(chromiumExtensionImportCompatibility({ manifest_version: 2 }), {
    supported: true,
  })
  assert.deepEqual(chromiumExtensionImportCompatibility({ manifest_version: 3 }), {
    supported: true,
  })
  assert.deepEqual(chromiumExtensionImportCompatibility({ manifest_version: 1 }), {
    supported: false,
    reason: 'Manifest version 1 is not supported.',
  })
  assert.deepEqual(chromiumExtensionImportCompatibility({ manifest_version: 4 }), {
    supported: false,
    reason: 'Manifest version 4 is not supported.',
  })
  assert.deepEqual(chromiumExtensionImportCompatibility({ manifest_version: '3' }), {
    supported: false,
    reason: 'Manifest version is missing or invalid.',
  })
  assert.deepEqual(chromiumExtensionImportCompatibility({ manifest_version: 2, app: {} }), {
    supported: false,
    reason: 'Chrome Apps are not supported by Radius extension import.',
  })
  assert.deepEqual(chromiumExtensionImportCompatibility({ manifest_version: 2, theme: {} }), {
    supported: false,
    reason: 'Chrome themes are not supported by Radius extension import.',
  })
  assert.deepEqual(chromiumExtensionImportCompatibility({ manifest_version: 2, export: {} }), {
    supported: false,
    reason: 'Chrome shared modules are not supported by Radius extension import.',
  })
})

test('Chromium extension discovery tolerates unreadable extension directories', () => {
  const profilePath = mkdtempSync(join(tmpdir(), 'profile-extractor-extension-unreadable-'))
  const extensionRoot = join(profilePath, 'Extensions')
  try {
    mkdirSync(extensionRoot)
    chmodSync(extensionRoot, 0o000)
    assert.deepEqual(discoverChromiumExtensions(profilePath), [])
    assert.equal(chromiumExtensionCount(profilePath), 0)
  } finally {
    chmodSync(extensionRoot, 0o700)
    rmSync(profilePath, { recursive: true, force: true })
  }
})
