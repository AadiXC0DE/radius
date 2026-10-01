import test from 'node:test'
import assert from 'node:assert/strict'

import { dispatchMouseMove } from '../../src/main/features/browser-harness/page-session/input-dispatch.ts'

function recorder() {
  const sent: Array<{ method: string; params: Record<string, unknown> }> = []
  const sendJson = async (method: string, params: Record<string, unknown>) => { sent.push({ method, params }); return {} }
  return { sent, sendJson }
}

test('a move with no held button is a plain mouseMoved', async () => {
  const { sent, sendJson } = recorder()
  await dispatchMouseMove(sendJson as never, { x: 10, y: 20 })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].params.type, 'mouseMoved')
  assert.equal(sent[0].params.button, 'none')
  assert.equal('buttons' in sent[0].params, false)
})

test('a move between mouse.down and mouse.up carries the held button as a drag', async () => {
  const { sent, sendJson } = recorder()
  await dispatchMouseMove(sendJson as never, { x: 10, y: 20 }, undefined, 'left')
  await dispatchMouseMove(sendJson as never, { x: 30, y: 20 }, undefined, 'right')
  assert.deepEqual(sent.map((s) => [s.params.button, s.params.buttons]), [['left', 1], ['right', 2]])
})
