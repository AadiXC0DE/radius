import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import type { BrowserWindow } from 'electron'
import * as contracts from '../../src/shared/shortcuts/contracts'
import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts'
import type { BrowserShortcutDispatchOptions } from '../../src/main/lib/browser-shortcuts'
import { createProfileSpaceShortcutHandlers } from '../../src/main/features/profiles/window-manager/profile-space-shortcuts'
import { ProfileSpacesController } from '../../src/main/features/profiles/window-manager/profile-spaces-controller'
import { getNativeUpdatePresentation } from '../../src/shared/updates/native-update-presentation'
import { projectProfileSpaces } from '../../src/shared/profiles/space-projection'

const ids = ['spaces.previous', 'spaces.next'] as const
const executable = (path: string) => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const flush = () => new Promise(resolve => setImmediate(resolve))

test('Space shortcuts have conflict-free, remappable Mac defaults and main/menu ownership', () => {
  for (const [id, key, glyph] of [
    ['spaces.previous', 'Command+Alt+Left', '⌥⌘←'],
    ['spaces.next', 'Command+Alt+Right', '⌥⌘→'],
  ] as const) {
    const entry = contracts.getShortcut(id)!
    assert.equal(contracts.getDefaultShortcutAccelerator(id, 'darwin'), key)
    assert.equal(contracts.getDefaultShortcutAccelerator(id, 'win32'), null)
    assert.equal(entry.target, 'main')
    assert.notEqual(entry.register, 'never-global')
    assert.equal(contracts.getDefaultConflictPolicy(entry), 'radius-first')
    assert.equal(contracts.isShortcutRemappable(entry), true)
    assert.equal(entry.menu?.menuId, 'window')
    assert.equal(contracts.formatShortcutForDisplay(key, 'darwin'), glyph)
    const normalized = contracts.normalizeAcceleratorForCompare(key, 'darwin')
    const owners = contracts.BROWSER_SHORTCUTS.filter(candidate => {
      const accelerator = contracts.getDefaultShortcutAccelerator(candidate.id, 'darwin')
      return accelerator && contracts.normalizeAcceleratorForCompare(accelerator, 'darwin') === normalized
    })
    assert.deepEqual(owners.map(command => command.id), [id])
  }
})

class Window {
  destroyed = false
  mode = 'browser'
  constructor(readonly id: number, readonly profile: string) {}
  isDestroyed() { return this.destroyed }
}

function fixture() {
  const registered = new Map<string, () => void>()
  const windows = [new Window(1, 'a'), new Window(2, 'a')]
  let focused: Window | null = windows[0]
  let nativeOwner: Window | null = null
  let preemptTo: Window | null = null
  let policyAllowed = true
  let failure = false
  let profiles = [
    { id: 'c', name: 'C', createdAtMs: 3 },
    { id: 'private', name: 'Private', createdAtMs: 0, offTheRecord: true },
    { id: 'a', name: 'A', createdAtMs: 1 },
    { id: 'b', name: 'B', createdAtMs: 2 },
  ] as BrowserShellProfileRecord[]
  const keys = new Map<contracts.BrowserShortcutId, string | null>(ids.map(id => [id, contracts.getDefaultShortcutAccelerator(id, 'darwin')]))
  const errors: unknown[] = [], presented: string[] = []
  const controller = new ProfileSpacesController({
    spaceId: (window: Window) => window.profile,
    hasSpace: id => profiles.some(profile => profile.id === id),
    create: id => { const window = new Window(windows.length + 1, id); windows.push(window); return window },
    ready: async () => {},
    present: async (source, target) => {
      if (failure) throw new Error('Space could not be presented')
      presented.push(`${source.profile}->${target.profile}`)
    },
    selected: () => {},
  })
  const handlers = createProfileSpaceShortcutHandlers({
    resolveWindow: options => options.targetWindow as unknown as Window ?? (options.source === 'menu' ? focused : null),
    isBrowserWindow: window => window.mode === 'browser',
    spaceIds: window => projectProfileSpaces(profiles, window.profile).map(space => space.id),
    spaces: controller,
    onError: error => errors.push(error),
  })
  const entries = () => ids.map(id => ({ ...contracts.getShortcut(id), accelerator: keys.get(id),
    defaultAccelerator: contracts.getDefaultShortcutAccelerator(id, 'darwin'),
    normalizedAlternateAccelerators: [], conflictPolicy: 'radius-first' }))
  const modules: Record<string, unknown> = {
    electron: {
      app: { isPackaged: true, on: () => {} }, BrowserWindow: { getFocusedWindow: () => focused },
      globalShortcut: { isRegistered: (key: string) => registered.has(key),
        register: (key: string, handler: () => void) => { registered.set(key, handler); return true },
        unregister: (key: string) => registered.delete(key) },
    },
    '@shared/shortcuts/contracts': contracts,
    '@main/lib/browser-shell-windows': { getFocusedBrowserShellWindow: () => focused, findHostBrowserShellWindow: () => focused },
    '@main/features/browser-surfaces/native-surface-coordinator': {
      getActiveNativeBrowserSurfaceForWindow: (id: number) => nativeOwner?.id === id ? { kind: 'omnibar', windowId: id } : null,
      getActiveNativeBrowserSurfaceOwnerWindow: () => nativeOwner,
      isNativeBrowserSurfaceKeyboardScopeActive: () => Boolean(nativeOwner),
    },
    '@main/features/browser-surfaces/native-surface-shortcut-policy': {
      applyNativeSurfaceShortcutPolicy: () => {
        if (preemptTo) { focused = preemptTo; nativeOwner = null }
        return policyAllowed
      },
    },
    '@main/lib/shortcut-debug': { logShortcutDebug: () => {}, shouldLogShortcutDebug: () => false },
    '@shared/tabs/sidebar-drag-debug': { SIDEBAR_DRAG_DEBUG_MARKER_CHANNEL: 'debug' },
    '@main/lib/keybindings/keybindings-store': {
      clearShortcutRegistrationStatuses: () => {}, getEffectiveShortcutEntries: entries,
      onKeybindingsChanged: () => () => {}, setShortcutRegistrationStatus: () => {},
    },
  }
  const registry = {} as {
    registerBrowserShortcuts(options: { mainHandlers: typeof handlers }): void
    refreshBrowserShortcuts(): void
    runBrowserShortcut(id: contracts.BrowserShortcutId, options?: BrowserShortcutDispatchOptions): void
  }
  vm.runInNewContext(executable('../../src/main/lib/browser-shortcuts.ts'), {
    exports: registry, process: { platform: 'darwin', env: {} }, console,
    require: (name: string) => { assert.ok(name in modules, name); return modules[name] },
  })
  registry.registerBrowserShortcuts({ mainHandlers: handlers })
  return { registered, registry, controller, windows, errors, presented, keys, handlers,
    focus: (window: Window | null) => { focused = window },
    nativeFocus: (window: Window | null) => { nativeOwner = window },
    preempt: (window: Window) => { preemptTo = window },
    allow: (value: boolean) => { policyAllowed = value },
    profiles: (value: BrowserShellProfileRecord[]) => { profiles = value },
    fail: () => { failure = true },
  }
}

test('actual shortcut dispatcher switches the focused surface in dot order and honors remapping/disable', async () => {
  const f = fixture(), a = f.windows[0]
  assert.deepEqual([...f.registered.keys()].sort(), ['Command+Alt+Left', 'Command+Alt+Right'])
  f.registered.get('Command+Alt+Right')!(); await flush()
  assert.equal(f.controller.activeWindowFor(a).profile, 'b')
  f.focus(f.controller.activeWindowFor(a))
  f.registered.get('Command+Alt+Right')!(); await flush()
  assert.equal(f.controller.activeWindowFor(a).profile, 'c')
  f.focus(f.controller.activeWindowFor(a))
  f.registered.get('Command+Alt+Right')!(); await flush()
  assert.equal(f.controller.activeWindowFor(a), a)
  f.focus(a)
  f.registered.get('Command+Alt+Left')!(); await flush()
  assert.equal(f.controller.activeWindowFor(a).profile, 'c')
  assert.equal(f.controller.activeWindowFor(f.windows[1]), f.windows[1], 'another browser window is untouched')
  assert.deepEqual(f.errors, [])

  f.keys.set('spaces.previous', 'Command+Control+Left')
  f.registry.refreshBrowserShortcuts()
  assert.equal(f.registered.has('Command+Alt+Left'), false)
  f.focus(f.controller.activeWindowFor(a))
  f.registered.get('Command+Control+Left')!(); await flush()
  assert.equal(f.controller.activeWindowFor(a).profile, 'b')
  f.keys.set('spaces.next', null)
  f.registry.refreshBrowserShortcuts()
  assert.equal(f.registered.has('Command+Alt+Right'), false)
  f.focus(null)
  f.registry.refreshBrowserShortcuts()
  assert.equal(f.registered.size, 0, 'no system-wide capture when Radius is unfocused')
})

test('native popup focus is captured before dismissal and policy still gates Space switching', async () => {
  const f = fixture(), a = f.windows[0]
  f.focus(null); f.nativeFocus(a); f.preempt(f.windows[1])
  f.registry.refreshBrowserShortcuts()
  f.registered.get('Command+Alt+Right')!(); await flush()
  assert.equal(f.controller.activeWindowFor(a).profile, 'b')
  assert.equal(f.controller.activeWindowFor(f.windows[1]), f.windows[1])
  const count = f.presented.length
  f.allow(false)
  f.registered.get('Command+Alt+Right')!(); await flush()
  assert.equal(f.presented.length, count)
})

test('rapid keyboard presses coalesce to the intended Space without reporting cancellation as a failure', async () => {
  const f = fixture(), a = f.windows[0]
  f.registered.get('Command+Alt+Right')!()
  f.registered.get('Command+Alt+Right')!()
  await flush()
  assert.equal(f.controller.activeWindowFor(a).profile, 'c')
  assert.deepEqual(f.presented, ['a->c'])
  assert.deepEqual(f.errors, [])
})

test('menus use the same main handler; private, settings, no-window and one-Space input are no-ops', async () => {
  const f = fixture(), a = f.windows[0]
  f.registry.runBrowserShortcut('spaces.previous', { targetWindow: a as unknown as BrowserWindow })
  await flush()
  assert.equal(f.controller.activeWindowFor(a).profile, 'c')
  const count = f.presented.length
  const privateWindow = new Window(200, 'private'), settings = new Window(201, 'a')
  settings.mode = 'settings'
  for (const window of [privateWindow, settings]) {
    f.handlers['spaces.next']({ targetWindow: window as unknown as BrowserWindow })
  }
  f.focus(null); f.handlers['spaces.next']({})
  f.profiles([{ id: 'a', name: 'A', createdAtMs: 1 } as BrowserShellProfileRecord])
  f.handlers['spaces.next']({ targetWindow: f.windows[1] as unknown as BrowserWindow })
  await flush()
  assert.equal(f.presented.length, count)
  assert.deepEqual(f.errors, [])
})

test('real presentation failures are reported without switching another window', async () => {
  const f = fixture(), a = f.windows[0]
  f.fail(); f.registered.get('Command+Alt+Right')!(); await flush()
  assert.equal(f.errors.length, 1)
  assert.match(String(f.errors[0]), /Space could not be presented/)
  assert.equal(f.controller.activeWindowFor(a), a)
})

test('application Window menu exposes both Space commands through the same dispatcher', () => {
  let template: Array<{ label?: string; submenu?: Array<{ label?: string; accelerator?: string; click?: () => void }> }> = []
  const invoked: string[] = []
  const menu = {} as { installApplicationMenu(deps: object): void }
  vm.runInNewContext(executable('../../src/main/lib/application-menu.ts'), {
    exports: menu, process: { platform: 'darwin', env: {} },
    require: (name: string) => {
      if (name === 'electron') return { app: { getName: () => 'Radius' }, Menu: {
        buildFromTemplate: (value: typeof template) => value, setApplicationMenu: (value: typeof template) => { template = value },
      } }
      if (name.endsWith('/keybindings-store')) return { getEffectiveShortcutEntries: () => ids.map(id => ({
        ...contracts.getShortcut(id), accelerator: contracts.getDefaultShortcutAccelerator(id, 'darwin'),
      })) }
      if (name.endsWith('/browser-shortcuts')) return { runBrowserShortcut: (id: string) => invoked.push(id) }
      if (name.endsWith('/native-update-presentation')) return { getNativeUpdatePresentation }
      return {}
    },
  })
  menu.installApplicationMenu({
    getFocusedProfileId: () => 'a', isDefaultBrowser: () => true, listProfiles: () => [],
    getUpdateState: () => ({ status: 'idle', updateChecksEnabled: true, channel: 'nightly', requestedChannel: 'nightly' }),
  })
  const items = template.find(item => item.label === 'Window')?.submenu ?? []
  for (const id of ids) {
    const entry = contracts.getShortcut(id)!, item = items.find(item => item.label === entry.label)
    assert.equal(item?.accelerator, contracts.getDefaultShortcutAccelerator(id, 'darwin'))
    item?.click?.()
  }
  assert.deepEqual(invoked, ids)
  const main = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  assert.match(main, /registerBrowserShortcuts\(\{\s*mainHandlers:\s*\{[\s\S]*?\.\.\.createProfileSpaceShortcutHandlers\(/)
})
