import assert from 'node:assert/strict'
import test from 'node:test'
import type { BrowserShellUpdateActionResult, BrowserShellUpdateState } from '../../src/shared/updates/contracts.ts'
import { resolveBrowserUpdatePresentation } from '../../src/shared/updates/presentation.ts'
import {
  RendererUpdatesPresentationService,
  type RendererUpdatesApi,
} from '../../src/renderer/features/updates/renderer-updates-presentation-service.ts'

const state = (patch: Partial<BrowserShellUpdateState> = {}): BrowserShellUpdateState => ({
  status: 'idle', currentVersion: '0.1.90', buildMetadata: {} as BrowserShellUpdateState['buildMetadata'],
  updateChecksEnabled: true, channel: 'nightly', requestedChannel: 'nightly', ...patch,
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function harness() {
  const initial = deferred<BrowserShellUpdateState>()
  const result = deferred<BrowserShellUpdateActionResult>()
  const listeners = new Set<(next: BrowserShellUpdateState) => void>()
  const calls: string[] = []
  const api: RendererUpdatesApi = {
    getState: () => { calls.push('read'); return initial.promise },
    onState: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    download: () => { calls.push('download'); return result.promise },
    install: () => { calls.push('install'); return result.promise },
  }
  const service = new RendererUpdatesPresentationService(api)
  const owner = {}
  service.retain(owner)
  return { service, owner, initial, result, calls, listeners,
    emit: (next: BrowserShellUpdateState) => { for (const listener of listeners) listener(next) } }
}

test('update visibility is shared across native and React chrome', () => {
  for (const status of ['idle', 'checking', 'no-update', 'error'] as const) {
    assert.equal(resolveBrowserUpdatePresentation(state({ status })).visible, false)
  }
  for (const status of ['update-available', 'forced-update-required'] as const) {
    assert.equal(resolveBrowserUpdatePresentation(state({ status, canDownload: true })).visible, true)
  }
  for (const patch of [{ updateChecksEnabled: false }, { requestedChannel: 'stable' as const }, { canDownload: false }]) {
    assert.equal(resolveBrowserUpdatePresentation(state({ status: 'update-available', canDownload: true, ...patch })).visible, false)
  }
  assert.equal(resolveBrowserUpdatePresentation(null).visible, false)
  for (const status of ['downloaded', 'ready-to-install'] as const) {
    assert.deepEqual(resolveBrowserUpdatePresentation(state({ status, canInstall: true })), {
      visible: true, busy: false, label: 'Restart', tooltip: 'Restart to install update',
    })
  }
  assert.equal(resolveBrowserUpdatePresentation(state({ status: 'downloading', progress: 42.4 })).tooltip, 'Downloading update 42%')
  assert.equal(resolveBrowserUpdatePresentation(state({ status: 'installing' })).busy, true)
})

test('dev override appears immediately and cannot download or install even on a disabled lane', async () => {
  const h = harness()
  h.emit(state({ updateChecksEnabled: false, dev: { forceUpdateButtonVisible: true } }))
  assert.deepEqual(h.service.getSnapshot(), { visible: true, busy: false, label: 'Update', tooltip: 'Update button preview' })
  assert.equal(await h.service.runUpdate(), true)
  assert.deepEqual(h.calls, ['read'])
  h.emit(state({ dev: { forceUpdateButtonVisible: false } }))
  assert.equal(h.service.getSnapshot().visible, false)
  assert.equal(await h.service.runUpdate(), false)
  h.service.release(h.owner)
})

test('an initial read cannot erase a newer override broadcast', async () => {
  const h = harness()
  h.emit(state({ dev: { forceUpdateButtonVisible: true } }))
  h.initial.resolve(state())
  await h.initial.promise
  assert.equal(h.service.getSnapshot().visible, true)
  h.service.release(h.owner)
})

test('the native service also hydrates the current state when no new broadcast arrives', async () => {
  const h = harness()
  h.initial.resolve(state({ status: 'update-available', canDownload: true, version: '0.1.91' }))
  await h.initial.promise
  assert.equal(h.service.getSnapshot().tooltip, 'Update to 0.1.91')
  h.service.release(h.owner)
})

test('real download is single-flight and newer events outrank its response', async () => {
  const h = harness()
  h.emit(state({ status: 'update-available', canDownload: true }))
  const action = h.service.runUpdate()
  assert.equal(h.service.getSnapshot().busy, true)
  assert.equal(await h.service.runUpdate(), false)
  h.emit(state({ status: 'ready-to-install', canInstall: true }))
  h.result.resolve({ ok: true, state: state({ status: 'downloading' }) })
  assert.equal(await action, true)
  assert.equal(h.service.getSnapshot().label, 'Restart')
  assert.equal(h.service.getSnapshot().busy, false)
  assert.deepEqual(h.calls, ['read', 'download'])
  h.service.release(h.owner)
})

test('a downloaded update uses install, not download, even with the preview override enabled', async () => {
  const h = harness()
  h.emit(state({ status: 'downloaded', canInstall: true, dev: { forceUpdateButtonVisible: true } }))
  const action = h.service.runUpdate()
  h.result.resolve({ ok: true, state: state({ status: 'installing' }) })
  assert.equal(await action, true)
  assert.deepEqual(h.calls, ['read', 'install'])
  assert.equal(h.service.getSnapshot().busy, true)
  h.service.release(h.owner)
})

test('channel mismatch remains preview-only, never an installation', async () => {
  const h = harness()
  h.emit(state({ status: 'downloaded', canInstall: true, requestedChannel: 'stable', dev: { forceUpdateButtonVisible: true } }))
  assert.equal(await h.service.runUpdate(), true)
  assert.deepEqual(h.calls, ['read'])
  h.service.release(h.owner)
})

test('failed update commands surface errors and release the single-flight guard', async () => {
  for (const rejected of [false, true]) {
    const h = harness()
    h.emit(state({ status: 'update-available', canDownload: true }))
    const action = h.service.runUpdate()
    if (rejected) h.result.reject(new Error('offline'))
    else h.result.resolve({ ok: false, state: state(), error: 'offline' })
    await assert.rejects(action, /offline/)
    assert.equal(h.service.getSnapshot().busy, false)
    h.service.release(h.owner)
  }
})

test('subscriptions are retained once and late reads/actions cannot revive a released service', async () => {
  const h = harness(), otherOwner = {}
  h.service.retain(h.owner); h.service.retain(otherOwner)
  assert.equal(h.listeners.size, 1)
  h.emit(state({ status: 'update-available', canDownload: true }))
  const action = h.service.runUpdate()
  h.service.release(h.owner)
  assert.equal(h.listeners.size, 1)
  h.service.release(otherOwner)
  assert.equal(h.listeners.size, 0)
  h.initial.resolve(state({ dev: { forceUpdateButtonVisible: true } }))
  h.result.resolve({ ok: true, state: state({ status: 'downloaded', canInstall: true }) })
  assert.equal(await action, false)
  assert.equal(h.service.getSnapshot().visible, false)
  assert.equal(h.service.getSnapshot().busy, false)
})
