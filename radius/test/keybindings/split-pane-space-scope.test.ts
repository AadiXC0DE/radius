import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as contracts from '../../src/shared/shortcuts/contracts.ts'
import * as scope from '../../src/main/lib/keybindings/split-pane-shortcut-scope.ts'
import { StableProfileSpacePresentation } from '../../src/main/features/profiles/window-manager/stable-profile-space-presentation.ts'
import type { NativeBrowserShellState } from '../../src/shared/native-shell/contracts.ts'

function execute(path: string, modules: Record<string, unknown>): unknown {
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, console, process: { platform: 'darwin', env: {} },
    require: (name: string) => { assert.ok(name in modules, name); return modules[name] },
  })
  return exports
}

test('warm Space commits refresh real shortcut registration after selecting the target, not during chrome presentation', () => {
  const presentation = execute('../../src/main/features/profiles/window-manager/profile-space-presentation.ts', {
    './stable-profile-space-presentation': { StableProfileSpacePresentation },
    './request-profile-window-close': {},
    '../../../windows/window-close-session-retention': {},
    '../../../windows/window-close-deferral': {},
    '../../../lib/keybindings/split-pane-shortcut-scope': scope,
  }) as typeof import('../../src/main/features/profiles/window-manager/profile-space-presentation.ts')
  const window = (id: number) => ({ id, isDestroyed: () => false,
    webContents: { id: id * 10 }, setBrowserWindowPresentationHost: () => true,
    presentBrowserViewportSource: () => true,
  }) as unknown as Electron.BrowserWindow
  const host = window(901), split = window(902), plain = window(903)
  const keys = ['Control+Alt+Left', 'Control+Alt+Right']
  const registered = new Map<string, () => void>()
  const expected = (target: Electron.BrowserWindow) => target === split ? keys : []
  let acceptsPresentation = true
  let focused = 0
  presentation.configureProfileSpacePresentation({
    present: source => {
      assert.deepEqual([...registered.keys()], expected(source), 'Native chrome still sees the source Space')
      return acceptsPresentation
    },
    focus: () => {
      focused++
      // The real callback may return early for an empty Space or fail to focus.
      // Neither may skip the registration update.
    },
  }, { cancelSwitches: () => {}, ready: async () => {}, selected: () => {}, rehost: () => {},
    hide: () => {}, show: () => {}, reportError: assert.fail })
  presentation.createProfileSpaceSurface(host, split)
  presentation.attachProfileSpacePresentation(split, plain)
  scope.updateSplitPaneShortcutScope(split.webContents.id, {
    splitLayout: { activeSlotId: 'split', slots: [{ id: 'split', root: { kind: 'split', children: [
      { kind: 'leaf', id: 'a', tabId: 1 }, { kind: 'leaf', id: 'b', tabId: 2 },
    ] } }] }, singlePaneLayout: { enabled: false },
  } as NativeBrowserShellState)
  const entries = () => (['tabs.focus-previous-pane', 'tabs.focus-next-pane'] as const).map(id => ({
    ...contracts.getShortcut(id)!, accelerator: contracts.getDefaultShortcutAccelerator(id, 'darwin'),
    defaultAccelerator: contracts.getDefaultShortcutAccelerator(id, 'darwin'), conflictPolicy: 'radius-first',
  }))
  let quit!: () => void
  const registry = execute('../../src/main/lib/browser-shortcuts.ts', {
    electron: { app: { isPackaged: true, on: (event: string, listener: () => void) => { if (event === 'will-quit') quit = listener } },
      BrowserWindow: { getFocusedWindow: () => host },
      globalShortcut: { isRegistered: (key: string) => registered.has(key),
        register: (key: string, callback: () => void) => { registered.set(key, callback); return true },
        unregister: (key: string) => registered.delete(key) } },
    './keybindings/split-pane-shortcut-scope': scope,
    '@shared/shortcuts/contracts': contracts,
    '@main/lib/browser-shell-windows': { getFocusedBrowserShellWindow: () => presentation.activeProfileSpaceWindow(host) },
    '@main/features/browser-surfaces/native-surface-coordinator': {
      getActiveNativeBrowserSurfaceOwnerWindow: () => null, isNativeBrowserSurfaceKeyboardScopeActive: () => false,
    },
    '@main/features/browser-surfaces/native-surface-shortcut-policy': {},
    '@main/lib/shortcut-debug': { logShortcutDebug: () => {}, shouldLogShortcutDebug: () => false },
    '@shared/tabs/sidebar-drag-debug': {},
    '@main/lib/keybindings/keybindings-store': { getEffectiveShortcutEntries: entries,
      onKeybindingsChanged: () => () => {}, setShortcutRegistrationStatus: () => {}, clearShortcutRegistrationStatuses: () => {} },
  }) as { registerBrowserShortcuts(options: { mainHandlers: object }): void }
  try {
    registry.registerBrowserShortcuts({ mainHandlers: {} })
    assert.deepEqual([...registered.keys()], keys)
    acceptsPresentation = false
    assert.throws(() => presentation.presentProfileSpace(split, plain), /rejected/)
    assert.deepEqual([...registered.keys()], keys, 'Rolled-back switch keeps the original scope')
    assert.equal(focused, 0)
    acceptsPresentation = true
    for (let i = 0; i < 3; i++) {
      presentation.presentProfileSpace(split, plain)
      assert.deepEqual([...registered.keys()], [], 'Unchanged single-pane destination unregisters the keys immediately')
      presentation.presentProfileSpace(plain, split)
      assert.deepEqual([...registered.keys()], keys, 'Unchanged split destination registers without a window-focus event')
    }
    assert.equal(focused, 6)
  } finally {
    quit?.()
    scope.updateSplitPaneShortcutScope(split.webContents.id, null)
  }
})
