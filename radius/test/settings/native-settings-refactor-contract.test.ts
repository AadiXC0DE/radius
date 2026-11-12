import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import test from 'node:test'

const root = process.cwd()
const nativeRoot = join(root, 'native/macos-settings/src')
const bridgeEntryPath = join(nativeRoot, 'macos_settings_bridge.mm')

function read(relativePath: string): string {
  return readFileSync(join(root, relativePath), 'utf8')
}

function walkIncFiles(directory: string): string[] {
  const out: string[] = []

  for (const entry of readdirSync(directory).sort()) {
    const fullPath = join(directory, entry)
    if (statSync(fullPath).isDirectory()) {
      out.push(...walkIncFiles(fullPath))
    } else if (entry.endsWith('.inc.mm')) {
      out.push(relative(nativeRoot, fullPath))
    }
  }

  return out.sort()
}

function importedSlices(source: string, directory = nativeRoot, ancestors = new Set<string>()): string[] {
  return [...source.matchAll(/#import "([^"]+\.inc\.mm)"/g)].flatMap((match) => {
    const path = join(directory, match[1])
    assert.ok(!ancestors.has(path), `Cyclic settings import: ${path}`)
    return [relative(nativeRoot, path), ...importedSlices(readFileSync(path, 'utf8'), dirname(path), new Set([...ancestors, path]))]
  })
}

test('macos settings bridge is a thin entrypoint over imported implementation slices', () => {
  const entrySource = readFileSync(bridgeEntryPath, 'utf8')
  const slicesOnDisk = walkIncFiles(nativeRoot)
  const slicesImported = importedSlices(entrySource)

  assert.ok(entrySource.split(/\r?\n/).length <= 80)
  assert.doesNotMatch(entrySource, /@implementation\s+PreferencesWindowController/)
  assert.doesNotMatch(entrySource, /static napi_value\s+\w+/)
  assert.deepEqual([...new Set(slicesImported)], slicesImported, 'each implementation slice should be imported once')
  assert.deepEqual([...slicesImported].sort(), slicesOnDisk, 'every .inc.mm slice should be imported by the bridge entrypoint')

  const assetsIndex = slicesImported.indexOf('common/assets.inc.mm')
  const metalHeroIndex = slicesImported.indexOf('ui/metal_hero.inc.mm')
  assert.notEqual(assetsIndex, -1)
  assert.notEqual(metalHeroIndex, -1)
  assert.ok(assetsIndex < metalHeroIndex, 'MetalHeroView depends on the common settings asset resolver')

  const binding = read('native/macos-settings/binding.gyp')
  assert.match(binding, /"sources": \[ "src\/macos_settings_bridge\.mm" \]/)
  assert.doesNotMatch(binding, /\.inc\.mm/)
})

test('native settings N-API export surface stays aligned with the TypeScript bridge', () => {
  const moduleInit = read('native/macos-settings/src/bridge/napi/module_init.inc.mm')
  const tsBridge = read('src/main/features/settings/native-settings-bridge.ts')
  const exportedNames = [
    ...moduleInit.matchAll(/\{"([^"]+)", nullptr, \w+, nullptr, nullptr, nullptr, napi_default, nullptr\}/g),
  ].map((match) => match[1])

  const expectedExports = [
    'showSettingsWindow',
    'updateSettingsWindow',
    'updateSettingsAppearance',
    'focusSettingsWindow',
    'closeSettingsWindow',
    'showProfileMenu',
    'showExtensionActionsMenu',
    'showSiteMenu',
    'showCertificatePanel',
    'showDeviceCodeDialog',
    'showBrowserImportDialog',
    'showBrowserImportProgress',
    'showBrowserImportOverwriteConfirmation',
    'closeBrowserImportDialog',
    'showNuxWindow',
    'updateNuxWindow',
    'focusNuxWindow',
    'closeNuxWindow',
  ]

  assert.deepEqual(exportedNames, expectedExports)
  for (const name of expectedExports) {
    assert.match(tsBridge, new RegExp(`${name}:`))
  }
})

test('native settings bridge surfaces stay in their owner slices', () => {
  const ownerSlices = new Map<string, RegExp[]>([
    [
      'native/macos-settings/src/bridge/napi/settings_window.inc.mm',
      [/static napi_value ShowSettingsWindow/, /static napi_value UpdateSettingsWindow/, /static napi_value UpdateSettingsAppearance/, /static napi_value FocusSettingsWindow/, /static napi_value CloseSettingsWindow/],
    ],
    ['native/macos-settings/src/menus/profile_menu_napi.inc.mm', [/static napi_value ShowProfileMenu/]],
    ['native/macos-settings/src/menus/site_menu_napi.inc.mm', [/static napi_value ShowSiteMenu/]],
    ['native/macos-settings/src/bridge/napi/certificate_panel.inc.mm', [/static napi_value ShowCertificatePanel/]],
    [
      'native/macos-settings/src/bridge/napi/browser_import.inc.mm',
      [/static napi_value ShowDeviceCodeDialog/, /static napi_value ShowBrowserImportDialog/, /static napi_value ShowBrowserImportProgress/, /static napi_value ShowBrowserImportOverwriteConfirmation/, /static napi_value CloseBrowserImportDialog/],
    ],
  ])

  for (const [path, patterns] of ownerSlices) {
    const source = read(path)
    for (const pattern of patterns) {
      assert.match(source, pattern)
    }
  }
})

test('Metal hero shader is an app asset, not inline Objective-C++ source', () => {
  const metalHeroSource = read('native/macos-settings/src/ui/metal_hero.inc.mm')
  const shaderSource = read('assets/settings/hero/metal_hero_shader.metal')
  const builderConfig = read('electron-builder.yml')

  assert.match(metalHeroSource, /SettingsAssetPath\(@"settings\/hero\/metal_hero_shader\.metal"\)/)
  assert.match(metalHeroSource, /newLibraryWithSource:shaderSource/)
  assert.doesNotMatch(metalHeroSource, /kMetalShaderSource/)
  assert.doesNotMatch(metalHeroSource, /@R"\(/)
  assert.match(shaderSource, /vertex VertexOut vertexShader/)
  assert.match(shaderSource, /fragment float4 fragmentShader/)
  assert.match(builderConfig, /extraResources:[\s\S]*from: assets[\s\S]*to: assets/)
  assert.equal(existsSync(join(root, 'assets/settings/hero/metal_hero_shader.metal')), true)
})
