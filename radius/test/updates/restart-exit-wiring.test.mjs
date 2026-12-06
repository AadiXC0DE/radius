import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
const tree = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
const callbacks = {}
function visit(node) {
  if (ts.isNewExpression(node) && node.expression.getText(tree) === 'UpdateRestartExitGuard') {
    for (const property of node.arguments[0].properties) {
      if (property.name?.getText(tree) === 'verificationFailed') callbacks.verificationFailed = property.initializer
    }
  }
  if (ts.isCallExpression(node)) {
    const name = node.expression.getText(tree)
    if (name === 'setupBrowserShellAutoUpdater') {
      for (const property of node.arguments[0].properties) {
        if (property.name?.getText(tree) === 'beforeInstall') callbacks.prepare = property.initializer
        if (property.name?.getText(tree) === 'cancelInstall') callbacks.cancel = property.initializer
      }
    }
    if (name === 'app.on' && node.arguments[0]?.text === 'before-quit'
      && node.arguments[1]?.getText(tree).includes('globalRestart')) callbacks.beforeQuit = node.arguments[1]
    if (name === 'nativeAutoUpdater.on' && node.arguments[0]?.text === 'before-quit-for-update') callbacks.handoff = node.arguments[1]
  }
  ts.forEachChild(node, visit)
}
visit(tree)

function fixture({ accepted = true, platform = 'darwin', packaged = true } = {}) {
  const calls = [], signal = new AbortController().signal
  const context = vm.createContext({
    prepareGlobalRestart: async (save, version) => {
      calls.push(['warning', version]); if (accepted) await save(signal); return accepted
    },
    prepareUpdateRestartBrowserRestore: async (version, s) => { assert.equal(s, signal); calls.push(['save', version]) },
    process: { platform }, app: { isPackaged: packaged },
    console: { warn: () => calls.push(['verification-error']) },
    cancelBrowserShellUpdateRestart: () => calls.push(['cancel-sdk-attempt']),
    updateRestartExitGuard: { arm: async version => { calls.push(['arm', version]) },
      disarm: () => calls.push(['disarm']), beforeQuit: event => { event.preventDefault(); return true },
      noteNativeHandoff: () => calls.push(['handoff-intent']) },
    globalRestart: { active: true, committing: true, fail: () => calls.push(['release-modal']) },
    recordUpdateRestartReadiness: () => {}, clearUpdateRestartRestoreIntent: () => calls.push(['clear-intent']),
    appQuitLifecycle: { get phase() { assert.fail('blocked staging quit must not reach ordinary quit lifecycle') } },
  })
  const functions = Object.fromEntries(Object.entries(callbacks).map(([key, callback]) => {
    const executable = ts.transpileModule(`(${callback.getText(tree)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText
    return [key, vm.runInContext(executable, context)]
  }))
  assert.deepEqual(Object.keys(functions).sort(), ['beforeQuit', 'cancel', 'handoff', 'prepare', 'verificationFailed'])
  return { ...functions, context, calls }
}

test('production update setup arms the exit proof only after affirmative warning and workspace save', async () => {
  const f = fixture()
  assert.equal(await f.prepare('v2'), true)
  assert.deepEqual(f.calls, [['warning', 'v2'], ['save', 'v2'], ['arm', 'v2']])
  f.handoff()
  assert.deepEqual(f.calls.at(-1), ['handoff-intent'])
  let prevented = false
  f.beforeQuit({ preventDefault() { prevented = true } })
  assert.equal(prevented, true)
  f.cancel()
  assert.deepEqual(f.calls.slice(-3), [['disarm'], ['clear-intent'], ['release-modal']])
})

test('Cancel cannot arm a force-exit attempt', async () => {
  const f = fixture({ accepted: false })
  assert.equal(await f.prepare('v2'), false)
  assert.deepEqual(f.calls, [['warning', 'v2']])
})

test('production verification timeout reports and cancels through SDK, without requesting quit', () => {
  const f = fixture()
  f.verificationFailed()
  assert.deepEqual(f.calls, [['verification-error'], ['cancel-sdk-attempt']])
})

for (const options of [{ platform: 'linux' }, { packaged: false }]) test(`ShipIt proof is packaged-macOS only: ${JSON.stringify(options)}`, async () => {
  const f = fixture(options)
  assert.equal(await f.prepare('v2'), true)
  assert.deepEqual(f.calls, [['warning', 'v2'], ['save', 'v2']])
})
