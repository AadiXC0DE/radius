import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getDockedReplicaBoundsForReorder,
  getDockedReplicaPointerOffset,
  getPreviewBounds,
  getPreviewOffset,
  getPreviewSizeForSourceBounds,
  getTargetWindowBoundsForSourceBounds,
} from '../../src/main/features/tabs/tab-tearout-geometry.ts'

test('getTargetWindowBoundsForSourceBounds preserves the pointer offset from the source tab slot', () => {
  const bounds = getTargetWindowBoundsForSourceBounds(
    {
      x: 40,
      y: 50,
      width: 1280,
      height: 840,
    },
    {
      x: 310,
      y: 84,
    },
    {
      x: 280,
      y: 70,
      width: 180,
      height: 32,
    },
  )

  assert.deepEqual(bounds, {
    x: 280,
    y: 70,
    width: 1280,
    height: 840,
  })
})

test('detached preview uses a fixed width and stays centered on its drag position', () => {
  const previewSize = getPreviewSizeForSourceBounds({
    x: 40,
    y: 50,
    width: 1280,
    height: 840,
  })

  assert.deepEqual(previewSize, {
    width: 210,
    height: 125,
  })

  const previewOffset = getPreviewOffset(
    {
      x: 302,
      y: 85,
    },
    {
      x: 280,
      y: 70,
      width: 180,
      height: 32,
    },
    previewSize,
  )

  assert.deepEqual(previewOffset, {
    x: 105,
    y: 62.5,
  })

  assert.deepEqual(getPreviewBounds({ x: 302, y: 85 }, previewOffset, previewSize), {
    x: 197,
    y: 23,
    width: 210,
    height: 125,
  })
})

test('detached sidebar preview is centered without changing the docked grab point', () => {
  const tabRect = {
    x: 12,
    y: 100,
    width: 220,
    height: 36,
  }
  const pointer = {
    x: 54,
    y: 180,
  }
  const previewSize = {
    width: 192,
    height: 126,
  }

  assert.deepEqual(getPreviewOffset(pointer, tabRect, previewSize, 'vertical'), {
    x: 96,
    y: 63,
  })

  const pointerOffset = getDockedReplicaPointerOffset(pointer, tabRect, false, 'vertical')
  assert.equal(pointerOffset, 80)
  assert.deepEqual(
    getDockedReplicaBoundsForReorder({ x: 94, y: 220 }, tabRect, pointerOffset, false, 'vertical'),
    {
      x: 12,
      y: 140,
      width: 220,
      height: 36,
    },
  )
})

test('preview width does not grow with a large source window', () => {
  for (const width of [320, 640, 1280, 2560, 5120]) {
    const size = getPreviewSizeForSourceBounds({ x: -1600, y: -400, width, height: width * 0.66 + 80 })
    assert.deepEqual(size, { width: 210, height: 139 })
  }
})

test('invalid or unusable source dimensions cannot produce an invalid native panel', () => {
  for (const [width, height] of [[0, 840], [-1, 840], [NaN, 840], [Infinity, 840],
    [1280, NaN], [1280, Infinity], [1280, -1], [1280, 80], [Number.MIN_VALUE, 840]]) {
    assert.deepEqual(getPreviewSizeForSourceBounds({ x: 0, y: 0, width, height }),
      { width: 210, height: 139 })
  }
})

test('centering is independent of grab offset, orientation, and display origin', () => {
  const size = { width: 210, height: 125 }
  const rect = { x: -1400, y: -300, width: 240, height: 34 }
  for (const orientation of ['vertical', 'horizontal'] as const) {
    for (const pointer of [{ x: -1390, y: -290 }, { x: -800, y: 120 }, { x: 35, y: -170 }]) {
      const offset = getPreviewOffset(pointer, rect, size, orientation)
      const bounds = getPreviewBounds(pointer, offset, size)
      assert.equal(bounds.x + bounds.width / 2, pointer.x)
      assert.ok(Math.abs(bounds.y + bounds.height / 2 - pointer.y) <= 0.5)
    }
  }
})
