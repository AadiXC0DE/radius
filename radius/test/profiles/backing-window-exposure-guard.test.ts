import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import type { BackingWindowExposure } from '../../src/main/features/profiles/window-manager/profile-space-presentation'

const source = readFileSync(new URL('../../src/main/features/profiles/window-manager/profile-space-presentation.ts', import.meta.url), 'utf8')
const tree = ts.createSourceFile('presentation.ts', source, ts.ScriptTarget.Latest, true)
const declaration = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'installBackingWindowExposureGuard')
assert(declaration)
const code = ts.transpileModule(declaration.getText(tree), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText

function fixture() {
  const state = { visible: true, focused: false, hostDestroyed: false, rendererDestroyed: false, rendererThrows: false, hides: 0, focuses: 0 }
  const reports: BackingWindowExposure[] = [], errors: unknown[] = []
  const window = Object.assign(new EventEmitter(), {
    id: 12, isVisible: () => state.visible, isFocused: () => state.focused,
    hide: () => { state.hides++; state.visible = false },
    webContents: { id: 13, isDestroyed: () => state.rendererDestroyed, getOSProcessId: () => {
      assert.equal(state.hides, 1, 'recovery must precede diagnostic queries')
      if (state.rendererThrows) throw new Error('renderer exited')
      return 456
    } },
  })
  const host = { id: 10, isDestroyed: () => state.hostDestroyed, isVisible: () => true, isFocused: () => true,
    focus: () => { state.focuses++ } }
  const exports: { installBackingWindowExposureGuard?: (window: unknown, exposed: (e: BackingWindowExposure) => void, error: (e: unknown) => void) => void } = {}
  vm.runInNewContext(code, { exports, process: { pid: 123 },
    presentation: { backing: () => ({ host, active: true, closing: false, msSincePresented: 653 }) } })
  exports.installBackingWindowExposureGuard!(window, event => reports.push(event), error => errors.push(error))
  return { window, state, reports, errors }
}

test('recovery records pre-hide physical visibility and process ownership without closing the Space', () => {
  const f = fixture(); f.window.emit('show')
  assert.equal(f.state.visible, false)
  assert.equal(f.state.hides, 1)
  assert.equal(f.state.focuses, 0)
  assert.deepEqual({ ...f.reports[0] }, { windowId: 12, hostWindowId: 10, webContentsId: 13,
    rendererPid: 456, mainPid: 123, visible: true, activeSource: true, focused: false,
    hostVisible: true, hostFocused: true, closing: false, msSincePresented: 653 })
})

test('late show notification remains distinguishable from a physically exposed window', () => {
  const f = fixture(); f.state.visible = false; f.window.emit('show')
  assert.equal(f.reports[0].visible, false)
})

test('renderer teardown cannot prevent hiding or reporting an exposed backing window', () => {
  for (const rendererThrows of [false, true]) {
    const f = fixture(); f.state.rendererThrows = rendererThrows; f.state.rendererDestroyed = !rendererThrows
    f.window.emit('show')
    assert.equal(f.state.hides, 1)
    assert.equal(f.reports[0].rendererPid, 0)
    assert.equal(f.errors.length, rendererThrows ? 1 : 0)
  }
})

test('recovery repairs stolen keyboard focus but never focuses a destroyed host', () => {
  const f = fixture(); f.state.focused = true; f.window.emit('show')
  assert.equal(f.state.focuses, 1)
  const retired = fixture(); retired.state.hostDestroyed = true; retired.window.emit('show')
  assert.equal(retired.state.hides + retired.state.focuses + retired.reports.length, 0)
})
