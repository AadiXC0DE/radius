import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import type { BrowserWindow } from 'electron'
import { AppQuitLifecycle, observeWindowQuitCancellation } from '../../src/main/windows/app-quit-lifecycle'
import { registerWindowCloseDeferral, windowCloseDeferral } from '../../src/main/windows/window-close-deferral'
import { observeWindowSessionRetention, retainWindowSessionsDuringClose } from '../../src/main/windows/window-close-session-retention'

const tick = async () => {
  await new Promise<void>(resolve => setImmediate(resolve))
  await new Promise<void>(resolve => setImmediate(resolve))
}
const event = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true } })
function deferred() {
  let resolve!: (accepted: boolean) => void
  let reject!: (error: Error) => void
  const promise = new Promise<boolean>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function fixture() {
  let requested = false, cancelled = 0, preparations = 0, destroyed = false
  const window = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(), isDestroyed: () => destroyed,
  })
  const lifecycle = new AppQuitLifecycle({
    requested: () => { requested = true }, cancelled: () => { requested = false; cancelled++ },
    prepare: async () => { preparations++ }, cleanup: async () => {}, requestQuit() {},
    failed: error => { throw error },
  })
  const cancel = () => { lifecycle.cancel() }
  observeWindowQuitCancellation(window as unknown as BrowserWindow, cancel,
    () => lifecycle.guardCurrentAttempt(cancel))
  return { window, lifecycle,
    state: () => ({ phase: lifecycle.phase, requested, cancelled, preparations }),
    begin: async () => { lifecycle.beforeQuit(event()); await tick() },
    close: (completion: Promise<boolean>) => {
      const e = event()
      window.emit('close', e)
      // The owner is later in the listener order; classification must happen
      // after dispatch, not when the observer first receives the event.
      registerWindowCloseDeferral(e, completion)
      e.preventDefault()
      return e
    },
    destroy: () => { destroyed = true; window.emit('closed') },
  }
}

test('pending coordinator deferral preserves voting and successful completion does not cancel', async () => {
  const f = fixture(), close = deferred()
  await f.begin(); f.close(close.promise); await tick()
  assert.deepEqual(f.state(), { phase: 'voting', requested: true, cancelled: 0, preparations: 1 })
  close.resolve(true); await tick()
  assert.equal(f.state().cancelled, 0)
})

for (const rejected of [false, true]) test(`coordinator ${rejected ? 'rejection' : 'false'} cancels and retry prepares again`, async () => {
  const f = fixture(), close = deferred()
  await f.begin(); f.close(close.promise); await tick()
  if (rejected) close.reject(new Error('coordinator failed')); else close.resolve(false)
  await tick()
  assert.deepEqual(f.state(), { phase: 'idle', requested: false, cancelled: 1, preparations: 1 })
  await f.begin()
  assert.deepEqual(f.state(), { phase: 'voting', requested: true, cancelled: 1, preparations: 2 })
})

for (const native of [false, true]) test(`genuine ${native ? 'native guest' : 'will-prevent-unload'} veto during pending deferral cancels immediately`, async () => {
  const f = fixture(), close = deferred()
  await f.begin(); f.close(close.promise); await tick()
  if (native) f.window.emit('browser-window-close-cancelled')
  else f.window.webContents.emit('will-prevent-unload', event())
  await tick()
  assert.equal(f.state().phase, 'idle')
  await f.begin()
  close.resolve(false); await tick()
  assert.equal(f.state().phase, 'voting', 'Old completion cannot cancel the new attempt')
  assert.equal(f.state().cancelled, 1)
})

test('allowed will-prevent-unload is not cancellation during deferral', async () => {
  const f = fixture(), close = deferred()
  await f.begin(); f.close(close.promise)
  const e = event(); f.window.webContents.emit('will-prevent-unload', e); e.preventDefault()
  await tick(); close.resolve(true); await tick()
  assert.equal(f.state().cancelled, 0)
})

for (const rejected of [false, true]) test(`another window cancels old attempt; late ${rejected ? 'rejection' : 'false'} cannot cancel retry`, async () => {
  const f = fixture(), close = deferred()
  const other = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(), isDestroyed: () => false,
  })
  observeWindowQuitCancellation(other as unknown as BrowserWindow, () => { f.lifecycle.cancel() })
  await f.begin(); f.close(close.promise); await tick()
  other.emit('browser-window-close-cancelled'); await tick()
  assert.equal(f.state().phase, 'idle')
  await f.begin()
  if (rejected) close.reject(new Error('obsolete coordinator')); else close.resolve(false)
  await tick()
  assert.deepEqual(f.state(), { phase: 'voting', requested: true, cancelled: 1, preparations: 2 })
})

test('an unmarked prevented close on the same window remains a real cancellation', async () => {
  const f = fixture(), close = deferred()
  await f.begin(); f.close(close.promise); await tick()
  const e = event(); f.window.emit('close', e); e.preventDefault(); await tick()
  assert.equal(f.state().cancelled, 1)
  close.resolve(true); await tick()
  assert.equal(f.state().cancelled, 1)
})

test('duplicate events sharing a coordinator promise cancel an attempt only once', async () => {
  const f = fixture(), close = deferred()
  await f.begin(); f.close(close.promise); f.close(close.promise); await tick()
  close.resolve(false); await tick()
  assert.equal(f.state().cancelled, 1)
})

test('destroyed window releases listeners and late failure cannot cancel another window quit', async () => {
  const f = fixture(), close = deferred()
  await f.begin(); f.close(close.promise); await tick(); f.destroy()
  close.reject(new Error('late failure')); await tick()
  assert.equal(f.state().cancelled, 0)
  assert.equal(f.window.listenerCount('close'), 0)
  assert.equal(f.window.listenerCount('browser-window-close-cancelled'), 0)
})

test('exact event mapping retains the original owner and never marks a sibling event', async () => {
  const e = event(), first = Promise.resolve(true), second = Promise.resolve(false)
  registerWindowCloseDeferral(e, first); registerWindowCloseDeferral(e, second)
  assert.equal(windowCloseDeferral(e), first)
  assert.equal(windowCloseDeferral(event()), undefined)
  assert.equal(await windowCloseDeferral(e), true)
})

test('actual coordinator marks only the event it intercepts, retaining its boolean result', async () => {
  const source = readFileSync(new URL('../../src/main/features/profiles/window-manager/profile-space-presentation.ts', import.meta.url), 'utf8')
  const tree = ts.createSourceFile('presentation.ts', source, ts.ScriptTarget.Latest, true)
  const fn = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'installProfileSurfaceCloseHandler')
  assert(fn)
  const close = deferred(), errors: Error[] = []
  let intercepted = 0
  const context = vm.createContext({ registerWindowCloseDeferral,
    retainWindowSessionsDuringClose: () => assert.fail('Ordinary close must not retain quit intent'),
    presentation: { isUncoordinatedBackingClose: () => false, isNeutralHost: () => true, interceptClose: () => { intercepted++; return true }, members: () => [], close: () => close.promise },
  })
  vm.runInContext(ts.transpileModule(fn.getText(tree).replace(/^export /, ''), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, context)
  const window = new EventEmitter()
  context.installProfileSurfaceCloseHandler(window, () => false, () => false, (error: Error) => errors.push(error))
  const prevented = event(); prevented.preventDefault(); window.emit('close', prevented)
  assert.equal(intercepted, 0)
  assert.equal(windowCloseDeferral(prevented), undefined)
  const owned = event(); window.emit('close', owned)
  assert(owned.defaultPrevented)
  assert.equal(windowCloseDeferral(owned), close.promise)
  const failure = new Error('close failed'); close.reject(failure)
  await tick(); assert.deepEqual(errors, [failure])
})

test('integrated neutral-host quit retains member sessions and registers the same event deferral', async () => {
  const source = readFileSync(new URL('../../src/main/features/profiles/window-manager/profile-space-presentation.ts', import.meta.url), 'utf8')
  const tree = ts.createSourceFile('presentation.ts', source, ts.ScriptTarget.Latest, true)
  const fn = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'installProfileSurfaceCloseHandler')
  assert(fn)
  const makeWindow = () => Object.assign(new EventEmitter(), { webContents: new EventEmitter() }) as unknown as BrowserWindow
  const host = makeWindow(), member = makeWindow(), close = deferred()
  const hostRetains = observeWindowSessionRetention(host, () => false)
  const memberRetains = observeWindowSessionRetention(member, () => false)
  const context = vm.createContext({ registerWindowCloseDeferral, retainWindowSessionsDuringClose,
    presentation: { isUncoordinatedBackingClose: () => false, isNeutralHost: () => true, interceptClose: () => true, members: () => [member], close: () => close.promise },
  })
  vm.runInContext(ts.transpileModule(fn.getText(tree).replace(/^export /, ''), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, context)
  context.installProfileSurfaceCloseHandler(host, () => false, () => true, assert.fail)
  const owned = event(); host.emit('close', owned)
  assert(owned.defaultPrevented)
  assert.equal(windowCloseDeferral(owned), close.promise)
  assert.equal(windowCloseDeferral(event()), undefined)
  assert(hostRetains() && memberRetains())
  close.resolve(false); await tick()
  assert.equal(hostRetains(), false); assert.equal(memberRetains(), false)
})
