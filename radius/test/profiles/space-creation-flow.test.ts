import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as channels from '../../src/shared/profiles/channels'
import * as spaceChannels from '../../src/shared/profiles/spaces'
import { dispatchNativeProfileMenuResponse } from '../../src/main/features/profiles/profile-menu-command'

test('the Space control begins an in-sidebar draft without creating a Profile or Space', async () => {
  const source = readFileSync(new URL('../../src/main/features/profiles/ipc/register-profile-ipc.ts', import.meta.url), 'utf8')
  const executable = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const handlers = new Map<string, Function>()
  const shown: unknown[] = []
  const sender = {}
  const window = { id: 17, webContents: sender }
  const exports = {} as { registerProfileIpc: Function }
  const forbidden = () => { throw new Error('Creation must wait for confirmation') }
  vm.runInNewContext(executable, { exports, console, process: { platform: 'darwin', env: {} }, require: (name: string) => {
    if (name === 'electron') return { BrowserWindow: { fromWebContents: () => window }, ipcMain: {
      handle: (channel: string, handler: Function) => handlers.set(channel, handler), on() {},
    } }
    if (name.endsWith('/channels')) return channels
    if (name.endsWith('/spaces')) return spaceChannels
    if (name.endsWith('/profile-menu-command')) return { dispatchNativeProfileMenuResponse }
    if (name.endsWith('/register-profile-space-ipc')) return { registerProfileSpaceIpc() {} }
    if (name.endsWith('/profile-registry')) return { getProfileRegistry: () => ({ listProfiles: () => [] }) }
    if (name.endsWith('/profile-window-manager')) return { getProfileWindowManager: () => ({ getWindowProfileId: () => 'work' }) }
    if (name.endsWith('/native-browser-shell')) return { getNativeBrowserShellIdForWebContents: () => 'shell' }
    if (name.endsWith('/native-browser-shell-bridge')) return { getNativeBrowserShellBridge: () => ({
      isProfileMenuAvailable: () => true, showProfileMenu: () => ({ action: 'create-space', profileId: null }),
    }) }
    if (name.endsWith('/create-or-import-profile')) return { createProfile: forbidden, prepareProfileBuiltIns: forbidden }
    return {}
  } })
  exports.registerProfileIpc({ openProfileWindow: forbidden, switchSpace: forbidden, createSpace: forbidden,
    openSettings: forbidden, beginSpaceCreation: (source: unknown) => shown.push(source) })
  await handlers.get(channels.PROFILE_SHOW_SWITCHER_MENU_CHANNEL)!({ sender }, { presentationTarget: 'native-shell-profile-control' })
  assert.deepEqual(shown, [window])
  await assert.rejects(handlers.get(channels.PROFILE_SHOW_SWITCHER_MENU_CHANNEL)!({ sender: {} },
    { presentationTarget: 'native-shell-profile-control' }), /Only the browser shell/)
})

test('creating a Profile prepares its sign-ins without creating or selecting a Space', async () => {
  const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const start = source.indexOf('async function createProfileFromPrompt(')
  const end = source.indexOf('\nasync function renameProfileFromSettings', start)
  assert(start >= 0 && end > start)
  const code = ts.transpileModule(source.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const events: string[] = []
  const origin = { id: 17 }, current = { id: 18, isDestroyed: () => false }
  const context = vm.createContext({
    BrowserWindow: { fromId: (id: number) => { assert.equal(id, 17); return origin } },
    focusedBrowserShellWindowForShortcut: () => { throw new Error('Must not target a different surface') },
    createProfile: ({ name }: { name: string }) => { events.push(`create:${name}`); return { id: 'new' } },
    prepareProfileBuiltIns: async () => { events.push('prepare') },
    broadcastProfilesUpdated: () => events.push('publish'),
    profileSpaces: { activeWindowFor: (window: unknown) => { assert.equal(window, origin); return current },
      prepareCollection: async (window: unknown) => { assert.equal(window, current); events.push('prepare-collection') },
      switchTo: async (window: unknown, id: string) => { assert.equal(window, current); events.push(`switch:${id}`) } },
    profileWindowManager: { getWindowProfileId: () => 'work' }, profileRegistry: { getProfile: () => ({ id: 'work' }) },
    openProfileWindow: () => { throw new Error('Must not open a separate surface') },
    refreshApplicationMenu() {}, refreshSettingsWindow() {},
  })
  vm.runInContext(code, context)
  assert.equal(await vm.runInContext('createProfileFromPrompt("Work")', context), 'new')
  assert.deepEqual(events, ['create:Work', 'publish', 'prepare', 'publish'])
})

test('unused profiles remain in the profile API but not the browser switcher menu', async () => {
  const source = readFileSync(new URL('../../src/main/features/profiles/ipc/register-profile-ipc.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const profiles = [{ id: 'used', name: 'Used' }, { id: 'unused', name: 'Unused' }]
  const handlers = new Map<string, Function>(), menus: Array<{ profiles: Array<{ id: string }> }> = []
  const exports = {} as { registerProfileIpc: Function }
  vm.runInNewContext(code, { exports, process: { platform: 'darwin' }, require: (name: string) => {
    if (name === 'electron') return { BrowserWindow: { fromWebContents: () => ({ id: 1 }) },
      ipcMain: { handle: (id: string, handler: Function) => handlers.set(id, handler), on() {} } }
    if (name.endsWith('/channels')) return channels
    if (name.endsWith('/spaces')) return spaceChannels
    if (name.endsWith('/profile-registry')) return { getProfileRegistry: () => ({ listProfiles: () => profiles }) }
    if (name.endsWith('/profile-window-manager')) return { getProfileWindowManager: () => ({ getWindowProfileId: () => 'used' }) }
    if (name.endsWith('/register-profile-space-ipc')) return { registerProfileSpaceIpc() {} }
    if (name.endsWith('/native-settings-bridge')) return { createMacNativeSettingsBridge: () => ({
      isAvailable: () => true, showProfileMenu: (menu: typeof menus[number]) => { menus.push(menu); return {} },
    }) }
    if (name.endsWith('/palette')) return { resolveProfileColor: () => ({ hex: '#123456' }) }
    return {}
  } })
  exports.registerProfileIpc({ listSpaces: () => [{ profileId: 'used' }] })
  assert.deepEqual(Array.from(handlers.get(channels.PROFILE_LIST_CHANNEL)!()), profiles)
  await handlers.get(channels.PROFILE_SHOW_SWITCHER_MENU_CHANNEL)!({ sender: {} }, {})
  assert.deepEqual(Array.from(menus[0].profiles, profile => profile.id), ['used'])
})

test('importing an unused Profile retains the source window and opens Space settings', async () => {
  const { runBrowserImportLaunch } = await import('../../src/main/features/profiles/import/browser-import-launch')
  const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const start = source.indexOf('async function importFromAnotherBrowser(')
  const end = source.indexOf('\nasync function createProfileFromPrompt', start)
  const code = ts.transpileModule(source.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const settings: Array<{ profileId: string; section: string }> = []
  const context = vm.createContext({
    BrowserWindow: { getFocusedWindow: () => ({ id: 1 }) }, runBrowserImportLaunch,
    runChromeBrowserImportWizard: async () => [{ id: 'imported' }], devForceChromeImportAccess: false,
    profileRegistry: {}, spaceRegistry: { list: () => [{ profileId: 'current' }] },
    openProfileWindow: () => assert.fail('Do not implicitly open an unused profile'),
    closeBrowserImportSourceWindow: () => assert.fail('Do not close the source without a replacement window'),
    openSettingsWindow: (options: typeof settings[number]) => settings.push(options),
    refreshApplicationMenu() {}, refreshSettingsWindow() {},
    dialog: { showMessageBox: () => assert.fail('Import should succeed') },
  })
  vm.runInContext(code, context)
  const result = await vm.runInContext('importFromAnotherBrowser({ mode: "in-app" })', context)
  assert.equal(result.importedProfileId, 'imported')
  assert.deepEqual(settings.map(options => [options.profileId, options.section]), [['imported', 'spaces']])
})
