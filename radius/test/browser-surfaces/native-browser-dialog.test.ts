import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import type { NativeBrowserDialogPayload, NativeBrowserDialogResult } from '../../src/main/features/worktrees/native-worktree-delete-dialog-bridge'

function load(file: string, dependencies: Record<string, unknown>) {
  const source = readFileSync(resolve(import.meta.dirname, '../../', file), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports: Record<string, (...args: unknown[]) => Promise<Record<string, unknown>>> = {}
  runInNewContext(code, { exports, require: (name: string) => {
    assert.ok(name in dependencies, `Unexpected dependency ${name}`)
    return dependencies[name]
  }, __dirname: '/test/out/main', console, URL, AbortController })
  return exports
}

function harness() {
  const payloads: NativeBrowserDialogPayload[] = []
  let response: NativeBrowserDialogResult = { decision: 'cancel' }
  let pending = false
  let hides = 0
  let fallbacks = 0
  const host = new EventEmitter()
  const parent = Object.assign(new EventEmitter(), { webContents: host, isDestroyed: () => false, getNativeWindowHandle: () => Buffer.alloc(8) })
  const api = load('src/main/features/dialogs/native-browser-dialog.ts', {
    'node:crypto': { randomUUID: () => 'test' },
    electron: { nativeTheme: { shouldUseDarkColors: true }, dialog: { showMessageBox: async () => { fallbacks++; return { response: 0, checkboxChecked: false } } } },
    '@main/features/worktrees/native-worktree-delete-dialog-bridge': { getNativeWorktreeDeleteDialogBridge: () => ({
      isBrowserDialogAvailable: () => true,
      showBrowserDialog: async (_id: string, _handle: Buffer, payload: NativeBrowserDialogPayload) => {
        payloads.push(payload)
        return pending ? new Promise(() => {}) : response
      },
      hideWorktreeDeleteDialog: () => { hides++; return true },
    }) },
  })
  return { api, parent, payloads, setResponse: (value: NativeBrowserDialogResult) => { response = value }, setPending: () => { pending = true }, get hides() { return hides }, get fallbacks() { return fallbacks } }
}

test('styled confirmations preserve action indexes, checkboxes, and safe keyboard defaults', async () => {
  const h = harness()
  h.setResponse({ decision: 'accept', checkboxChecked: true })
  const result = await h.api.showBrowserMessageBox(h.parent, { message: 'Open app?', buttons: ['Cancel', 'Open'], defaultId: 0, cancelId: 0, checkboxLabel: 'Remember' })
  assert.equal(result.response, 1)
  assert.equal(result.checkboxChecked, true)
  assert.equal(h.payloads[0].defaultAction, 'cancel')
  assert.equal(h.payloads[0].primaryLabel, 'Open')
  assert.equal(h.payloads[0].cancelLabel, 'Cancel')
  assert.equal(h.payloads[0].appearance, 'dark')
  h.setResponse({ decision: 'secondary' })
  assert.equal((await h.api.showBrowserMessageBox(h.parent, { message: 'Recover?', buttons: ['Retry', 'Use Local', 'Cancel'], defaultId: 1, cancelId: 2 })).response, 1)
  assert.equal(h.payloads[1].defaultAction, 'secondary')
  h.setResponse({ decision: 'dismiss' })
  assert.equal((await h.api.showBrowserMessageBox(h.parent, { message: 'Notice', buttons: ['OK'] })).response, 0)
  assert.equal(h.fallbacks, 0)
  assert.equal(h.parent.listenerCount('closed'), 0)
  assert.equal(h.parent.webContents.listenerCount('render-process-gone'), 0)
})

test('native cancellation does not turn into an OS fallback; native show failure does', async () => {
  const h = harness()
  await h.api.showBrowserMessageBox(h.parent, { message: 'Test', buttons: ['No', 'Yes'] })
  assert.equal(h.fallbacks, 0)
  h.setResponse({ decision: 'show-failed' })
  await h.api.showBrowserMessageBox(h.parent, { message: 'Test', buttons: ['No', 'Yes'] })
  assert.equal(h.fallbacks, 1)
})

test('abort and host close settle an unanswered native dialog and remove listeners', async () => {
  for (const reason of ['abort', 'closed', 'render-process-gone']) {
    const h = harness()
    h.setPending()
    const controller = new AbortController()
    const result = h.api.showNativeBrowserDialog(h.parent, { title: 'Test', detail: '', primaryLabel: 'OK' }, controller.signal)
    if (reason === 'abort') controller.abort()
    else if (reason === 'closed') h.parent.emit(reason)
    else h.parent.webContents.emit(reason)
    assert.equal((await result).decision, 'cancel')
    assert.equal(h.hides, 1)
    assert.equal(h.parent.listenerCount('closed'), 0)
    assert.equal(h.parent.webContents.listenerCount('render-process-gone'), 0)
  }
})

test('HTTP authentication uses native secure fields and never returns credentials on cancellation', async () => {
  let response: NativeBrowserDialogResult = { decision: 'cancel' }
  let payload: NativeBrowserDialogPayload | undefined
  const api = load('src/main/features/auth/auth-dialogs.ts', {
    electron: { BrowserWindow: class { constructor() { assert.fail('Native auth must not create an HTML window') } } },
    'node:path': { join: (...parts: string[]) => parts.join('/') },
    '@main/features/dialogs/native-browser-dialog': { showNativeBrowserDialog: async (_parent: unknown, input: NativeBrowserDialogPayload) => { payload = input; return response } },
    '@main/features/dialogs/dialog-window-style': { DIALOG_WINDOW_STYLE: '' },
    '@shared/auth/contracts': {},
  })
  const request = { isProxy: false, host: 'example.invalid', port: 443, realm: 'Test', firstAttempt: true }
  const cancelled = await api.showAuthDialog({}, request)
  assert.equal(cancelled.action, 'cancel')
  assert.equal(Object.keys(cancelled).length, 1)
  assert.equal(payload?.dismissesOnOutsideClick, true)
  assert.equal(payload?.fields?.find((field) => field.id === 'password')?.secure, true)
  response = { decision: 'accept', values: { username: 'dummy', password: 'test-only' } }
  const accepted = await api.showAuthDialog({}, request)
  assert.equal(accepted.action, 'credentials')
  assert.equal(accepted.username, 'dummy')
  assert.equal(accepted.password, 'test-only')
})

test('fallback preload actually forwards dedicated IPC ports into the page world', () => {
  const listeners = new Map<string, (event: { ports: unknown[] }) => void>()
  const messages: unknown[][] = []
  // Execute the real preload with a page-world postMessage endpoint.
  const code = ts.transpileModule(readFileSync(resolve(import.meta.dirname, '../../src/preload/dialog-window.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  runInNewContext(code, { exports: {}, require: () => ({ ipcRenderer: { on: (name: string, listener: (event: { ports: unknown[] }) => void) => listeners.set(name, listener) } }), window: { postMessage: (...args: unknown[]) => messages.push(args) } })
  const port = { fixture: true }
  listeners.get('browser-shell-auth-dialog-port')?.({ ports: [port] })
  assert.equal(messages.length, 1)
  assert.equal((messages[0][2] as unknown[])[0], port)
  assert.equal(listeners.has('arbitrary-channel'), false)
})
