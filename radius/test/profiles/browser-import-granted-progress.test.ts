import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

import type { runBrowserImportWizard } from '../../src/main/features/profiles/import/browser-import-dialog.ts'
import type { MacNativeSettingsBridge } from '../../src/main/features/settings/native-settings-bridge.ts'
import type { BrowserImportRunInput, DiscoveredBrowserImportProfile, DiscoverBrowserImportsResult } from '../../src/shared/profiles/contracts.ts'

const source = readFileSync(new URL('../../src/main/features/profiles/import/browser-import-dialog.ts', import.meta.url), 'utf8')
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText
type DialogResult = ReturnType<MacNativeSettingsBridge['showBrowserImportDialog']>
const denied: DiscoverBrowserImportsResult = { profiles: [], warnings: ['macos_chrome_data_access_required:fixture'] }
const chrome: DiscoveredBrowserImportProfile = {
  id: 'chrome-fixture', browser: 'chrome', browserName: 'Google Chrome', profileName: 'Fixture',
  profilePath: '/fixture/Chrome/Default', supportedSurfaces: ['bookmarks', 'passwords'], availability: [], warnings: [],
}
const granted: DialogResult = {
  confirmed: true, chromeAccessGranted: true, importPasswords: true,
  selectedBrowsers: ['chrome'], selectedProfileIds: [],
}
const cancelled: DialogResult = { confirmed: false, importPasswords: false }

function harness(results: DialogResult[], scans: Array<() => Promise<DiscoverBrowserImportsResult>>) {
  const events: string[] = []
  const telemetry: Array<{ stage: string; outcome: string; attributes: Record<string, unknown> }> = []
  const dialogs: Parameters<MacNativeSettingsBridge['showBrowserImportDialog']>[0][] = []
  const progress: Parameters<MacNativeSettingsBridge['showBrowserImportProgress']>[0][] = []
  const imports: BrowserImportRunInput[] = []
  const bridge = {
    isAvailable: () => true,
    restoreChromeImportAccess: () => false,
    showBrowserImportDialog: (data: typeof dialogs[number]) => {
      dialogs.push(data)
      events.push('consent')
      const result = results.shift()
      assert.ok(result, 'Unexpected additional consent screen')
      return result
    },
    showBrowserImportProgress: (data: typeof progress[number]) => {
      events.push('progress')
      progress.push(data)
      return true
    },
    closeBrowserImportDialog: () => { events.push('close'); return true },
  }
  const dependencies: Record<string, unknown> = {
    '@main/lib/observability/browser-import-sentry-adapter': { captureBrowserImportFlowEvent: (stage: string, outcome: string, attributes: Record<string, unknown>) => { telemetry.push({ stage, outcome, attributes }) } },
    'node:fs': { readFileSync: () => { throw new Error('No fixture Local State') } },
    'node:path': path,
    electron: { app: { isPackaged: false, getAppPath: () => '/fixture/app' },
      dialog: { showMessageBox: async () => { events.push('message') } } },
    '@main/features/settings/native-settings-bridge': { createMacNativeSettingsBridge: () => bridge },
    './browser-import-discovery': { refreshDiaPinnedTabsForSelectedProfiles: async (profiles: unknown[]) => ({ profiles, warnings: [] }) },
    './browser-import-discovery-background.ts': {
      discoverBrowserImportsInBackground: async () => denied,
      discoverBrowserImportsWithGrantedAccess: () => {
        events.push('scan')
        const scan = scans.shift()
        assert.ok(scan, 'Unexpected extra scan')
        return scan()
      },
    },
    './browser-import-orchestrator': { runBrowserImport: async (input: BrowserImportRunInput) => {
      events.push('import')
      imports.push(input)
      return { profiles: [], warnings: [] }
    } },
    './browser-secret-import': { prepareBrowserSecretImportAccess: async () => {
      events.push('secrets')
      return { availableSources: ['chrome'], warnings: [] }
    } },
    './lib/source-favicon-maps.ts': {},
    '@main/features/profiles/registry/profile-registry': { getProfileRegistry: () => ({ listProfiles: () => [] }) },
    '@main/features/profiles/window-manager/profile-window-manager': {},
  }
  const exports = {} as { runBrowserImportWizard: typeof runBrowserImportWizard }
  runInNewContext(code, {
    exports, process: {}, console,
    require: (name: string) => {
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`)
      return dependencies[name]
    },
    setTimeout: (callback: () => void) => setImmediate(() => { events.push('paint'); callback() }),
  })
  return { events, telemetry, dialogs, progress, imports, run: () => exports.runBrowserImportWizard({ discovered: denied, presentationMode: 'nux' }) }
}

test('post-grant discovery waits under painted import progress and preserves consent', async () => {
  let finishScan!: (result: DiscoverBrowserImportsResult) => void
  const pendingScan = new Promise<DiscoverBrowserImportsResult>((resolve) => { finishScan = resolve })
  const h = harness([granted], [() => pendingScan])
  const run = h.run()
  await new Promise(setImmediate)
  assert.deepEqual(h.events, ['consent', 'progress', 'paint', 'scan'])
  assert.equal(h.imports.length, 0)
  assert.equal(h.dialogs.length, 1)
  finishScan({ profiles: [chrome, { ...chrome, id: 'chrome-second', profileName: 'Second', profilePath: '/fixture/Chrome/Profile 1' }], warnings: [] })
  await run
  assert.equal(h.dialogs.length, 1, 'Do not repeat consent after the scan')
  assert.equal(h.imports[0].profiles.length, 2, 'Freshly discovered profiles must not be lost to the pre-grant empty selection')
  assert.equal(h.imports[0].profiles[0].importOptions?.passwords, true)
  assert.equal(h.progress[1].importItems?.some(item => item.id === 'passwords'), true)
  assert.equal(h.events.at(-1), 'close')
})

test('a still-unreadable directory returns from progress to access recovery and can retry', async () => {
  const h = harness([granted, { ...granted, importPasswords: false }], [
    async () => denied,
    async () => ({ profiles: [chrome], warnings: [] }),
  ])
  await h.run()
  assert.equal(h.dialogs[1].chromeAccessRequired, true)
  assert.equal(h.dialogs[1].resumeChromeImport, true)
  assert.equal(h.imports.length, 1)
  assert.equal(h.imports[0].profiles[0].importOptions?.passwords, false)
  assert.equal(h.events.includes('secrets'), false)
  assert.equal(h.telemetry.filter(event => event.outcome === 'still-unreadable').length, 1)
})

test('cancelled password consent never starts discovery or an import', async () => {
  const h = harness([cancelled], [])
  await h.run()
  assert.deepEqual(h.events, ['consent'])
  assert.equal(h.telemetry.at(-1)?.outcome, 'cancelled')
  assert.equal(h.imports.length, 0)
})

test('an empty Chrome directory returns to source selection with an explanation', async () => {
  const h = harness([granted, cancelled], [async () => ({ profiles: [], warnings: [] })])
  await h.run()
  assert.equal(h.dialogs[1].chromeAccessRequired, false)
  assert.ok(h.dialogs[1].warnings?.some(warning => warning.includes('no profiles were found')))
  assert.equal(h.imports.length, 0)
})

test('a failed scan closes the loading UI without importing', async () => {
  const h = harness([granted], [async () => { throw new Error('worker failed') }])
  await assert.rejects(h.run(), /worker failed/)
  assert.equal(h.telemetry.at(-1)?.outcome, 'failed')
  assert.deepEqual(h.events, ['consent', 'progress', 'paint', 'scan', 'close'])
  assert.equal(h.imports.length, 0)
})
