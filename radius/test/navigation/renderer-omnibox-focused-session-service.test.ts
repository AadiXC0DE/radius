import assert from 'node:assert/strict'
import test from 'node:test'

import { RendererOmniboxActivationService } from '../../src/renderer/features/navigation/services/renderer-omnibox-activation-service.ts'
import {
  RendererOmniboxFocusedSessionService,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-focused-session-service.ts'
import {
  RendererOmniboxSessionLifecycleService,
  type RendererOmniboxSessionContentView,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-session-lifecycle.ts'

const flushMicrotasks = () => new Promise<void>((resolve) => setImmediate(resolve))

function createHarness() {
  const hiddenPrompts: string[] = []
  const activation = new RendererOmniboxActivationService()
  const lifecycle = new RendererOmniboxSessionLifecycleService({
    hideOverlay: async (promptId) => {
      hiddenPrompts.push(promptId)
      return true
    },
    reportError: () => {},
    schedule: (callback) => { callback() },
  })
  const service = new RendererOmniboxFocusedSessionService(activation, lifecycle)
  return { activation, hiddenPrompts, lifecycle, service }
}

function sessionOwner(overrides: {
  tabId?: number | null
  webContentsId?: number | null
  onCleanup?: () => void
} = {}) {
  const contentView: RendererOmniboxSessionContentView = {
    blur: () => {},
    focus: () => {},
    getBoundWebContentsId: () => overrides.webContentsId ?? 42,
    isConnected: true,
  }
  return {
    tabId: overrides.tabId ?? 7,
    webContentsId: overrides.webContentsId ?? 42,
    blurAddressInput: () => {},
    getContentViewElement: () => contentView,
    notifyFocusChanged: () => {},
    onCleanup: overrides.onCleanup ?? (() => {}),
  }
}

test('focused-session host registers one tab target and consumes durable focus requests', async () => {
  const { service } = createHarness()
  const host = service.createHost()
  let activations = 0

  host.update({
    acceptsFocusRequests: true,
    activate: () => {
      activations += 1
      return true
    },
    enabled: true,
    targetTabId: 7,
    webContentsId: 42,
  })
  const request = service.requestFocus(7)
  await flushMicrotasks()

  assert.equal(activations, 1)
  assert.equal(service.getPendingRequest(), null)
  assert.equal(request.targetTabId, 7)
})

test('updating the callback for the same target retries a previously failed activation', async () => {
  const { service } = createHarness()
  const host = service.createHost()
  const calls: string[] = []

  host.update({
    acceptsFocusRequests: true,
    activate: () => {
      calls.push('not-ready')
      return false
    },
    enabled: true,
    targetTabId: 7,
    webContentsId: 42,
  })
  const pending = service.requestFocus(7)
  await flushMicrotasks()
  assert.deepEqual(service.getPendingRequest(), pending)

  host.update({
    acceptsFocusRequests: true,
    activate: () => {
      calls.push('ready')
      return true
    },
    enabled: true,
    targetTabId: 7,
    webContentsId: 42,
  })
  await flushMicrotasks()

  assert.deepEqual(calls, ['not-ready', 'ready'])
  assert.equal(service.getPendingRequest(), null)
})

test('changing the target releases an owned prompt and cancels its stale focus request', async () => {
  const { hiddenPrompts, lifecycle, service } = createHarness()
  const host = service.createHost()
  let cleanupCount = 0

  host.update({
    acceptsFocusRequests: true,
    activate: (lease) => {
      lease.beginSession(sessionOwner({ onCleanup: () => { cleanupCount += 1 } }))
      return false
    },
    enabled: true,
    targetTabId: 7,
    webContentsId: 42,
  })
  service.requestFocus(7)
  await flushMicrotasks()
  assert.equal(lifecycle.isOpen(), true)
  assert.equal(service.getPendingRequest()?.targetTabId, 7)

  host.update({
    acceptsFocusRequests: true,
    activate: () => true,
    enabled: true,
    targetTabId: 8,
    webContentsId: 84,
  })
  await flushMicrotasks()

  assert.equal(lifecycle.isOpen(), false)
  assert.equal(service.getPendingRequest(), null)
  assert.equal(cleanupCount, 1)
  assert.equal(hiddenPrompts.length, 1)
})

test('a stale in-flight activation cannot open over a valid replacement prompt', async () => {
  const { lifecycle, service } = createHarness()
  const host = service.createHost()
  let resolveActivation: (() => void) | null = null
  const gate = new Promise<void>((resolve) => { resolveActivation = resolve })

  host.update({
    acceptsFocusRequests: true,
    activate: async (lease) => {
      await gate
      return lease.beginSession(sessionOwner()).status !== 'stale'
    },
    enabled: true,
    targetTabId: 7,
    webContentsId: 42,
  })
  service.requestFocus(7)
  await flushMicrotasks()

  host.update({
    acceptsFocusRequests: true,
    activate: (lease) => {
      lease.beginSession(sessionOwner({ tabId: 8, webContentsId: 84 }))
      return true
    },
    enabled: true,
    targetTabId: 8,
    webContentsId: 84,
  })
  service.requestFocus(8)
  await flushMicrotasks()
  assert.equal(lifecycle.matchesTarget(8, 84), true)

  resolveActivation?.()
  await flushMicrotasks()

  assert.equal(lifecycle.isOpen(), true)
  assert.equal(lifecycle.matchesTarget(8, 84), true)
  assert.equal(service.getPendingRequest(), null)
})

test('cancelling an activation awaiting availability prevents it from beginning a prompt', async () => {
  const { lifecycle, service } = createHarness()
  const host = service.createHost()
  let resolveAvailability: (() => void) | null = null
  const availability = new Promise<void>((resolve) => { resolveAvailability = resolve })

  host.update({
    acceptsFocusRequests: true,
    activate: async (lease) => {
      await availability
      return lease.beginSession(sessionOwner()).status !== 'stale'
    },
    enabled: true,
    targetTabId: 7,
    webContentsId: 42,
  })
  service.requestFocus(7)
  await flushMicrotasks()
  assert.equal(service.cancelActive('cancelled-before-show'), true)

  resolveAvailability?.()
  await flushMicrotasks()

  assert.equal(lifecycle.isOpen(), false)
  assert.equal(service.getPendingRequest(), null)
})

test('request-scoped cancellation preserves a newer focus request', () => {
  const { service } = createHarness()
  const stale = service.requestFocus(7)
  const current = service.requestFocus(8)

  assert.equal(service.cancelRequest(stale.requestId), false)
  assert.deepEqual(service.getPendingRequest(), current)
})

test('changing only WebContents identity invalidates the old activation lease', async () => {
  const { lifecycle, service } = createHarness()
  const host = service.createHost()
  let resolveActivation: (() => void) | null = null
  const gate = new Promise<void>((resolve) => { resolveActivation = resolve })

  host.update({
    acceptsFocusRequests: true,
    activate: async (lease) => {
      await gate
      return lease.beginSession(sessionOwner()).status !== 'stale'
    },
    enabled: true,
    targetTabId: 7,
    webContentsId: 42,
  })
  service.requestFocus(7)
  await flushMicrotasks()
  host.update({
    acceptsFocusRequests: true,
    activate: () => true,
    enabled: true,
    targetTabId: 7,
    webContentsId: 84,
  })

  resolveActivation?.()
  await flushMicrotasks()

  assert.equal(lifecycle.isOpen(), false)
})

test('window cancellation clears pending focus and hides the active prompt through one service', async () => {
  const { hiddenPrompts, lifecycle, service } = createHarness()
  const host = service.createHost()
  let cleanupCount = 0
  host.update({
    acceptsFocusRequests: true,
    activate: (lease) => {
      lease.beginSession(sessionOwner({ onCleanup: () => { cleanupCount += 1 } }))
      return true
    },
    enabled: true,
    targetTabId: 7,
    webContentsId: 42,
  })
  service.requestFocus(7)
  await flushMicrotasks()
  service.requestFocus(99)

  assert.equal(service.cancelActive('tab-lifecycle'), true)
  await flushMicrotasks()

  assert.equal(service.getPendingRequest(), null)
  assert.equal(lifecycle.isOpen(), false)
  assert.equal(cleanupCount, 1)
  assert.equal(hiddenPrompts.length, 1)
})

test('disposing a host unregisters activation and releases its prompt', async () => {
  const { lifecycle, service } = createHarness()
  const host = service.createHost()
  let activations = 0
  host.update({
    acceptsFocusRequests: true,
    activate: (lease) => {
      activations += 1
      lease.beginSession(sessionOwner())
      return true
    },
    enabled: true,
    targetTabId: 7,
    webContentsId: 42,
  })
  service.requestFocus(7)
  await flushMicrotasks()
  assert.equal(activations, 1)

  host.dispose('unmount')
  service.requestFocus(7)
  await flushMicrotasks()

  assert.equal(activations, 1)
  assert.equal(lifecycle.isOpen(), false)
})

test('direct surface activation remains available when shortcut registration is disabled', async () => {
  const { lifecycle, service } = createHarness()
  const host = service.createHost()
  let activations = 0
  host.update({
    acceptsFocusRequests: false,
    activate: (lease) => {
      activations += 1
      lease.beginSession(sessionOwner())
      return true
    },
    enabled: true,
    targetTabId: 7,
    webContentsId: 42,
  })

  service.requestFocus(7)
  await flushMicrotasks()
  assert.equal(activations, 0)
  assert.equal(service.getPendingRequest()?.targetTabId, 7)

  assert.equal(await host.activateCurrent(), true)
  assert.equal(activations, 1)
  assert.equal(lifecycle.matchesTarget(7, 42), true)
})


test('explicit empty-window ownership survives refresh but ends when a tab arrives or the host disables', async () => {
  const { service, lifecycle } = createHarness()
  const host = service.createHost()
  let current: (() => boolean) | undefined
  const binding = {
    enabled: true, allowsEmptyTarget: true, acceptsFocusRequests: false,
    targetTabId: null as number | null, webContentsId: null,
    activate: (lease: Parameters<Parameters<typeof host.update>[0]['activate']>[0]) => {
      current = lease.isCurrent
      lease.beginSession({ ...sessionOwner(), getContentViewElement: () => null })
      return true
    },
  }
  host.update(binding)
  assert.equal(await host.activateCurrent(), true)
  assert.equal(lifecycle.isOpen(), true)
  host.update({ ...binding })
  assert.equal(lifecycle.isOpen(), true)
  assert.equal(current?.(), true)
  host.update({ ...binding, targetTabId: 9 })
  assert.equal(lifecycle.isOpen(), false)
  assert.equal(current?.(), false)
  host.update(binding)
  await host.activateCurrent()
  host.update({ ...binding, enabled: false })
  assert.equal(lifecycle.isOpen(), false)
  assert.equal(await host.activateCurrent(), false)
})
