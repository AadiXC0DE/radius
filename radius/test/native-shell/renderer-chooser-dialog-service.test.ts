import assert from 'node:assert/strict'
import test from 'node:test'

import {
  chooserPromptResponse,
  chooserRequestFromPrompt,
  RendererChooserDialogService,
  type RendererChooserDialogHost,
  type RendererChooserDialogTarget,
  type RendererChooserPromptRequest,
} from '../../src/renderer/features/permissions/renderer-chooser-dialog-service.ts'
import type {
  BrowserShellChooserDialogRequest,
  BrowserShellChooserDialogResponse,
} from '../../src/shared/choosers/contracts.ts'

class FakePromptNamespace {
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>()

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const listeners = this.listeners.get(type) ?? new Set()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener)
  }

  emit(type: string, detail: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ detail })
  }

  listenerCount(): number {
    return [...this.listeners.values()].reduce((total, listeners) => total + listeners.size, 0)
  }
}

function chooserTarget(id: number): RendererChooserDialogTarget & {
  prompts: FakePromptNamespace
} {
  const prompts = new FakePromptNamespace()
  return {
    id,
    isDestroyed: false,
    prompts,
    url: `https://target-${id}.example.test/`,
  }
}

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
}

function flushPromises(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

test('chooser request decoding preserves native surface and browser-owned identities', () => {
  const request = chooserRequestFromPrompt({
    id: 'chooser-1',
    kind: 'chooser-usb',
    origin: 'https://fallback.example.test',
    payload: {
      origin: 'https://device.example.test',
      devices: [
        {
          deviceId: 'usb-1',
          deviceName: 'Radius Device',
          vendorId: 42,
          productId: 7,
          metadata: { transport: 'usb' },
        },
        { ignored: true },
      ],
      browserSurface: {
        type: 'usb-device-chooser',
        anchorHint: 'chooser-chip',
        focusMode: 'dialog',
        ownerTabId: 17,
        ownerWindowId: 3,
        defaultWidth: 420,
        closeOnEscape: true,
      },
    },
  })

  assert.deepEqual(request, {
    promptId: 'chooser-1',
    kind: 'usb-device',
    origin: 'https://device.example.test',
    devices: [{
      deviceId: 'usb-1',
      name: 'Radius Device',
      vendorId: 42,
      productId: 7,
      metadata: { transport: 'usb' },
    }],
    browserSurface: {
      type: 'usb-device-chooser',
      anchorHint: 'chooser-chip',
      focusMode: 'dialog',
      ownerTabId: 17,
      ownerWindowId: 3,
      defaultWidth: 420,
      closeOnEscape: true,
    },
  })
  assert.deepEqual(
    chooserPromptResponse(request!, { action: 'select-device', deviceId: 'usb-1' }),
    { deviceId: 'usb-1' },
  )
})

test('chooser service serializes visible pane prompts and owns target replacement', async () => {
  const first = chooserTarget(1)
  const second = chooserTarget(2)
  const pendingShows: Array<ReturnType<typeof deferred<BrowserShellChooserDialogResponse>>> = []
  const shown: BrowserShellChooserDialogRequest[] = []
  const updated: Array<{ promptId: string; request: BrowserShellChooserDialogRequest }> = []
  const hidden: string[] = []
  const responses: Array<{ target: number; response: unknown }> = []
  const host: RendererChooserDialogHost = {
    available: () => true,
    hide: (promptId) => { hidden.push(promptId) },
    show: (request) => {
      shown.push(request)
      const pending = deferred<BrowserShellChooserDialogResponse>()
      pendingShows.push(pending)
      return pending.promise
    },
    update: (promptId, request) => { updated.push({ promptId, request }) },
  }
  const service = new RendererChooserDialogService(host)
  service.updateTargets([first, second, first])
  service.start()

  const prompt = (target: number, id: string): RendererChooserPromptRequest => ({
    id,
    kind: 'chooser-usb',
    origin: `https://target-${target}.example.test`,
    payload: { devices: [{ deviceId: `device-${target}`, name: `Device ${target}` }] },
    respond: async (response) => { responses.push({ target, response }) },
  })
  first.prompts.emit('request', prompt(1, 'shared-id'))
  second.prompts.emit('request', prompt(2, 'shared-id'))

  assert.equal(shown.length, 1)
  assert.equal(shown[0]?.origin, 'https://target-1.example.test')

  first.prompts.emit('update', {
    id: 'shared-id',
    kind: 'chooser-usb',
    payload: { devices: [{ deviceId: 'device-1b', name: 'Updated Device' }] },
  })
  assert.equal(updated.length, 1)
  assert.equal(updated[0]?.request.devices?.[0]?.deviceId, 'device-1b')

  pendingShows[0]?.resolve({ action: 'select-device', deviceId: 'device-1b' })
  await flushPromises()
  assert.deepEqual(responses, [{ target: 1, response: { deviceId: 'device-1b' } }])
  assert.equal(shown.length, 2)
  assert.equal(shown[1]?.origin, 'https://target-2.example.test')

  service.updateTargets([first])
  await flushPromises()
  assert.deepEqual(hidden, ['shared-id'])
  assert.deepEqual(responses, [
    { target: 1, response: { deviceId: 'device-1b' } },
    { target: 2, response: { deviceId: null } },
  ])
  assert.equal(second.prompts.listenerCount(), 0)

  service.stop()
  assert.equal(first.prompts.listenerCount(), 0)
})

test('chooser service declines immediately when native presentation is unavailable', async () => {
  const target = chooserTarget(1)
  const responses: unknown[] = []
  const service = new RendererChooserDialogService({
    available: () => false,
    hide: () => {},
    show: async () => ({ action: 'cancel' }),
    update: () => {},
  })
  service.updateTargets([target])
  service.start()
  target.prompts.emit('request', {
    id: 'chooser-unavailable',
    kind: 'chooser-hid',
    origin: 'https://device.example.test',
    payload: { devices: [] },
    respond: async (response: unknown) => { responses.push(response) },
  } satisfies RendererChooserPromptRequest)
  await flushPromises()

  assert.deepEqual(responses, [{ deviceId: null }])
  service.stop()
})
