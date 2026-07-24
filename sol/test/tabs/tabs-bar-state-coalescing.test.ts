import assert from 'node:assert/strict'
import test from 'node:test'

import {
  shouldBypassTabsBarStateCoalescingForReorder,
} from '../../src/renderer/features/tabs/lib/tabs-bar-state-coalescing.ts'

test('same-membership tab reorders bypass sidebar state coalescing', () => {
  assert.equal(
    shouldBypassTabsBarStateCoalescingForReorder([1, 2, 3, 4], [1, 3, 4, 2]),
    true,
  )
  assert.equal(
    shouldBypassTabsBarStateCoalescingForReorder([1, 2, 3, 4], [4, 1, 2, 3]),
    true,
  )
})

test('unchanged, created, closed, or invalid membership stays coalesced', () => {
  assert.equal(
    shouldBypassTabsBarStateCoalescingForReorder([1, 2, 3], [1, 2, 3]),
    false,
  )
  assert.equal(
    shouldBypassTabsBarStateCoalescingForReorder([1, 2, 3], [1, 2, 3, 4]),
    false,
  )
  assert.equal(
    shouldBypassTabsBarStateCoalescingForReorder([1, 2, 3], [1, 3]),
    false,
  )
  assert.equal(
    shouldBypassTabsBarStateCoalescingForReorder([1, 1, 2], [1, 2, 1]),
    false,
  )
})
