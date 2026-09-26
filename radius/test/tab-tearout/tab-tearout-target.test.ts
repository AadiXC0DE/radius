import assert from 'node:assert/strict'
import test from 'node:test'

import {
  hitTestTearOutTargetLayout,
  tabInsertionIndexForTearOutTarget,
} from '../../src/main/features/tabs/tab-tearout-target.ts'
import type { TearOutTargetBarLayoutRequest } from '../../src/shared/tabs/tab-tearout.ts'

const verticalLayout: TearOutTargetBarLayoutRequest = {
  orientation: 'vertical',
  tabBarRect: { x: 100, y: 200, width: 240, height: 110 },
  slots: [
    { tabId: 1, tabIds: [1, 2], rect: { x: 108, y: 204, width: 228, height: 34 } },
    { tabId: 3, tabIds: [3], rect: { x: 108, y: 242, width: 228, height: 34 } },
    { tabId: 4, tabIds: [4], rect: { x: 108, y: 280, width: 228, height: 34 } },
  ],
}

test('vertical target hit testing uses AppKit row midpoints and split membership', () => {
  assert.deepEqual(hitTestTearOutTargetLayout(verticalLayout, { x: 160, y: 241 }), {
    insertionIndex: 1,
    tabInsertionIndex: 2,
    slotSizePx: 34,
    orientation: 'vertical',
  })
  assert.deepEqual(hitTestTearOutTargetLayout(verticalLayout, { x: 160, y: 300 }), {
    insertionIndex: 3,
    tabInsertionIndex: 4,
    slotSizePx: 34,
    orientation: 'vertical',
  })
})

test('target hit testing rejects points outside the published visible bar', () => {
  assert.equal(hitTestTearOutTargetLayout(verticalLayout, { x: 99, y: 241 }), null)
  assert.equal(hitTestTearOutTargetLayout(verticalLayout, { x: 160, y: 311 }), null)
})

test('horizontal fallback keeps entry and native insertion indexes distinct', () => {
  const layout: TearOutTargetBarLayoutRequest = {
    orientation: 'horizontal',
    tabBarRect: { x: 20, y: 40, width: 300, height: 38 },
    slots: [
      { tabId: 11, tabIds: [11], rect: { x: 20, y: 42, width: 100, height: 34 } },
      { tabId: 12, tabIds: [12, 13], rect: { x: 120, y: 42, width: 100, height: 34 } },
      { tabId: 14, tabIds: [14], rect: { x: 220, y: 42, width: 100, height: 34 } },
    ],
  }
  assert.deepEqual(hitTestTearOutTargetLayout(layout, { x: 190, y: 55 }), {
    insertionIndex: 2,
    tabInsertionIndex: 3,
    slotSizePx: 100,
    orientation: 'horizontal',
  })
  assert.equal(tabInsertionIndexForTearOutTarget(layout, 9), 10)
})
