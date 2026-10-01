import test from 'node:test'
import assert from 'node:assert/strict'

import { dispatchMouseButton } from '../../src/main/features/browser-harness/page-session/input-dispatch.ts'

// tab.playwright.mouse.down()/up() are one CDP mouse event each, at the point
// the facade last moved to, so drags are move → down → move → up like Playwright.
test('dispatchMouseButton sends exactly one Input.dispatchMouseEvent of the requested type', async () => {
  const sent: Array<[string, Record<string, unknown> | undefined]> = []
  const sendJson = async (method: string, params?: Record<string, unknown>) => { sent.push([method, params]); return {} as never }
  await dispatchMouseButton(sendJson, { type: 'mousePressed', x: 10, y: 20 })
  await dispatchMouseButton(sendJson, { type: 'mouseReleased', x: 30, y: 40, button: 'right', clickCount: 2, modifiers: ['shift'] })
  assert.deepEqual(sent, [
    ['Input.dispatchMouseEvent', { type: 'mousePressed', x: 10, y: 20, button: 'left', clickCount: 1, modifiers: 0 }],
    ['Input.dispatchMouseEvent', { type: 'mouseReleased', x: 30, y: 40, button: 'right', clickCount: 2, modifiers: 8 }],
  ])
})
