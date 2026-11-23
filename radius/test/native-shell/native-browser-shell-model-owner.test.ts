import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import type { NativeBrowserShellState } from '../../src/shared/native-shell/contracts'
import * as contextMenu from '../../src/main/features/native-shell/native-context-menu-response'
import * as omnibar from '../../src/main/features/navigation/omnibar-native-payload'
import * as intents from '../../src/shared/native-shell/intents'
import * as sanitize from '../../src/shared/native-shell/sanitize'

const source = readFileSync(new URL('../../src/main/features/native-shell/native-browser-shell-bridge.ts', import.meta.url), 'utf8')
const executable = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
function bridge(nativeModule: Record<string, unknown> | null) {
  const exports = {} as typeof import('../../src/main/features/native-shell/native-browser-shell-bridge')
  const dependencies: Record<string, unknown> = {
    '@main/lib/native/load-native-module': { loadNativeModule: () => nativeModule },
    './native-context-menu-response': contextMenu,
    '@main/features/navigation/omnibar-native-payload': omnibar,
    '@shared/native-shell/intents': intents,
    '@shared/native-shell/sanitize': sanitize,
  }
  vm.runInNewContext(executable, { exports, console, require: (name: string) => {
    assert(name in dependencies, `Unexpected dependency ${name}`)
    return dependencies[name]
  } })
  return exports.getNativeBrowserShellBridge()
}
const state = { shellId: 'model-owner', tabs: [] } as NativeBrowserShellState

test('native creation receives distinct physical presentation and logical model handles', () => {
  const calls: unknown[][] = []
  const native = bridge({ showNativeBrowserShellWithModelOwner: (...args: unknown[]) => { calls.push(args); return true } })
  const physical = Buffer.alloc(8, 1), logical = Buffer.alloc(8, 2)
  assert.equal(native.isAvailable(), true)
  assert.equal(native.show(state.shellId, physical, state, () => {}, () => {}, undefined, logical), true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][1], physical)
  assert.equal(calls[0][2], logical)
  assert.equal(calls[0][3], JSON.stringify(state))
  assert.equal(typeof calls[0][4], 'function')
  assert.equal(typeof calls[0][5], 'function')
})

test('a single-window caller explicitly binds the same handle for both roles', () => {
  const calls: unknown[][] = []
  const native = bridge({ showNativeBrowserShellWithModelOwner: (...args: unknown[]) => { calls.push(args); return true } })
  const physical = Buffer.alloc(8, 3)
  assert.equal(native.show(state.shellId, physical, state, () => {}, () => {}), true)
  assert.equal(calls[0][1], physical)
  assert.equal(calls[0][2], physical)
})

test('stale addons cannot silently ignore a logical model owner', () => {
  let legacyCalls = 0
  const native = bridge({ showNativeBrowserShell: () => { legacyCalls++; return true } })
  assert.equal(native.isAvailable(), false)
  assert.equal(native.show(state.shellId, Buffer.alloc(8, 1), state, () => {}, () => {}, undefined, Buffer.alloc(8, 2)), false)
  assert.equal(legacyCalls, 0)
})

test('unavailable native addon fails closed', () => {
  const native = bridge(null)
  assert.equal(native.isAvailable(), false)
  assert.equal(native.show(state.shellId, Buffer.alloc(8), state, () => {}, () => {}), false)
})
