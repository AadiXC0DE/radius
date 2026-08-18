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

test('preview bounds stay anchored near the pointer but clamp to the proxy card insets', () => {
  const previewSize = getPreviewSizeForSourceBounds({
    x: 40,
    y: 50,
    width: 1280,
    height: 840,
  })

  assert.deepEqual(previewSize, {
    width: 192,
    height: 126,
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
    x: 28,
    y: 28,
  })

  assert.deepEqual(getPreviewBounds({ x: 302, y: 85 }, previewOffset, previewSize), {
    x: 274,
    y: 57,
    width: 192,
    height: 126,
  })
})

test('vertical sidebar previews clamp across the strip and reorder along Y', () => {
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
    x: 42,
    y: 80,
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
