import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

function loadModule(path, mocks = {}, platform = 'darwin') {
  const source = readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8')
  const executable = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  vm.runInNewContext(executable, {
    exports, console, setTimeout, clearTimeout, setInterval: () => ({ unref() {} }), clearInterval() {}, process: { platform, arch: 'arm64', env: {} },
    require(name) {
      assert.ok(name in mocks, `Unexpected dependency: ${name}`)
      return mocks[name]
    },
  })
  return exports
}

const presentationModule = loadModule('shared/updates/native-update-presentation.ts')
const { getNativeUpdatePresentation } = presentationModule
const initialState = {
  status: 'idle', currentVersion: '0.1.90-nightly.4', buildMetadata: { releaseChannel: 'nightly' },
  updateChecksEnabled: true, channel: 'nightly', requestedChannel: 'nightly',
  canDownload: false, canInstall: false,
}
const state = (patch = {}) => ({ ...initialState, ...patch })

test('sidebar Update and Restart controls show only actionable updates, progress, or explicit dev previews', () => {
  const { getNativeSidebarUpdatePresentation: sidebar } = presentationModule
  for (const status of ['idle', 'checking', 'no-update', 'error']) {
    assert.equal(sidebar(state({ status })).visible, false, status)
  }
  const available = sidebar(state({ status: 'update-available', canDownload: true, version: 'nightly.5' }))
  assert.equal(available.visible, true)
  assert.equal(available.enabled, true)
  assert.equal(available.action, 'download-update')
  assert.equal(available.label, 'Update')
  assert.match(available.tooltip, /nightly.5/)
  assert.equal(sidebar(state({ status: 'error', canDownload: true })).label, 'Retry')
  const ready = sidebar(state({ status: 'ready-to-install', canInstall: true }))
  assert.equal(ready.label, 'Restart')
  assert.equal(ready.action, 'install-update')
  for (const status of ['downloading', 'installing']) {
    const busy = sidebar(state({ status, progress: 43 }))
    assert.equal(busy.visible, true)
    assert.equal(busy.enabled, false)
  }
  assert.equal(sidebar(state({ status: 'update-available', canDownload: true, channel: 'stable' })).visible, false)
  const preview = sidebar(state({ dev: { forceUpdateButtonVisible: true } }))
  assert.equal(preview.visible, true)
  assert.equal(preview.enabled, false, 'dev previews never install anything')
})

test('native updater presents every lifecycle state using updater capabilities', () => {
  const cases = [
    [{}, 'check-for-updates', 'Check for Updates…', true, 'none'],
    [{ status: 'checking' }, 'check-for-updates', 'Checking for Updates…', false, 'loading'],
    [{ status: 'no-update' }, 'check-for-updates', 'Check for Updates…', true, 'success'],
    [{ status: 'update-available', canDownload: true }, 'download-update', 'Update and Restart', true, 'none'],
    [{ status: 'forced-update-required', canDownload: true }, 'download-update', 'Update and Restart', true, 'none'],
    [{ status: 'downloading', progress: 42.6, canDownload: true }, 'check-for-updates', 'Downloading Update 43%…', false, 'loading'],
    [{ status: 'downloaded', canInstall: true }, 'install-update', 'Restart to Update', true, 'none'],
    [{ status: 'ready-to-install', canInstall: true }, 'install-update', 'Restart to Update', true, 'none'],
    [{ status: 'installing', canInstall: true }, 'check-for-updates', 'Installing Update…', false, 'loading'],
    [{ status: 'error', error: 'Offline' }, 'check-for-updates', 'Check for Updates…', true, 'none'],
    [{ status: 'error', canDownload: true }, 'download-update', 'Retry Update and Restart', true, 'none'],
  ]
  for (const [patch, action, label, enabled, accessory] of cases) {
    const result = getNativeUpdatePresentation(state(patch))
    assert.equal(result.action, action, patch.status)
    assert.equal(result.buttonLabel, label, patch.status)
    assert.equal(result.enabled, enabled, patch.status)
    assert.equal(result.statusAccessory, accessory, patch.status)
  }
})

test('native updater preserves errors, versions, and bounded progress', () => {
  assert.equal(getNativeUpdatePresentation(state({ status: 'error', error: 'Network unavailable' })).detail, 'Network unavailable')
  assert.match(getNativeUpdatePresentation(state({ status: 'no-update' })).detail, /0.1.90-nightly.4/)
  assert.match(getNativeUpdatePresentation(state({ status: 'update-available', canDownload: true, version: '0.1.90-nightly.5' })).detail, /nightly.5/)
  assert.match(getNativeUpdatePresentation(state({ status: 'downloading', progress: 120 })).buttonLabel, /100%/)
  assert.doesNotMatch(getNativeUpdatePresentation(state({ status: 'downloading', progress: NaN })).buttonLabel, /NaN/)
})

test('a cancelled restart remains actionable without hiding why it was cancelled', () => {
  const message = 'Restart cancelled. The downloaded update is ready to retry.'
  const cancelled = state({ status: 'ready-to-install', canInstall: true, version: 'nightly.5', message })
  const presentation = getNativeUpdatePresentation(cancelled)
  assert.equal(presentation.detail, message)
  assert.equal(presentation.action, 'install-update')
  assert.equal(presentation.enabled, true)
  assert.equal(presentationModule.getNativeSidebarUpdatePresentation(cancelled).tooltip, message)
  assert.equal(presentationModule.generalSettingsUpdateRow(cancelled).description, message)
  const refreshed = presentationModule.withNativeSettingsUpdateState(settingsSnapshot(), cancelled)
  assert.equal(refreshed.panes.general.rows[0].description, message)

  const failed = state({ status: 'error', canInstall: true, error: 'Unable to restart.', message })
  assert.equal(getNativeUpdatePresentation(failed).detail, failed.error)
  for (const message of [undefined, '', '   ']) {
    assert.match(getNativeUpdatePresentation(state({ canInstall: true, version: 'nightly.5', message })).detail, /nightly\.5/)
  }
})

test('disabled builds and stale channels never offer a download or install', () => {
  for (const status of ['update-available', 'downloaded', 'ready-to-install', 'error']) {
    const stale = getNativeUpdatePresentation(state({ status, channel: 'stable', canDownload: true, canInstall: true }))
    assert.equal(stale.action, 'check-for-updates')
    const disabled = getNativeUpdatePresentation(state({ status, updateChecksEnabled: false, canDownload: true, canInstall: true }))
    assert.equal(disabled.enabled, false)
    assert.equal(disabled.action, 'check-for-updates')
  }
  assert.equal(getNativeUpdatePresentation(state({ status: 'downloaded' })).action, 'check-for-updates', 'do not invent install capability')
})

function settingsSnapshot() {
  return {
    selectedPaneId: 'about', metadata: { profileId: 'personal' },
    panes: {
      chat: { id: 'chat', rows: [] },
      about: { id: 'about', rows: [{ id: 'app-version', value: initialState.currentVersion }] },
      general: { id: 'general', rows: [
        presentationModule.generalSettingsUpdateRow(initialState),
        { id: 'nightly-builds', checkboxValue: false },
      ] },
    },
  }
}

test('native update refresh patches only update rows and preserves channel selection', () => {
  const original = settingsSnapshot()
  const updated = presentationModule.withNativeSettingsUpdateState(original, state({ status: 'downloading', progress: 37 }))
  assert.equal(updated.panes.chat, original.panes.chat)
  assert.equal(updated.metadata, original.metadata)
  assert.equal(updated.panes.about, original.panes.about, 'update progress leaves diagnostics untouched')
  const channel = updated.panes.general.rows[1]
  assert.equal(channel.checkboxValue, true)
  assert.equal(channel.enabled, false)
  assert.equal(channel.actionPayload.channel, 'stable')
  assert.equal(original.panes.general.rows[1].checkboxValue, false, 'do not mutate the prior snapshot')
  assert.equal(updated.panes.general.rows[0].buttonLabel, 'Downloading Update 37%…')
  assert.equal(updated.panes.general.rows[0].reserveStatusAccessory, true)
})

test('native progress refresh avoids auth probes and slow snapshots cannot rewind updater state', async () => {
  let current = state()
  const builds = []
  const published = []
  let closed = false
  const { MacNativeSettingsPresenter } = loadModule('main/features/settings/settings-presenter.ts', {
    './settings-snapshot-builder': { buildNativeSettingsSnapshot: () => new Promise(resolve => builds.push(resolve)) },
    '@main/lib/updates/update-controller': { getBrowserShellUpdateState: () => current },
    '@shared/updates/native-update-presentation': presentationModule,
  })
  const presenter = new MacNativeSettingsPresenter({ bridge: {
    showWindow: snapshot => { published.push(snapshot); return true },
    updateWindow: snapshot => { published.push(snapshot); return true },
    closeWindow: () => { closed = true },
  } })
  presenter.show({ section: 'about' })
  builds[0](settingsSnapshot())
  await new Promise(setImmediate)
  assert.equal(builds.length, 2, 'one initial read and one deferred auth refresh')
  for (const progress of [1, 20, 50, 99]) {
    current = state({ status: 'downloading', progress })
    presenter.refreshUpdateState(current)
  }
  assert.equal(builds.length, 2, 'progress must not schedule additional auth probes')
  current = state({ status: 'ready-to-install', canInstall: true })
  presenter.refreshUpdateState(current)
  builds[1](settingsSnapshot())
  await new Promise(setImmediate)
  assert.equal(published.at(-1).panes.general.rows[0].actionPayload.type, 'install-update')
  presenter.close()
  const count = published.length
  presenter.refreshUpdateState(state({ status: 'no-update' }))
  assert.equal(published.length, count, 'closed Settings must not reopen on updater events')
  assert.equal(closed, true)
})

function controllerHarness(initial = state(), runtime = { enabled: false, idleSeconds: 0 }, { telemetryDisabled = false } = {}) {
  let current = initial
  let options
  const calls = []
  const publish = (patch) => {
    current = { ...current, ...patch }
    options.onState(current)
    return current
  }
  const result = () => ({ ok: true, state: current })
  const sdk = {
    getState: () => current,
    start() {},
    async checkManually(input) {
      calls.push(['check', input])
      publish({ status: 'checking' })
      publish({ status: 'update-available', canDownload: true, version: '0.1.90-nightly.5' })
      return result()
    },
    async download(input) {
      calls.push(['download', input])
      publish({ status: 'downloading', canDownload: false })
      publish({ status: 'ready-to-install', canInstall: true })
      return result()
    },
    install() {
      calls.push(['install'])
      publish({ status: 'installing', canInstall: false })
      return result()
    },
  }
  const controller = loadModule('main/lib/updates/update-controller.ts', {
    electron: {
      app: { getVersion: () => current.currentVersion, isReady: () => false, once() {} },
      BrowserWindow: { getAllWindows: () => [] },
      ipcMain: { handle() {} },
      powerMonitor: { getSystemIdleTime: () => runtime.idleSeconds },
    },
    'electron-updater': { __esModule: true, default: { autoUpdater: {} } },
    '@sandbox-technologies/release-kit/electron': {
      createReleaseKitElectronProductUpdates(_product, input) { options = input; return sdk },
    },
    '@shared/updates/contracts': {},
    '@shared/updates/native-update-presentation': presentationModule,
    '@main/features/settings/settings-preferences-store': { getNativeSettingsPreferences: () => ({ updateAutomatically: runtime.enabled }) },
    '@main/features/settings/general-runtime-policy': loadModule('main/features/settings/general-runtime-policy.ts'),
    '@main/lib/build-metadata': { getRadiusBrowserBuildMetadata: () => current.buildMetadata },
    '@main/lib/observability/telemetry-switch': { telemetryDisabled: () => telemetryDisabled },
    '@main/lib/install-id': { getInstallId: () => 'test-install' },
    '@main/lib/observability/operation': { observeOperation: (_name, operation) => operation() },
    '@main/lib/observability/sentry-runtime': { withSentryMain() {} },
    '@main/lib/workos-auth/scoped-vm-session': { resolveActiveScopedVmClaims: () => null },
    './release-kit-product': { radiusReleaseKitProduct: {} },
    './update-progress-window': { syncUpdateProgressWindow() {} },
  })
  return { controller, publish, calls, updaterOptions: () => options }
}

test('native actions check nightly, download, preserve the session, then install exactly once', async () => {
  const { controller, calls } = controllerHarness()
  controller.setupBrowserShellAutoUpdater({ beforeInstall: async () => { calls.push(['prepare-session']) } })
  const states = []
  const unsubscribe = controller.onBrowserShellUpdateStateChanged((next) => states.push(next.status))
  await controller.runBrowserShellNativeUpdateAction({ expectedAction: 'check-for-updates', showNativePrompt: false })
  assert.equal(calls[0][0], 'check')
  assert.equal(calls[0][1].showNativePrompt, false)
  const first = controller.runBrowserShellNativeUpdateAction({ expectedAction: 'download-update' })
  const duplicate = controller.runBrowserShellNativeUpdateAction({ expectedAction: 'download-update' })
  assert.equal(first, duplicate)
  await first
  assert.deepEqual(calls.map(([action]) => action), ['check', 'download', 'prepare-session', 'install'])
  assert.equal(calls[1][1].installAfterDownload, false, 'session preservation must precede install')
  assert.equal(controller.getBrowserShellUpdateState().channel, 'nightly')
  assert.equal(controller.getBrowserShellUpdateState().requestedChannel, 'nightly')
  assert.ok(states.includes('checking'))
  assert.ok(states.includes('ready-to-install'))
  unsubscribe()
})

test('the telemetry switch turns off update checks, which report the install to Release Kit', () => {
  const enabled = controllerHarness(state({ buildMetadata: { releaseChannel: 'nightly', updateChecksEnabled: true } }))
  assert.equal(enabled.updaterOptions().state.buildMetadata.updateChecksEnabled, true)
  const disabled = controllerHarness(state({ buildMetadata: { releaseChannel: 'nightly', updateChecksEnabled: true } }), undefined, { telemetryDisabled: true })
  assert.equal(disabled.updaterOptions().state.buildMetadata.updateChecksEnabled, false)
})

test('ready updates install without a second check or download', async () => {
  const { controller, calls } = controllerHarness(state({ status: 'ready-to-install', canInstall: true }))
  await controller.runBrowserShellNativeUpdateAction({ expectedAction: 'install-update' })
  assert.deepEqual(calls.map(([action]) => action), ['install'])
})

test('stale native clicks, disabled builds, and busy states cannot start an update', async () => {
  for (const patch of [
    { status: 'checking' }, { status: 'downloading' }, { status: 'installing' },
    { updateChecksEnabled: false }, { channel: 'stable', canDownload: true },
    { status: 'ready-to-install', canInstall: true },
  ]) {
    const { controller, calls } = controllerHarness(state(patch))
    const result = await controller.runBrowserShellNativeUpdateAction({ expectedAction: 'download-update' })
    assert.equal(result.ok, false)
    assert.equal(calls.length, 0)
  }
})

test('native state subscriptions unsubscribe', () => {
  const { controller, publish } = controllerHarness()
  const observed = []
  const unsubscribe = controller.onBrowserShellUpdateStateChanged((next) => observed.push(next.status))
  publish({ status: 'checking' })
  unsubscribe()
  publish({ status: 'no-update' })
  assert.deepEqual(observed, ['checking'])
})

for (const platform of ['darwin', 'win32']) {
  test(`${platform} application menu updates work without renderer chrome or a browser window`, () => {
    let menu
    let current = state()
    let clicks = 0
    const findUpdate = (items) => items.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? item.submenu : [])])
      .find((item) => item.id === 'radius-update')
    const module = loadModule('main/lib/application-menu.ts', {
      electron: {
        app: { getName: () => 'Radius' },
        Menu: {
          buildFromTemplate: (items) => ({ items, getMenuItemById: () => findUpdate(items) }),
          setApplicationMenu: (value) => { menu = value },
          getApplicationMenu: () => menu,
        },
      },
      '@main/lib/browser-shortcuts': {},
      '@main/features/browser-harness/page-session/synthetic-key-log': { recentSyntheticKeys: () => [] },
      '@main/lib/keybindings/keybindings-store': { getEffectiveShortcutEntries: () => [] },
      '@main/lib/replay/replay-menu': {},
      '@main/lib/chat/chat-history-menu-groups': {},
      '@shared/updates/native-update-presentation': presentationModule,
    }, platform)
    module.installApplicationMenu({
      getUpdateState: () => current, runUpdateAction: () => { clicks++ },
      getFocusedProfileId: () => null, isDefaultBrowser: () => false, listProfiles: () => [],
    })
    const item = findUpdate(menu.items)
    assert.equal(item.label, 'Check for Updates…')
    item.click()
    assert.equal(clicks, 1)
    for (const patch of [{ status: 'checking' }, { status: 'update-available', canDownload: true }, { status: 'ready-to-install', canInstall: true }]) {
      current = state(patch)
      module.syncApplicationUpdateMenu(current)
      assert.equal(item.label, getNativeUpdatePresentation(current).buttonLabel)
      assert.equal(item.enabled, getNativeUpdatePresentation(current).enabled)
    }
  })
}

test('failed session preparation aborts installation', async () => {
  const { controller, calls } = controllerHarness(state({ status: 'ready-to-install', canInstall: true }))
  controller.setupBrowserShellAutoUpdater({ beforeInstall: async () => { throw new Error('snapshot failed') } })
  await assert.rejects(controller.installBrowserShellUpdate(), /snapshot failed/)
  assert.equal(calls.some(([action]) => action === 'install'), false)
})

test('global modal cancellation keeps the downloaded update and never arms quit', async () => {
  const { controller, calls, publish } = controllerHarness()
  let cleaned = false
  publish({ status: 'ready-to-install', canInstall: true })
  controller.setupBrowserShellAutoUpdater({
    beforeInstall: async () => false,
    cancelInstall: () => { cleaned = true },
    armRestartWindowCloseGuard: () => { assert.fail('Cancel must not arm native quit') },
  })
  const result = await controller.installBrowserShellUpdate()
  assert.equal(result.ok, false)
  assert.match(result.error, /cancelled/)
  assert.equal(result.state.canInstall, true)
  assert.equal(calls.some(([action]) => action === 'install'), false)
  assert.equal(cleaned, true, 'Discard any restore marker saved before cancellation')
})

for (const change of ['activity', 'disabled', 'busy']) {
  test(`automatic restart rechecks ${change} after saving the session`, async () => {
    const runtime = { enabled: true, idleSeconds: 300 }
    let busy = false
    let cancelled = false
    const { controller, calls } = controllerHarness(state({ status: 'ready-to-install', canInstall: true }), runtime)
    controller.setupBrowserShellAutoUpdater({
      canInstallAutomatically: () => !busy,
      cancelInstall: () => { cancelled = true },
      beforeInstall: async () => {
        if (change === 'activity') runtime.idleSeconds = 0
        if (change === 'disabled') runtime.enabled = false
        if (change === 'busy') busy = true
      },
    })
    const result = await controller.installBrowserShellUpdate({ automatic: true })
    assert.equal(result.ok, false)
    assert.equal(cancelled, true)
    assert.equal(calls.some(([action]) => action === 'install'), false)
  })
}
