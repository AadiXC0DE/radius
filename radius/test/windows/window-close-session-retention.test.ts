import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import type { BrowserWindow } from 'electron'
import { observeWindowSessionRetention, retainWindowSessionsDuringClose } from '../../src/main/windows/window-close-session-retention'

const tick = () => new Promise<void>(resolve => setImmediate(resolve))
const event = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true } })
function deferred() {
  let resolve!: (value: boolean) => void, reject!: (error: Error) => void
  const promise = new Promise<boolean>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function fixture() {
  let quitting = false
  const window = Object.assign(new EventEmitter(), { webContents: new EventEmitter() }) as unknown as BrowserWindow
  const retains = observeWindowSessionRetention(window, () => quitting)
  return { window, retains, quit: () => { quitting = true }, cancelQuit: () => { quitting = false } }
}

test('preparation and cancellation without a close never acquire an exemption', () => {
  const f = fixture()
  f.quit(); f.cancelQuit()
  assert.equal(f.retains(), false)
  f.window.emit('close', event())
  f.window.emit('closed')
  assert.equal(f.retains(), false)
})

for (const kind of ['native', 'shell', 'prevented-close'] as const) {
  test(`${kind} veto releases only this close; later ordinary close removes normally`, async () => {
    const f = fixture()
    f.quit()
    const close = event()
    f.window.emit('close', close)
    if (kind === 'native') f.window.emit('browser-window-close-cancelled')
    if (kind === 'shell') f.window.webContents.emit('will-prevent-unload', event())
    if (kind === 'prevented-close') close.preventDefault()
    f.cancelQuit()
    await tick()
    assert.equal(f.retains(), false)
    f.window.emit('close', event())
    f.window.emit('closed')
    assert.equal(f.retains(), false)
  })
}

test('accepted unload, another-window veto and duplicate close retain the pending quit intent', async () => {
  const f = fixture()
  f.quit(); f.window.emit('close', event())
  const unload = event()
  f.window.webContents.emit('will-prevent-unload', unload)
  unload.preventDefault()
  f.cancelQuit()
  f.window.emit('close', event())
  await tick()
  assert.equal(f.retains(), true)
  f.window.emit('closed')
  assert.equal(f.retains(), true, 'Closed callback order must not lose retention')
  assert.equal(f.window.listenerCount('close'), 0)
  assert.equal(f.window.listenerCount('browser-window-close-cancelled'), 0)
  assert.equal(f.window.webContents.listenerCount('will-prevent-unload'), 0)
})

test('an old prevented close cannot clear a new close in the same turn', async () => {
  const f = fixture()
  f.quit()
  const first = event()
  f.window.emit('close', first); first.preventDefault()
  f.window.emit('close', event())
  await tick()
  assert.equal(f.retains(), true)
})

test('preventing a duplicate preserves the original native close after another window cancels quit', async () => {
  const f = fixture()
  f.quit(); f.window.emit('close', event()); f.cancelQuit()
  const duplicate = event()
  f.window.emit('close', duplicate); duplicate.preventDefault()
  await tick()
  assert.equal(f.retains(), true)
  f.window.emit('closed')
  assert.equal(f.retains(), true)
})

test('preventing every duplicate leaves no pending retention', async () => {
  const f = fixture()
  f.quit()
  for (let i = 0; i < 3; i++) {
    const close = event(); f.window.emit('close', close); close.preventDefault()
  }
  f.cancelQuit(); await tick()
  assert.equal(f.retains(), false)
  f.window.emit('close', event()); f.window.emit('closed')
  assert.equal(f.retains(), false)
})

for (const kind of ['native', 'shell'] as const) test(`${kind} veto clears all current duplicate-close tokens`, async () => {
  const f = fixture()
  f.quit(); f.window.emit('close', event()); f.window.emit('close', event())
  if (kind === 'native') f.window.emit('browser-window-close-cancelled')
  else f.window.webContents.emit('will-prevent-unload', event())
  f.cancelQuit(); await tick()
  assert.equal(f.retains(), false)
})

test('an old shell-veto microtask cannot clear a new quit close', async () => {
  const f = fixture()
  f.quit(); f.window.emit('close', event())
  f.window.webContents.emit('will-prevent-unload', event())
  f.window.emit('browser-window-close-cancelled')
  f.cancelQuit(); f.quit(); f.window.emit('close', event())
  await tick()
  assert.equal(f.retains(), true)
})

test('observation is deduplicated without changing the registered predicate', () => {
  const f = fixture()
  assert.equal(observeWindowSessionRetention(f.window, () => assert.fail()), f.retains)
  assert.equal(f.window.listenerCount('close'), 1)
  f.quit(); f.window.emit('close', event())
  assert.equal(f.retains(), true)
})

for (const settlement of ['accepted', 'veto', 'throw'] as const) {
  test(`coordinator ${settlement} releases never-closed survivors, not a new overlapping operation`, async () => {
    const f = fixture(), old = deferred(), newer = deferred()
    retainWindowSessionsDuringClose([f.window], old.promise)
    retainWindowSessionsDuringClose([f.window], newer.promise)
    if (settlement === 'throw') old.reject(new Error('coordinator failed'))
    else old.resolve(settlement === 'accepted')
    await tick()
    assert.equal(f.retains(), true)
    newer.resolve(false)
    await tick()
    assert.equal(f.retains(), false)
    f.window.emit('close', event()); f.window.emit('closed')
    assert.equal(f.retains(), false)
  })
}

test('coordinator settlement does not clear a member native close still in flight', async () => {
  const f = fixture(), operation = deferred()
  retainWindowSessionsDuringClose([f.window], operation.promise)
  f.quit(); f.window.emit('close', event()); f.cancelQuit()
  operation.resolve(false)
  await tick()
  assert.equal(f.retains(), true)
  f.window.emit('closed')
  assert.equal(f.retains(), true)
})

for (const kind of ['native', 'shell'] as const) test(`coordinator member ${kind} veto then ordinary close after settlement has no exemption`, async () => {
  const f = fixture(), operation = deferred()
  retainWindowSessionsDuringClose([f.window], operation.promise)
  f.quit(); f.window.emit('close', event())
  if (kind === 'native') f.window.emit('browser-window-close-cancelled')
  else f.window.webContents.emit('will-prevent-unload', event())
  f.cancelQuit()
  operation.resolve(false)
  await tick()
  assert.equal(f.retains(), false)
  f.window.emit('close', event()); f.window.emit('closed')
  assert.equal(f.retains(), false)
})

for (const order of ['before', 'after'] as const) test(`session cleanup reads retained intent ${order} the retention closed listener`, () => {
  const window = Object.assign(new EventEmitter(), { webContents: new EventEmitter() }) as unknown as BrowserWindow
  let observed = false
  let retains = () => false
  if (order === 'before') window.on('closed', () => { observed = retains() })
  retains = observeWindowSessionRetention(window, () => true)
  if (order === 'after') window.on('closed', () => { observed = retains() })
  window.emit('close', event()); window.emit('closed')
  assert.equal(observed, true)
})

// Exercise the actual production routing function, not a copied condition.
const source = readFileSync(new URL('../../src/main/features/profiles/window-manager/profile-space-presentation.ts', import.meta.url), 'utf8')
const tree = ts.createSourceFile('presentation.ts', source, ts.ScriptTarget.Latest, true)
const handler = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'installProfileSurfaceCloseHandler')
assert(handler)
const executable = ts.transpileModule(handler.getText(tree).replace(/^export /, ''), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText

const mainSource = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
const mainTree = ts.createSourceFile('main.ts', mainSource, ts.ScriptTarget.Latest, true)
const installerCalls: ts.CallExpression[] = []
function collectInstallerCalls(node: ts.Node) {
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)
    && node.expression.text === 'installProfileSurfaceCloseHandler') installerCalls.push(node)
  ts.forEachChild(node, collectInstallerCalls)
}
collectInstallerCalls(mainTree)
assert.equal(installerCalls.length, 3, 'Cover onboarding, managed-window and ordinary-host callers')

for (const [index, call] of installerCalls.entries()) {
  for (const intent of ['ordinary', 'quit', 'update'] as const) {
    test(`actual close-handler caller ${index + 1} independently captures ${intent} intent`, async () => {
      const host = fixture(), first = fixture(), later = fixture(), operation = deferred()
      const context = vm.createContext({
        host: host.window, createdWindow: host.window, console: { error: assert.fail },
        appQuitRequested: intent === 'quit', updateRestartWindowCloseGuarded: intent === 'update',
        presentation: { isUncoordinatedBackingClose: () => false, isNeutralHost: () => true, interceptClose: () => true,
          members: () => [first.window, later.window], close: () => operation.promise },
        retainWindowSessionsDuringClose,
        registerWindowCloseDeferral() {},
      })
      vm.runInContext(executable, context)
      vm.runInContext(ts.transpileModule(call.getText(mainTree), {
        compilerOptions: { target: ts.ScriptTarget.ES2022 },
      }).outputText, context)
      host.window.emit('close', event())
      const expected = intent !== 'ordinary'
      assert.equal(first.retains(), expected)
      // Another window cancels quit before the coordinator reaches this member.
      context.appQuitRequested = false
      context.updateRestartWindowCloseGuarded = false
      later.window.emit('close', event()); later.window.emit('closed')
      assert.equal(later.retains(), expected)
      operation.resolve(false)
      await tick()
      assert.equal(first.retains(), false, 'Unclosed survivors lose only this operation scope')
      first.window.emit('close', event()); first.window.emit('closed')
      assert.equal(first.retains(), false, 'Later ordinary close must remove its session')
    })
  }
}

for (const quitting of [false, true]) {
  test(`production neutral-host coordinator captures ${quitting ? 'quit' : 'ordinary'} intent before asynchronous member closes`, async () => {
    const host = fixture(), first = fixture(), later = fixture(), operation = deferred()
    let requests = 0
    const context = vm.createContext({
      presentation: { isUncoordinatedBackingClose: () => false, isNeutralHost: () => true, interceptClose: () => true,
        members: () => [first.window, later.window], close: () => { requests++; return operation.promise } },
      retainWindowSessionsDuringClose,
      // Available when this test is integrated with the separate deferral fix.
      registerWindowCloseDeferral() {},
    })
    vm.runInContext(executable, context)
    context.installProfileSurfaceCloseHandler(host.window, () => !quitting, () => quitting, assert.fail)
    host.window.emit('close', event())
    assert.equal(requests, 1)
    assert.equal(first.retains(), quitting)
    // Simulate another window's real veto before this coordinator reaches later.
    first.cancelQuit(); later.cancelQuit()
    first.window.emit('close', event()); first.window.emit('closed')
    later.window.emit('close', event()); later.window.emit('closed')
    assert.equal(first.retains(), quitting)
    assert.equal(later.retains(), quitting)
    operation.resolve(true)
    await tick()
    assert.equal(host.retains(), false, 'An unclosed host is not permanently exempt')
  })
}

test('a pre-prevented host close acquires no coordinator retention', () => {
  const host = fixture(), member = fixture()
  const context = vm.createContext({ presentation: { isUncoordinatedBackingClose: () => false, isNeutralHost: () => true,
    interceptClose: () => assert.fail(), members: () => [member.window], close: () => assert.fail() },
  retainWindowSessionsDuringClose })
  vm.runInContext(executable, context)
  context.installProfileSurfaceCloseHandler(host.window, () => false, () => true, assert.fail)
  const close = event(); close.preventDefault(); host.window.emit('close', close)
  assert.equal(member.retains(), false)
})
