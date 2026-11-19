import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import type { BrowserWindow } from 'electron'
import * as suppression from '../../src/main/features/browser-surfaces/browser-prompt-suppression'

function harness(kind: 'permission' | 'chooser', swift: boolean, fallback = false) {
  const sender = Object.assign(new EventEmitter(), { id: 12 })
  const source = Object.assign(new EventEmitter(), { id: 2, webContents: sender,
    isDestroyed: () => false, getNativeWindowHandle: () => Buffer.alloc(8, 2) })
  const host = Object.assign(new EventEmitter(), { id: 1, webContents: new EventEmitter(),
    isDestroyed: () => false, getNativeWindowHandle: () => Buffer.alloc(8, 1) })
  let active = true, hides = 0, parent: unknown
  let complete: (result: unknown) => void = () => {}
  const subscriptions = new Set<() => void>()
  const handlers = new Map<string, (event: unknown, request: unknown) => Promise<unknown>>()
  const show = (...args: unknown[]) => {
    parent = swift ? args[0] : args[1]
    return new Promise(resolve => { complete = resolve })
  }
  const hide = () => { hides++; return true }
  const bridge = {
    isAvailable: () => !fallback, isPermissionPopoverAvailable: () => swift, isChooserDialogAvailable: () => swift,
    showPermissionPopover: show, hidePermissionPopover: hide,
    showChooserDialog: show, hideChooserDialog: hide, updateChooserDialog: () => true,
  }
  const dependencies: Record<string, unknown> = {
    crypto: { randomUUID: () => 'fixture' },
    electron: { app: new EventEmitter(), BrowserWindow: { fromWebContents: () => source },
      ipcMain: { handle: (name: string, handler: typeof handlers extends Map<string, infer V> ? V : never) => handlers.set(name, handler) },
      dialog: { showMessageBox: (window: unknown, options: { signal: AbortSignal; cancelId: number }) => {
        assert(fallback, 'unexpected OS fallback')
        parent = window
        return new Promise(resolve => {
          complete = resolve
          options.signal.addEventListener('abort', () => resolve({ response: options.cancelId }), { once: true })
        })
      } } },
    '@main/features/profiles/window-manager/profile-space-presentation': {
      profileSpaceHost: () => host, activeProfileSpaceWindow: () => active ? source : host,
      onProfileSpaceDeactivated: (_window: unknown, callback: () => void) => {
        subscriptions.add(callback); return () => subscriptions.delete(callback)
      },
    },
    '@main/features/browser-surfaces/browser-prompt-suppression': suppression,
    '@main/features/native-shell/native-browser-shell': { getNativeBrowserShellIdForWebContents: () => 'source-shell' },
    '@main/features/native-shell/native-browser-shell-bridge': { getNativeBrowserShellBridge: () => bridge },
    '@main/features/permissions/native-permission-popover-bridge': { getNativePermissionPopoverBridge: () => bridge },
    '@main/features/permissions/native-chooser-dialog-bridge': { getNativeChooserDialogBridge: () => bridge },
    '@shared/permissions/contracts': { PERMISSIONS_SHOW_PROMPT_CHANNEL: 'show', PERMISSIONS_HIDE_PROMPT_CHANNEL: 'hide' },
    '@shared/choosers/contracts': { CHOOSERS_SHOW_DIALOG_CHANNEL: 'show', CHOOSERS_HIDE_DIALOG_CHANNEL: 'hide', CHOOSERS_UPDATE_DIALOG_CHANNEL: 'update' },
  }
  const file = kind === 'permission' ? 'permissions' : 'choosers'
  const code = ts.transpileModule(readFileSync(resolve(import.meta.dirname,
    `../../src/main/features/permissions/${file}.ts`), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports: Record<string, () => void> = {}
  runInNewContext(code, { exports, process: { env: {} }, console: { info() {}, error() {} }, URL, AbortController,
    require: (name: string) => { assert.ok(name in dependencies, name); return dependencies[name] } })
  exports[kind === 'permission' ? 'registerPermissionsHandlers' : 'registerChooserHandlers']()
  const request = kind === 'permission'
    ? { kind: 'storage-access', host: 'fixture.invalid', anchorRect: { x: 10, y: 10, width: 20, height: 20 } }
    : { kind: 'client-certificate', promptId: 'fixture', origin: 'https://fixture.invalid', certificates: [{ certIndex: 3, subject: 'Fixture certificate' }] }
  return { source, host, sender, subscriptions, show: () => handlers.get('show')!({ sender }, request),
    coverWithNux: () => suppression.suppressBrowserPrompts(host as unknown as BrowserWindow),
    deactivate: () => { active = false; for (const callback of [...subscriptions]) callback() },
    complete: (value: unknown) => complete(value), get parent() { return parent }, get hides() { return hides } }
}

for (const [kind, swift, fallback] of [
  ['permission', true, false], ['permission', false, false],
  ['chooser', true, false], ['chooser', false, false], ['chooser', false, true],
] as const) {
  const label = `${kind}/${fallback ? 'OS fallback' : swift ? 'Swift' : 'legacy'}`
  const accepted = kind === 'permission' ? 'allow' : fallback ? { response: 0 } : { action: 'select-certificate', certIndex: 3 }
  const assertCancelled = (result: unknown) => kind === 'permission'
    ? assert.equal(result, 'dismiss') : assert.equal((result as { action: string }).action, 'cancel')

  test(`${label}: active imported runtime cannot prompt through NUX; handoff restores prompts`, { timeout: 1000 }, async () => {
    const h = harness(kind, swift, fallback)
    const release = h.coverWithNux()
    assertCancelled(await h.show())
    assert.equal(h.parent, undefined, 'no native presenter or OS fallback is invoked')
    release()
    const pending = h.show()
    assert.notEqual(h.parent, undefined)
    h.complete(accepted)
    const result = await pending
    if (kind === 'permission') assert.equal(result, 'allow')
    else assert.equal((result as { action: string }).action, 'select-certificate')
  })

  test(`${label}: replay dismisses an existing prompt and ignores its late approval`, { timeout: 1000 }, async () => {
    const h = harness(kind, swift, fallback)
    const pending = h.show()
    const release = h.coverWithNux()
    assertCancelled(await pending)
    h.complete(accepted)
    assert.equal(h.hides, fallback ? 0 : 1)
    assert.equal(h.subscriptions.size, 0)
    release()
    const secondRelease = h.coverWithNux()
    assert.equal(h.hides, fallback ? 0 : 1, 'settled presenters removed suppression listeners')
    secondRelease()
  })
}

test('OS certificate fallback uses physical host and retains the original certificate index', async () => {
  const h = harness('chooser', false, true)
  const pending = h.show()
  assert.equal(h.parent, h.host)
  h.complete({ response: 0 })
  const result = await pending as { action: string; certIndex: number }
  assert.equal(result.action, 'select-certificate')
  assert.equal(result.certIndex, 3)
  assert.equal(h.subscriptions.size, 0)
})

test('OS certificate fallback aborts on committed deactivation and drops all listeners', { timeout: 1000 }, async () => {
  const h = harness('chooser', false, true)
  const pending = h.show()
  h.deactivate()
  assert.equal((await pending as { action: string }).action, 'cancel')
  assert.equal(h.subscriptions.size, 0)
  assert.equal(h.source.listenerCount('close'), 0)
  assert.equal(h.host.listenerCount('closed'), 0)
})

for (const kind of ['permission', 'chooser'] as const) for (const swift of [true, false]) {
  const label = `${kind}/${swift ? 'Swift' : 'legacy'}`
  const accepted = kind === 'permission' ? 'allow' : { action: 'select-certificate', certIndex: 3 }
  const cancelled = (result: unknown) => kind === 'permission'
    ? assert.equal(result, 'dismiss') : assert.equal((result as { action: string }).action, 'cancel')
  test(`${label}: source identity is preserved and the presentation parent is visible`, async () => {
    const h = harness(kind, swift)
    const pending = h.show()
    assert.deepEqual(h.parent, swift ? 'source-shell' : h.host.getNativeWindowHandle())
    h.complete(accepted)
    assert.deepEqual(await pending, accepted)
    assert.equal(h.subscriptions.size, 0)
  })
  test(`${label}: inactive profiles cannot display a new prompt`, { timeout: 1000 }, async () => {
    const h = harness(kind, swift)
    h.deactivate()
    cancelled(await h.show())
    assert.equal(h.parent, undefined)
  })
  test(`${label}: deactivation dismisses once and ignores a late allow response`, { timeout: 1000 }, async () => {
    const h = harness(kind, swift)
    const pending = h.show()
    h.deactivate()
    cancelled(await pending)
    h.complete(accepted)
    h.deactivate()
    assert.equal(h.hides, 1)
    assert.equal(h.subscriptions.size, 0)
    assert.equal(h.host.listenerCount('closed'), 0)
    assert.equal(h.source.listenerCount('close'), 0)
  })
  test(`${label}: physical host teardown cancels the logical source prompt`, { timeout: 1000 }, async () => {
    const h = harness(kind, swift)
    const pending = h.show()
    h.host.emit('closed')
    cancelled(await pending)
    assert.equal(h.subscriptions.size, 0)
    assert.equal(h.hides, 1)
  })
}
