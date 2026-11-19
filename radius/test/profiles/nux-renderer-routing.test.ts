import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

// Execute the actual selector/IPC callback without booting the application.
// This catches regressions in either route rather than testing a duplicate.
const bridge = ts.createSourceFile('bridge.ts', readFileSync(new URL(
  '../../src/main/lib/content-fetch/ipc-bridge.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true)
const selector = bridge.statements.find(node => ts.isFunctionDeclaration(node)
  && node.name?.text === 'pickRendererWebContents')
assert.ok(selector)
const selectorSource = selector.getText(bridge)
const main = ts.createSourceFile('main.ts', readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8'),
  ts.ScriptTarget.Latest, true)
let focusHandler: ts.Node | undefined
function findHandler(node: ts.Node): void {
  if (ts.isCallExpression(node) && node.expression.getText(main) === 'ipcMain.handle'
    && node.arguments[0]?.getText(main) === 'BROWSER_SHELL_FOCUS_HOST_CHANNEL') focusHandler = node.arguments[1]
  ts.forEachChild(node, findHandler)
}
findHandler(main)
assert.ok(focusHandler)
const focusHandlerSource = focusHandler.getText(main)

function compile(source: string, context: Record<string, unknown>): void {
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, context)
}

function fixture() {
  const makeWindow = (id: number) => ({ id, destroyed: false, focused: false,
    isDestroyed() { return this.destroyed }, isFocused() { return this.focused },
    webContents: { destroyed: false, focusCalls: 0,
      isDestroyed() { return this.destroyed }, focus() { this.focusCalls++ } },
  })
  const host = makeWindow(1), selected = makeWindow(2), inactive = makeWindow(3), standalone = makeWindow(4), settings = makeWindow(5)
  const windows = [host, selected, inactive, standalone, settings]
  let focused: typeof host | null = host
  let active = selected
  let owner: typeof host | null = selected
  const activeWindow = (window: typeof host) => [host, selected, inactive].includes(window) ? active : window
  const exports = {} as { pick: () => typeof selected.webContents | null; focus: (event: { sender: typeof selected.webContents }) => boolean }
  compile(`${selectorSource}\nexports.pick = pickRendererWebContents`, {
    exports, BrowserWindow: { getFocusedWindow: () => focused, getAllWindows: () => windows },
    browserShellWindowForWindow: (window: typeof host | null) =>
      !window || window.destroyed || window === settings ? null : activeWindow(window),
  })
  compile(`exports.focus = ${focusHandlerSource}`, {
    exports, BrowserWindow: { fromWebContents: () => owner },
    activeProfileSpaceWindow: activeWindow,
    profileSpaceHost: (window: typeof host) => [selected, inactive].includes(window) ? host : window,
  })
  return { host, selected, inactive, standalone, settings, windows,
    pick: exports.pick, focus: () => exports.focus({ sender: (owner ?? selected).webContents }),
    focused: (window: typeof host | null) => { focused = window },
    owner: (window: typeof host | null) => { owner = window },
    select: (window: typeof host) => { active = window },
  }
}

test('background extraction resolves the host-first enumeration to its selected renderer', () => {
  const h = fixture(); h.focused(null)
  assert.equal(h.pick(), h.selected.webContents)
  assert.notEqual(h.pick(), h.host.webContents)
  h.select(h.inactive)
  assert.equal(h.pick(), h.inactive.webContents)
})

test('focused extraction resolves the selected renderer and preserves standalone priority', () => {
  const h = fixture()
  assert.equal(h.pick(), h.selected.webContents)
  h.focused(h.standalone)
  assert.equal(h.pick(), h.standalone.webContents)
})

test('extraction skips settings, destroyed runtimes and destroyed renderer contents', () => {
  const h = fixture(); h.focused(h.settings)
  h.windows.unshift(h.settings)
  h.selected.destroyed = true
  assert.equal(h.pick(), h.standalone.webContents)
  h.selected.destroyed = false; h.selected.webContents.destroyed = true
  assert.equal(h.pick(), h.standalone.webContents)
  h.standalone.destroyed = true
  assert.equal(h.pick(), null)
})

test('selected hidden runtime can focus its composer while the visible host is focused', () => {
  const h = fixture(); h.host.focused = true
  assert.equal(h.selected.focused, false)
  assert.equal(h.focus(), true)
  assert.equal(h.selected.webContents.focusCalls, 1)
  assert.equal(h.host.webContents.focusCalls, 0)
})

test('inactive profile cannot steal focus from the selected profile', () => {
  const h = fixture(); h.host.focused = true; h.owner(h.inactive)
  assert.equal(h.focus(), false)
  assert.equal(h.inactive.webContents.focusCalls, 0)
  h.select(h.inactive)
  assert.equal(h.focus(), true)
})

test('composer requests cannot activate an unfocused host or background app', () => {
  const h = fixture(); h.selected.focused = true
  assert.equal(h.focus(), false)
  assert.equal(h.selected.webContents.focusCalls, 0)
})

test('destroyed sender, runtime, host and missing owner reject composer focus', () => {
  for (const destroyed of ['sender', 'runtime', 'host', 'owner']) {
    const h = fixture(); h.host.focused = true
    if (destroyed === 'sender') h.selected.webContents.destroyed = true
    if (destroyed === 'runtime') h.selected.destroyed = true
    if (destroyed === 'host') h.host.destroyed = true
    if (destroyed === 'owner') h.owner(null)
    assert.equal(h.focus(), false, destroyed)
    assert.equal(h.selected.webContents.focusCalls, 0)
  }
})

test('ordinary standalone browser windows keep their focused-composer behavior', () => {
  const h = fixture(); h.owner(h.standalone)
  assert.equal(h.focus(), false)
  h.standalone.focused = true
  assert.equal(h.focus(), true)
  assert.equal(h.standalone.webContents.focusCalls, 1)
})
