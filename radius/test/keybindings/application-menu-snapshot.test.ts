import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { getNativeUpdatePresentation } from '../../src/shared/updates/native-update-presentation'

test('all application submenus use one coherent shortcut snapshot per rebuild', () => {
  const source = readFileSync(new URL('../../src/main/lib/application-menu.ts', import.meta.url), 'utf8')
  const executable = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  let reads = 0
  const menus: unknown[] = []
  const dispatched: string[] = []
  const exports = {} as { installApplicationMenu: (deps: object) => void }
  vm.runInNewContext(executable, { exports, process: { platform: 'darwin', env: {} }, require: (name: string) => {
    if (name === 'electron') return {
      app: { getName: () => 'Radius', dock: { setMenu: () => {} } },
      Menu: { buildFromTemplate: (template: unknown) => { menus.push(template); return template }, setApplicationMenu: () => {} },
    }
    if (name.endsWith('/browser-shortcuts')) return { runBrowserShortcut: (id: string) => dispatched.push(id) }
    if (name.endsWith('/keybindings-store')) return { getEffectiveShortcutEntries: () => {
      reads++
      return [...['app', 'file', 'view', 'history', 'developer'].map(menuId => ({
        id: menuId, label: `${menuId}-${reads}`, accelerator: null, menu: { menuId, order: 1 },
      })), { id: 'help.shortcuts', label: 'Keyboard Shortcuts', accelerator: reads === 1 ? 'Command+Shift+/' : 'F8',
        menu: { menuId: 'help', order: 10 } }, { id: 'pane', label: 'Focus Next Split Pane', accelerator: 'Control+Alt+Right',
        scope: 'split-pane', menu: { menuId: 'view', order: 34 } }]
    } }
    if (name.endsWith('/native-update-presentation')) return { getNativeUpdatePresentation }
    return {}
  } })
  const deps = {
    getFocusedProfileId: () => 'work', isDefaultBrowser: () => true, listProfiles: () => [],
    getUpdateState: () => ({ status: 'idle', updateChecksEnabled: true, channel: 'nightly', requestedChannel: 'nightly' }),
  }
  exports.installApplicationMenu(deps)
  assert.equal(reads, 1)
  for (const name of ['app', 'file', 'view', 'history', 'developer']) assert(JSON.stringify(menus[0]).includes(`${name}-1`))
  assert.equal(menus.length, 2, 'application and Dock menus are still installed')
  const view = (menus[0] as Array<{ submenu?: Array<{ label: string; accelerator?: string }> }>)
    .flatMap(item => item.submenu ?? []).find(item => item.label === 'Focus Next Split Pane')
  assert.ok(view)
  assert.equal(view.accelerator, undefined, 'Cocoa must not claim scoped keys on single tabs')
  const help = (menus[0] as Array<{ role?: string; submenu?: Array<{ accelerator: string; click: () => void }> }>)
    .find(item => item.role === 'help')!.submenu![0]
  assert.equal(help.accelerator, 'Command+Shift+/')
  help.click()
  assert.deepEqual(dispatched, ['help.shortcuts'])
  exports.installApplicationMenu(deps)
  assert.equal(reads, 2, 'subsequent builds see fresh shortcut configuration')
  const updatedHelp = (menus[2] as Array<{ role?: string; submenu?: Array<{ accelerator: string }> }>)
    .find(item => item.role === 'help')!.submenu![0]
  assert.equal(updatedHelp.accelerator, 'F8', 'Help follows remapping, not a hardcoded Cmd+?')
})
