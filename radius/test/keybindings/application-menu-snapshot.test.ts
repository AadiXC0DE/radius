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
  const exports = {} as { installApplicationMenu: (deps: object) => void }
  vm.runInNewContext(executable, { exports, process: { platform: 'darwin', env: {} }, require: (name: string) => {
    if (name === 'electron') return {
      app: { getName: () => 'Radius', dock: { setMenu: () => {} } },
      Menu: { buildFromTemplate: (template: unknown) => { menus.push(template); return template }, setApplicationMenu: () => {} },
    }
    if (name.endsWith('/keybindings-store')) return { getEffectiveShortcutEntries: () => {
      reads++
      return ['app', 'file', 'view', 'history', 'developer'].map(menuId => ({
        id: menuId, label: `${menuId}-${reads}`, accelerator: null, menu: { menuId, order: 1 },
      }))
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
  exports.installApplicationMenu(deps)
  assert.equal(reads, 2, 'subsequent builds see fresh shortcut configuration')
})
