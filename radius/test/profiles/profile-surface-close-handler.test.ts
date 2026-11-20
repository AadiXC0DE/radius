import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { StableProfileSpacePresentation } from '../../src/main/features/profiles/window-manager/stable-profile-space-presentation'
import { retainWindowSessionsDuringClose } from '../../src/main/windows/window-close-session-retention'

test('same-window profiles default on only for macOS and respect explicit opt-out', () => {
  const source = readFileSync(new URL('../../src/main/features/profiles/window-manager/profile-space-presentation.ts', import.meta.url), 'utf8')
  const executable = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  for (const [platform, flag, enabled] of [
    ['darwin', undefined, true], ['darwin', '1', true], ['darwin', '0', false],
    ['linux', undefined, false], ['win32', '1', false],
  ] as const) {
    const exports = {} as { stableProfileWindowEnabled: boolean }
    vm.runInNewContext(executable, { exports, require: () => ({}),
      process: { platform, env: flag === undefined ? {} : { RADIUS_SPACES_STABLE_HOST: flag } },
    })
    assert.equal(exports.stableProfileWindowEnabled, enabled, `${platform}/${flag}`)
  }
})

test('app quit/update restart bypass custom surface close coordination', async () => {
  const source = readFileSync(new URL('../../src/main/features/profiles/window-manager/profile-space-presentation.ts', import.meta.url), 'utf8')
  const executable = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const closed: number[] = []
  const dependencies = {
    '../../../windows/window-close-session-retention': { retainWindowSessionsDuringClose },
    './stable-profile-space-presentation': { StableProfileSpacePresentation },
    './request-profile-window-close': { requestProfileWindowClose: async (window: { id: number }) => {
      closed.push(window.id); return false
    } },
  }
  const exports = {} as typeof import('../../src/main/features/profiles/window-manager/profile-space-presentation')
  vm.runInNewContext(executable, { exports,
    process: { platform: 'darwin', env: { RADIUS_SPACES_STABLE_HOST: '1' } },
    require: (name: keyof typeof dependencies) => {
      assert(name in dependencies); return dependencies[name]
    },
  })
  const makeWindow = (id: number) => Object.assign(new EventEmitter(), {
    id, isDestroyed: () => false,
    setBrowserWindowPresentationHost: () => true,
    presentBrowserViewportSource: () => true,
  }) as unknown as Electron.BrowserWindow
  const host = makeWindow(1), member = makeWindow(2)
  exports.configureProfileSpacePresentation({ present: () => true, focus: () => {} }, {
    cancelSwitches: () => {}, ready: async () => {}, selected: () => {}, rehost: () => {},
    hide: () => {}, show: () => {},
    reportError: assert.fail,
  })
  exports.attachProfileSpacePresentation(host, member)
  let quitting = true
  exports.installProfileSurfaceCloseHandler(host, () => !quitting, () => quitting, assert.fail)
  const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true } }
  host.emit('close', event)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(event.defaultPrevented, false)
  assert.deepEqual(closed, [])
  quitting = false
  host.emit('close', event)
  assert.equal(event.defaultPrevented, true)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(closed, [2])
})
