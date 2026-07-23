import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BOOKMARK_POPOVER_ANCHOR_REQUEST_EVENT,
  provideBookmarkPopoverAnchor,
  runWithBookmarkPopoverAnchor,
} from '../../src/renderer/features/bookmarks/lib/bookmark-popover-anchor.ts'

test('tab bookmark actions hold the focused display-bar hover state while open', async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const eventTarget = new EventTarget()
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: eventTarget,
  })

  const expected = { x: 812, y: 19, width: 24, height: 24 }
  const activeStates: boolean[] = []
  eventTarget.addEventListener(BOOKMARK_POPOVER_ANCHOR_REQUEST_EVENT, (event) => {
    provideBookmarkPopoverAnchor(event, expected, (active) => activeStates.push(active))
  })

  try {
    let receivedAnchor: typeof expected | null = null
    await runWithBookmarkPopoverAnchor(
      { x: 0, y: 0, width: 1, height: 1 },
      async (anchor) => {
        receivedAnchor = anchor
        assert.deepEqual(activeStates, [true])
      },
    )
    assert.deepEqual(receivedAnchor, expected)
    assert.deepEqual(activeStates, [true, false])

    await assert.rejects(
      runWithBookmarkPopoverAnchor(expected, async () => {
        throw new Error('show failed')
      }),
      /show failed/,
    )
    assert.deepEqual(activeStates, [true, false, true, false])
  } finally {
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow)
    } else {
      Reflect.deleteProperty(globalThis, 'window')
    }
  }
})
