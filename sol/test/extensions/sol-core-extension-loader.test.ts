import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  resolveSolCoreExtensionPathFromAppPath,
} from '../../src/shared/sol-core-surfaces/paths'
import {
  resolveSolWebUiResourceBundlesPathFromAppPath,
} from '../../src/shared/sol-webui-resource-bundles/paths'
import {
  parseSolWebUiResourceBundleManifest,
} from '../../src/shared/sol-webui-resource-bundles'

const repoRoot = resolve(import.meta.dirname, '..', '..')
const loaderSource = readFileSync(
  resolve(repoRoot, 'src/main/features/sol-core-surfaces/loader.ts'),
  'utf8',
)
const webUiResourceLoaderSource = readFileSync(
  resolve(repoRoot, 'src/main/features/sol-webui-resource-bundles/loader.ts'),
  'utf8',
)
const profileCreateSource = readFileSync(
  resolve(repoRoot, 'src/main/features/profiles/import/create-or-import-profile.ts'),
  'utf8',
)
const profileIpcSource = readFileSync(
  resolve(repoRoot, 'src/main/features/profiles/ipc/register-profile-ipc.ts'),
  'utf8',
)
const browserImportOrchestratorSource = readFileSync(
  resolve(repoRoot, 'src/main/features/profiles/import/browser-import-orchestrator.ts'),
  'utf8',
)
const mainSource = readFileSync(resolve(repoRoot, 'src/main/index.ts'), 'utf8')

test('packaged Radius core extension path resolves to app.asar.unpacked', () => {
  assert.equal(
    resolveSolCoreExtensionPathFromAppPath('/Applications/Radius.app/Contents/Resources/app.asar'),
    '/Applications/Radius.app/Contents/Resources/app.asar.unpacked/out/sol-core-extension',
  )
  assert.equal(
    resolveSolWebUiResourceBundlesPathFromAppPath('/Applications/Radius.app/Contents/Resources/app.asar'),
    '/Applications/Radius.app/Contents/Resources/app.asar.unpacked/out/sol-webui-resources',
  )
})

test('Radius WebUI resource loader registers fork-owned pages per profile', () => {
  assert.match(webUiResourceLoaderSource, /session\.fromPartition\(profile\.partition\)/)
  assert.match(webUiResourceLoaderSource, /session\.contentViewPages/)
  assert.match(webUiResourceLoaderSource, /registerResourceBundleManifest/)
  assert.match(webUiResourceLoaderSource, /Radius WebUI resource bundles require the Radius Electron fork/)
  assert.match(webUiResourceLoaderSource, /built-in Radius WebUI resource bundle manifest is missing/)
  assert.match(webUiResourceLoaderSource, /parseSolWebUiResourceBundleManifest/)
})

test('Radius WebUI manifest parser preserves route and bridge declarations', () => {
  const manifest = parseSolWebUiResourceBundleManifest({
    schemaVersion: 1,
    scheme: 'sol',
    privileges: { standard: true, secure: true, bypassCSP: 'nope' },
    permissions: ['sol.chat'],
    bundles: [{
      name: 'chat',
      sourcePage: 'chat',
      title: 'Chat',
      patterns: ['chat', '/newtab'],
      directory: 'pages/chat',
      placements: ['tab', 'split'],
      restore: 'restorable',
      requiredPermissions: ['sol.chat'],
      bridge: {
        allowedEmbedderChannels: ['theme:changed'],
        allowedPageChannels: ['sol-api:request'],
      },
    }],
  })

  assert.ok(manifest)
  assert.deepEqual(manifest.privileges, { standard: true, secure: true })
  assert.deepEqual(manifest.bundles[0]?.patterns, ['/chat', '/newtab'])
  assert.deepEqual(manifest.bundles[0]?.bridge, {
    allowedEmbedderChannels: ['theme:changed'],
    allowedPageChannels: ['sol-api:request'],
  })
})

test('Radius core extension loader is profile-scoped and does not persist built-in installs', () => {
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
  assert.match(loaderSource, /built-in Radius core extension bridge preload is missing/)
  assert.match(loaderSource, /allowTemporarySession: true/)
  assert.doesNotMatch(loaderSource, /persistExtensionPathForProfile/)
  assert.doesNotMatch(loaderSource, /const SOL_CORE_EXTENSION_HOST = /)
})

test('newly created and imported profiles receive the native Radius page substrate before use', () => {
  const prepareSource = profileCreateSource.slice(
    profileCreateSource.indexOf('export async function prepareProfileBuiltIns'),
    profileCreateSource.indexOf('function normalizeProfileName'),
  )
  assert.match(prepareSource, /await registerSolWebUiResourceBundlesForProfile\(profile\)/)
  assert.match(prepareSource, /await loadSolCoreExtensionForProfile\(profile\)/)
  assert.ok(
    prepareSource.indexOf('await registerSolWebUiResourceBundlesForProfile(profile)') <
      prepareSource.indexOf('await loadSolCoreExtensionForProfile(profile)'),
    'Radius WebUI resources must register before the Radius core extension in regular profiles',
  )
  assert.match(profileCreateSource, /function startPreparingProfileBuiltIns\(profile: BrowserShellProfileRecord\)/)
  assert.match(profileCreateSource, /prepareProfileBuiltIns\(profile\)\.catch/)
  assert.match(profileCreateSource, /startPreparingProfileBuiltIns\(record\)/)
  assert.match(profileCreateSource, /startPreparingProfileBuiltIns\(profile\)/)
  assert.match(profileIpcSource, /PROFILE_CREATE_CHANNEL[\s\S]*await prepareProfileBuiltIns\(profile\)/)
  assert.match(profileIpcSource, /PROFILE_IMPORT_BROWSER_CHANNEL[\s\S]*await prepareProfileBuiltIns\(profile\)/)
  assert.match(profileIpcSource, /PROFILE_IMPORT_CHANNEL[\s\S]*await prepareProfileBuiltIns\(profile\)/)
  assert.match(browserImportOrchestratorSource, /await waitForImportedStartupTabs\(profile\.id\)[\s\S]*await prepareProfileBuiltIns\(profile\)/)
})

test('private browsing windows preload Radius core before creating the first tab', () => {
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
  assert.match(privateWindowSource, /await registerSolWebUiResourceBundlesForProfile\(profile\)/)
  assert.match(privateWindowSource, /await loadSolCoreExtensionForProfile\(profile\)/)
  assert.match(
    privateWindowSource,
    /await loadIncognitoOptInExtensionsForPrivateProfile\(\s*sourceProfile,\s*profile,\s*incognitoOptInExtensionIdsForPrivateLoad\(incognitoOptInExtensionIds\),/,
  )
  assert.ok(
    privateWindowSource.indexOf('await registerSolWebUiResourceBundlesForProfile(profile)') <
      privateWindowSource.indexOf('await loadSolCoreExtensionForProfile(profile)'),
    'Radius WebUI resources must register before the Radius core extension in private partitions',
  )
  assert.ok(
    privateWindowSource.indexOf('await loadSolCoreExtensionForProfile(profile)') <
      privateWindowSource.indexOf('const window = createBrowserWindow({'),
    'Radius core must load into the private partition before the private window creates its first tab',
  )
})
