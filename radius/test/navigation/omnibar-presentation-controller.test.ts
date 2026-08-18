import assert from 'node:assert/strict'
import test from 'node:test'

import { createOmnibarPresentationController } from '@main/features/navigation/omnibar-presentation-controller'
import type { OmnibarOverlayUpdateRequest } from '@shared/omnibar-overlay/contracts'

function update(
  resultSeq: number,
  title: string,
  done = false,
  sessionId = 'session-1',
): OmnibarOverlayUpdateRequest {
  return {
    promptId: 'prompt-1',
    resultSeq,
    sessionId,
    done,
    suggestions: [{ id: `row-${resultSeq}`, title, type: 'search' }],
  }
}

test('browser-process presentation coalesces a streaming burst to its newest batch', async () => {
  const applied: OmnibarOverlayUpdateRequest[] = []
  const controller = createOmnibarPresentationController((request) => {
    applied.push(request)
    return true
  }, 5)

  const first = controller.submit(update(1, 'first'))
  const second = controller.submit(update(2, 'second'))
  const final = controller.submit(update(3, 'final', true))

  assert.deepEqual(await Promise.all([first, second, final]), [true, true, true])
  assert.deepEqual(applied.map((request) => request.resultSeq), [3])
})

test('browser-process presentation drops stale native sequences after application', async () => {
  const applied: OmnibarOverlayUpdateRequest[] = []
  const controller = createOmnibarPresentationController((request) => {
    applied.push(request)
    return true
  }, 0)

  assert.equal(await controller.submit(update(7, 'newest', true)), true)
  assert.equal(await controller.submit(update(6, 'stale', true)), true)
  assert.deepEqual(applied.map((request) => request.resultSeq), [7])
})

test('a new native session may restart its result sequence for the same prompt', async () => {
  const applied: OmnibarOverlayUpdateRequest[] = []
  const controller = createOmnibarPresentationController((request) => {
    applied.push(request)
    return true
  }, 0)

  assert.equal(await controller.submit(update(8, 'old session', true)), true)
  assert.equal(await controller.submit(update(1, 'new session', true, 'session-2')), true)
  assert.deepEqual(applied.map((request) => request.resultSeq), [8, 1])
})

test('unsequenced product updates remain immediate and cancel resolves pending work', async () => {
  const applied: OmnibarOverlayUpdateRequest[] = []
  const controller = createOmnibarPresentationController((request) => {
    applied.push(request)
    return true
  }, 100)

  const pending = controller.submit(update(1, 'native'))
  controller.cancel('prompt-1')
  assert.equal(await pending, false)

  assert.equal(await controller.submit({
    promptId: 'prompt-2',
    suggestions: [{ id: 'local', title: 'Local scope', type: 'search' }],
  }), true)
  assert.deepEqual(applied.map((request) => request.promptId), ['prompt-2'])
})
