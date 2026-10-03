import assert from 'node:assert/strict'
import test from 'node:test'

import { RendererOmniboxActivationService } from '../../src/renderer/features/navigation/services/renderer-omnibox-activation-service.ts'

const flushMicrotasks = () => new Promise<void>((resolve) => setImmediate(resolve))

test('a pending omnibox activation survives until its target session host registers', async () => {
  const service = new RendererOmniboxActivationService()
  const request = service.requestFocus(42)
  let activations = 0

  assert.deepEqual(service.getPendingRequest(), request)
  const unregister = service.register({}, 42, () => {
    activations += 1
    return true
  })
  await flushMicrotasks()

  assert.equal(activations, 1)
  assert.equal(service.getPendingRequest(), null)
  unregister()
})

test('a newer per-tab activation supersedes a stale request', async () => {
  const service = new RendererOmniboxActivationService()
  const activations: number[] = []

  service.requestFocus(1)
  const latest = service.requestFocus(2)
  service.register({}, 1, () => {
    activations.push(1)
    return true
  })
  service.register({}, 2, () => {
    activations.push(2)
    return true
  })
  await flushMicrotasks()

  assert.deepEqual(activations, [2])
  assert.equal(service.getPendingRequest(), null)
  assert.equal(latest.targetTabId, 2)
})

test('failed activation remains durable and a replacement host can consume it', async () => {
  const service = new RendererOmniboxActivationService()
  const calls: string[] = []
  const oldOwner = {}

  service.register(oldOwner, 7, () => {
    calls.push('old')
    return false
  })
  const request = service.requestFocus(7)
  await flushMicrotasks()
  assert.deepEqual(service.getPendingRequest(), request)

  service.register({}, 7, () => {
    calls.push('replacement')
    return true
  })
  await flushMicrotasks()

  assert.deepEqual(calls, ['old', 'replacement'])
  assert.equal(service.getPendingRequest(), null)
})

test('cancelling a pending request prevents a later host from replaying it', async () => {
  const service = new RendererOmniboxActivationService()
  let activations = 0

  service.requestFocus(9)
  assert.equal(service.cancelPending(), true)
  service.register({}, 9, () => {
    activations += 1
    return true
  })
  await flushMicrotasks()

  assert.equal(activations, 0)
  assert.equal(service.cancelPending(), false)
})

test('an in-flight activation is claimed immediately and cancellation prevents late restoration', async () => {
  const service = new RendererOmniboxActivationService()
  let resolveActivation: ((focused: boolean) => void) | null = null
  const activation = new Promise<boolean>((resolve) => { resolveActivation = resolve })

  service.register({}, 11, () => activation)
  service.requestFocus(11)
  await flushMicrotasks()

  assert.equal(service.getPendingRequest(), null)
  assert.equal(service.cancelPending(), true)
  resolveActivation?.(false)
  await flushMicrotasks()

  assert.equal(service.getPendingRequest(), null)
})

test('request-scoped cancellation cannot cancel a newer omnibox request', () => {
  const service = new RendererOmniboxActivationService()
  const stale = service.requestFocus(11)
  const current = service.requestFocus(12)

  assert.equal(service.cancelRequest(stale.requestId), false)
  assert.deepEqual(service.getPendingRequest(), current)
  assert.equal(service.cancelRequest(current.requestId), true)
  assert.equal(service.getPendingRequest(), null)
})
