import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  resolveSolCoreExtensionPathFromAppPath,
} from '../../src/shared/sol-core-surfaces/paths'

const repoRoot = resolve(import.meta.dirname, '..', '..')
const loaderSource = readFileSync(
  resolve(repoRoot, 'src/main/features/sol-core-surfaces/loader.ts'),
  'utf8',
)
const profileCreateSource = readFileSync(
  resolve(repoRoot, 'src/main/features/profiles/import/create-or-import-profile.ts'),
  'utf8',
)
const mainSource = readFileSync(resolve(repoRoot, 'src/main/index.ts'), 'utf8')

test('packaged Sol core extension path resolves to app.asar.unpacked', () => {
  assert.equal(
    resolveSolCoreExtensionPathFromAppPath('/Applications/Sol.app/Contents/Resources/app.asar'),
    '/Applications/Sol.app/Contents/Resources/app.asar.unpacked/out/sol-core-extension',
  )
})

test('Sol core extension loader is profile-scoped and does not persist built-in installs', () => {
  assert.match(loaderSource, /profileAllowsExtensionAccess\(profile\)[\s\S]*'skipped'/)
  assert.match(loaderSource, /session\.fromPartition\(profile\.partition\)/)
  assert.match(loaderSource, /extension\.id === SOL_CORE_EXTENSION_ID/)
  assert.match(loaderSource, /resolveSolCoreExtensionSurfaceUrl/)
  assert.match(loaderSource, /registerSolCoreExtensionContentViewBridge\(browserSession, extensionPath\)/)
  assert.match(loaderSource, /registerPreloadScript/)
  assert.match(loaderSource, /allowedSchemes: \['chrome-extension'\]/)
  assert.match(loaderSource, /SOL_CORE_EXTENSION_BRIDGE_PRELOAD_FILE = 'sol-core-contentview-preload\.js'/)
  assert.match(loaderSource, /SOL_CORE_EXTENSION_ID_PLACEHOLDER = '__SOL_CORE_EXTENSION_ID__'/)
  assert.match(loaderSource, /replaceAll\(SOL_CORE_EXTENSION_ID_PLACEHOLDER, SOL_CORE_EXTENSION_ID\)/)
  assert.match(loaderSource, /session\.registerPreloadScript is unavailable/)
  assert.match(loaderSource, /built-in Sol core extension bridge preload is missing/)
  assert.match(loaderSource, /allowTemporarySession: true/)
  assert.doesNotMatch(loaderSource, /persistExtensionPathForProfile/)
  assert.doesNotMatch(loaderSource, /const SOL_CORE_EXTENSION_HOST = /)
})

test('newly created profiles also receive the Sol core extension substrate', () => {
  assert.match(profileCreateSource, /void loadSolCoreExtensionForProfile\(record\)/)
  assert.match(profileCreateSource, /void loadSolCoreExtensionForProfile\(profile\)/)
})

test('private browsing windows preload Sol core before creating the first tab', () => {
  const privateWindowSource = mainSource.slice(
    mainSource.indexOf('async function openPrivateBrowsingWindow'),
    mainSource.indexOf('function openPwaAppWindow'),
  )

  assert.match(mainSource, /import \{ SOL_CORE_EXTENSION_ID \} from '@shared\/sol-core-surfaces'/)
  assert.match(mainSource, /function privateAllowedExtensionIdsForIncognitoWindow[\s\S]*SOL_CORE_EXTENSION_ID/)
  assert.match(mainSource, /function incognitoOptInExtensionIdsForPrivateLoad[\s\S]*extensionId !== SOL_CORE_EXTENSION_ID/)
  assert.match(privateWindowSource, /const incognitoOptInExtensionIds = readIncognitoOptInExtensionIds\(sourceProfile\)/)
  assert.match(
    privateWindowSource,
    /const privateAllowedExtensionIds = privateAllowedExtensionIdsForIncognitoWindow\(incognitoOptInExtensionIds\)/,
  )
  assert.match(privateWindowSource, /const profile = createPrivateBrowsingProfile\(\{ privateAllowedExtensionIds \}\)/)
  assert.match(privateWindowSource, /await loadSolCoreExtensionForProfile\(profile\)/)
  assert.match(
    privateWindowSource,
    /await loadIncognitoOptInExtensionsForPrivateProfile\(\s*sourceProfile,\s*profile,\s*incognitoOptInExtensionIdsForPrivateLoad\(incognitoOptInExtensionIds\),/,
  )
  assert.ok(
    privateWindowSource.indexOf('await loadSolCoreExtensionForProfile(profile)') <
      privateWindowSource.indexOf('const window = createBrowserWindow({'),
    'Sol core must load into the private partition before the private window creates its first tab',
  )
})
