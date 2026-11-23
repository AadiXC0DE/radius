import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import type { BrowserWindow } from 'electron'
import { observeWindowQuitCancellation } from '../../src/main/windows/app-quit-lifecycle'
import { registerWindowCloseDeferral } from '../../src/main/windows/window-close-deferral'
import { retainWindowSessionsDuringClose } from '../../src/main/windows/window-close-session-retention'
import { UpdateRestartWindowClose } from '../../src/main/windows/update-restart-window-close'
import { StableProfileSpacePresentation } from '../../src/main/features/profiles/window-manager/stable-profile-space-presentation'
import { requestProfileWindowClose } from '../../src/main/features/profiles/window-manager/request-profile-window-close'

// Legacy nontransactional control for the host-only regressions below. The
// production all-window transaction wiring is covered in the release integration
// suite; it must never filter out backing members this way.
const updateRestartCloseTargets = <W>(windows: readonly W[], surfaceOf: (window: W) => W): W[] =>
  windows.filter(window => surfaceOf(window) === window)

const tick = async () => {
  for (let turn = 0; turn < 4; turn++) await new Promise<void>(resolve => setImmediate(resolve))
}

function plainWindows(count: number) {
  const closed: number[] = []
  const windows = Array.from({ length: count }, (_, index) => {
    let destroyed = false
    return { id: index + 1, isDestroyed: () => destroyed, close() { destroyed = true; closed.push(index + 1) } }
  })
  return { windows, closed }
}

test('an app with no windows is ready for the updater at once', async () => {
  const closer = new UpdateRestartWindowClose(() => [])
  assert.equal(await closer.closeAll(), true)
  assert.equal(closer.allClosed(), false, 'nothing was waiting for the last window')
})

test('closes every window newest first and waits for the last one', async () => {
  const { windows, closed } = plainWindows(3)
  const closer = new UpdateRestartWindowClose(() => windows)
  let result: boolean | undefined
  void closer.closeAll().then(value => { result = value })
  await tick()
  assert.deepEqual(closed, [3, 2, 1])
  assert.equal(result, undefined, 'closing is not the same as closed')
  assert.equal(closer.allClosed(), true, 'the restart owns this window-all-closed')
  await tick()
  assert.equal(result, true)
  assert.equal(closer.allClosed(), false, 'a later ordinary last-window close quits normally')
})

test('a cancelled restart reports false and releases window-all-closed', async () => {
  const { windows } = plainWindows(2)
  const closer = new UpdateRestartWindowClose(() => windows)
  const result = closer.closeAll()
  closer.cancelled()
  assert.equal(await result, false)
  assert.equal(closer.allClosed(), false)
  closer.cancelled()
})

test('a new close pass settles the one it replaces', async () => {
  // Still closing: a host that has deferred its close stays alive meanwhile.
  const windows = [{ isDestroyed: () => false, close() {} }]
  const closer = new UpdateRestartWindowClose(() => windows)
  const first = closer.closeAll()
  const second = closer.closeAll()
  assert.equal(await first, false)
  assert.equal(closer.allClosed(), true)
  assert.equal(await second, true)
})

/** The parts of Electron this flow depends on: close events that listeners can
 * prevent, page vetoes, window-all-closed, and the fork's updater rule that a
 * prevented close abandons a pending quitAndInstall (electron_api_auto_updater.cc,
 * OnWindowCloseCancelled). */
function electron() {
  const windows: FakeWindow[] = []
  const world = {
    windows,
    closeRequests: [] as number[],
    windowAllClosed: () => {},
    updater: { calls: 0, openWindowsWhenAsked: -1, pending: false, relaunches: false },
    create(id: number): FakeWindow {
      const window = new FakeWindow(id, world)
      windows.push(window)
      return window
    },
    closeCancelled() { world.updater.pending = false },
    closed(window: FakeWindow) {
      windows.splice(windows.indexOf(window), 1)
      if (windows.length) return
      if (world.updater.pending) { world.updater.pending = false; world.updater.relaunches = true }
      world.windowAllClosed()
    },
    quitAndInstall() {
      world.updater.calls++
      world.updater.openWindowsWhenAsked = windows.length
      if (!windows.length) { world.updater.relaunches = true; return }
      world.updater.pending = true
      for (const window of [...windows].reverse()) window.close()
    },
  }
  return world
}

class FakeWindow extends EventEmitter {
  readonly webContents = new EventEmitter()
  vetoesUnload = false
  /** Accepts the close, then reports neither closed nor cancelled. */
  stalls = false
  /** A page asks "leave?" once the close is accepted. Returns its answer, or
   * null when nobody was shown the question, which leaves the close pending. */
  asksBeforeUnload: (() => boolean | null) | null = null
  private closePending = false
  private destroyed = false
  constructor(readonly id: number, private readonly world: ReturnType<typeof electron>) { super() }
  isDestroyed(): boolean { return this.destroyed }
  setBrowserWindowPresentationHost(): boolean { return true }
  presentBrowserViewportSource(): boolean { return true }
  close(): void {
    if (this.destroyed) return
    const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true } }
    this.world.closeRequests.push(this.id)
    this.emit('close', event)
    if (event.defaultPrevented) { this.world.closeCancelled(); return }
    // The fork ignores a close while an earlier one is still undecided.
    if (this.closePending) return
    if (this.stalls) { this.closePending = true; return }
    if (this.asksBeforeUnload) {
      const leave = this.asksBeforeUnload()
      if (leave === null) { this.closePending = true; return }
      if (!leave) { this.world.closeCancelled(); this.emit('browser-window-close-cancelled'); return }
    }
    if (this.vetoesUnload) {
      this.world.closeCancelled()
      this.emit('browser-window-close-cancelled')
      return
    }
    this.destroyed = true
    this.emit('closed')
    this.world.closed(this)
  }
}

/** One Space surface as index.ts builds it since #1215: a neutral host that
 * owns no tabs, with the real close handler, deferral and veto observers. */
function spaceSurface(options: { askEveryWindow?: boolean; stallMs?: number } = {}) {
  const source = readFileSync(new URL('../../src/main/features/profiles/window-manager/profile-space-presentation.ts', import.meta.url), 'utf8')
  const executable = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const dependencies = {
    '../../../windows/window-close-session-retention': { retainWindowSessionsDuringClose },
    '../../../windows/window-close-deferral': { registerWindowCloseDeferral },
    './stable-profile-space-presentation': { StableProfileSpacePresentation },
    '../../../lib/keybindings/split-pane-shortcut-scope': { refreshSplitPaneShortcutScope: () => {} },
    './request-profile-window-close': { requestProfileWindowClose: (
      window: BrowserWindow, closeOptions: Parameters<typeof requestProfileWindowClose>[1],
    ) => requestProfileWindowClose(window, { ...closeOptions, stallMs: options.stallMs ?? 10_000 }) },
  }
  const presentation = {} as typeof import('../../src/main/features/profiles/window-manager/profile-space-presentation')
  vm.runInNewContext(executable, { exports: presentation, queueMicrotask,
    process: { platform: 'darwin', env: {} },
    require: (name: keyof typeof dependencies) => { assert(name in dependencies); return dependencies[name] },
  })
  const stalls: Array<{ windowId: number; hostWindowId: number; tabPrompts: number }> = []
  presentation.configureProfileSpacePresentation({ present: () => true, focus: () => {} }, {
    cancelSwitches: () => {}, ready: async () => {}, selected: () => {}, rehost: () => {},
    hide: () => {}, show: () => {}, reportError: assert.fail,
  }, { closeStalled: stall => { stalls.push(stall) } })

  const world = electron()
  const host = world.create(1), personal = world.create(2), work = world.create(3)
  const asWindow = (window: FakeWindow) => window as unknown as BrowserWindow
  presentation.createProfileSpaceSurface(asWindow(host), asWindow(personal))
  presentation.attachProfileSpacePresentation(asWindow(personal), asWindow(work))

  // Model the old host-only policy, without the .47 transaction, as a control.
  const closer = new UpdateRestartWindowClose(() => options.askEveryWindow ? world.windows
    : updateRestartCloseTargets(world.windows, window => presentation.profileSpaceHost(asWindow(window)) as unknown as FakeWindow))
  let quits = 0
  // index.ts: window-all-closed quits unless an update restart is waiting.
  world.windowAllClosed = () => { if (!closer.allClosed()) quits++ }
  // index.ts: the restart guard is armed, so nothing but a neutral host coordinates.
  presentation.installProfileSurfaceCloseHandler(asWindow(host), () => false, () => true, assert.fail)
  // index.ts: a real veto cancels the restart, which disarms the guard.
  for (const window of world.windows) observeWindowQuitCancellation(asWindow(window), () => closer.cancelled())
  /** javascript-dialogs.ts: the question is put over the window only when the
   * host has reached this Space window in its own close. */
  const canShowQuestion = (window: FakeWindow) => {
    const finish = presentation.presentProfileSpaceClosePrompt(asWindow(window))
    finish?.(true)
    return finish !== null
  }
  return { world, closer, host, personal, work, stalls, canShowQuestion, quits: () => quits }
}

test('asking the updater while a Space host is open loses the relaunch', async () => {
  const { world, quits } = spaceSurface()
  world.quitAndInstall()
  await tick()
  assert.equal(world.windows.length, 0, 'the host still closes after its runtimes')
  assert.equal(world.updater.relaunches, false, 'the deferred host close read as a veto')
  assert.equal(quits(), 1, 'so the app quit the ordinary way and nothing reopened it')
})

test('an update restart closes Space surfaces first and asks the updater once', async () => {
  const { world, closer, quits } = spaceSurface()
  assert.equal(await closer.closeAll(), true)
  assert.equal(world.windows.length, 0)
  assert.equal(quits(), 0, 'the last window must not start an ordinary quit')
  assert.equal(world.updater.calls, 0, 'closing windows is not the updater\'s job here')

  world.quitAndInstall()
  assert.deepEqual(world.updater, { calls: 1, openWindowsWhenAsked: 0, pending: false, relaunches: true })
})

test('a page that refuses to unload cancels the restart and keeps its windows', async () => {
  const { world, closer, host, personal, work, quits } = spaceSurface()
  personal.vetoesUnload = true
  assert.equal(await closer.closeAll(), false)
  await tick()
  assert.equal(host.isDestroyed(), false)
  assert.equal(personal.isDestroyed(), false)
  assert.equal(work.isDestroyed(), true, 'a runtime that agreed has already closed')
  assert.equal(world.updater.calls, 0, 'the updater is never asked after a veto')

  personal.vetoesUnload = false
  host.close()
  await tick()
  assert.equal(world.windows.length, 0)
  assert.equal(quits(), 1, 'closing the window later is an ordinary quit, not a resumed restart')
})

test('an update restart asks only the windows on screen, and each host closes its own Spaces', async () => {
  const { world, closer } = spaceSurface()
  const loose = world.create(4) // a window with no Space surface, such as a popup
  assert.equal(await closer.closeAll(), true)
  assert.equal(world.windows.length, 0)
  // Newest first: the loose window, then the host. The host defers, closes the
  // background Space, then the visible one, and only then itself.
  assert.deepEqual(world.closeRequests, [loose.id, 1, 3, 2, 1])
})

test('a page that asks before unloading is asked where the user can answer', async () => {
  // Before: every window was asked directly. The newest Space window started
  // unloading before its host had reached it, so its page's question could not
  // be put over the window. Nobody could answer it, and the restart was lost
  // (it used to wait forever; the stall limit below now ends the wait).
  const before = spaceSurface({ askEveryWindow: true, stallMs: 20 })
  const asked: boolean[] = []
  before.work.asksBeforeUnload = () => { const shown = before.canShowQuestion(before.work); asked.push(shown); return shown ? true : null }
  assert.equal(await before.closer.closeAll(), false)
  assert.deepEqual(asked, [false], 'asked while the host was hidden and had not allowed this window')
  assert.equal(before.work.isDestroyed(), false)
  assert.equal(before.world.updater.calls, 0)

  // Now: the host closes it, so the question is shown and "Leave" completes.
  const now = spaceSurface()
  const shown: boolean[] = []
  now.work.asksBeforeUnload = () => { const visible = now.canShowQuestion(now.work); shown.push(visible); return visible ? true : null }
  assert.equal(await now.closer.closeAll(), true)
  assert.deepEqual(shown, [true])
  assert.equal(now.world.windows.length, 0)
})

test('"Stay" on that question cancels the restart and keeps the window', async () => {
  const { closer, host, work, personal, canShowQuestion, world } = spaceSurface()
  work.asksBeforeUnload = () => canShowQuestion(work) ? false : null
  assert.equal(await closer.closeAll(), false)
  await tick()
  assert.equal(host.isDestroyed() || work.isDestroyed() || personal.isDestroyed(), false)
  assert.equal(world.updater.calls, 0)
})

test('a Space window that never finishes its close cancels the restart instead of hanging it', async () => {
  const { world, closer, host, personal, work, stalls, quits } = spaceSurface({ stallMs: 20 })
  personal.stalls = true
  assert.equal(await closer.closeAll(), false, 'the restart is told, so its button stops saying Restarting')
  await tick()
  assert.deepEqual(stalls.map(stall => [stall.windowId, stall.hostWindowId, stall.tabPrompts]), [[personal.id, host.id, 0]])
  assert.equal(host.isDestroyed(), false)
  assert.equal(personal.isDestroyed(), false, 'never destroyed to get out of the stall')
  assert.equal(work.isDestroyed(), true, 'a Space that agreed has already closed')
  assert.equal(world.updater.calls, 0)
  assert.equal(quits(), 0)

  // The surface is not left closing for the rest of the session: a later close
  // is coordinated again rather than returning the stale, never-settling one.
  const requestsBefore = world.closeRequests.length
  host.close()
  await new Promise(resolve => setTimeout(resolve, 40))
  await tick()
  assert.deepEqual(world.closeRequests.slice(requestsBefore), [host.id, personal.id])
  assert.equal(stalls.length, 2, 'the window is still stuck, and that is reported again rather than waited on forever')
})
