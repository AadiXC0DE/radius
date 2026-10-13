import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  COLLAPSED_GROUP_DRAG_OPEN_DELAY_MS,
  PINNED_TAB_REORDER_DISTANCE_PX,
  TAB_GROUP_BOTTOM_ENTRY_CENTER_INSET_PX,
  TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
  TAB_GROUP_BOTTOM_REENTRY_CENTER_INSET_PX,
  TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
  TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
  TAB_GROUP_TOP_EXIT_CENTER_INSET_PX,
  TAB_GROUP_TOP_REENTRY_CENTER_INSET_PX,
  TAB_REORDER_ADVANCE_PX,
  TAB_REORDER_DISTANCE_PX,
  TAB_REORDER_REVERSE_HYSTERESIS_PX,
  TAB_TEAR_OUT_DISTANCE_PX,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-constants.ts'

const fixturePath = resolve(
  import.meta.dirname,
  '../../native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/tab-interaction-conformance.json',
)

type Fixture = {
  version: number
  policy: {
    normalActivationDistance: number
    pinnedActivationDistance: number
    reorderAdvanceDistance: number
    reverseHysteresisDistance: number
    collapsedGroupOpenDelayMilliseconds: number
    tearOutDistance: number
    groupBottomExitCenterOffset: number
    groupBottomReentryCenterInset: number
    groupDraggedSlotBoundaryOffset: number
    groupTopEntryCenterInset: number
    groupTopExitCenterInset: number
    groupTopReentryCenterInset: number
    groupBottomEntryCenterInset: number
  }
  traces: unknown[]
}

test('native tab interaction policy matches the Radius sidebar axioms', () => {
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as Fixture
  assert.equal(fixture.version, 1)
  assert.ok(fixture.traces.length >= 4)
  assert.deepEqual(fixture.policy, {
    normalActivationDistance: TAB_REORDER_DISTANCE_PX,
    pinnedActivationDistance: PINNED_TAB_REORDER_DISTANCE_PX,
    reorderAdvanceDistance: TAB_REORDER_ADVANCE_PX,
    reverseHysteresisDistance: TAB_REORDER_REVERSE_HYSTERESIS_PX,
    collapsedGroupOpenDelayMilliseconds: COLLAPSED_GROUP_DRAG_OPEN_DELAY_MS,
    tearOutDistance: TAB_TEAR_OUT_DISTANCE_PX,
    groupBottomExitCenterOffset: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
    groupBottomReentryCenterInset: TAB_GROUP_BOTTOM_REENTRY_CENTER_INSET_PX,
    groupDraggedSlotBoundaryOffset: TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
    groupTopEntryCenterInset: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
    groupTopExitCenterInset: TAB_GROUP_TOP_EXIT_CENTER_INSET_PX,
    groupTopReentryCenterInset: TAB_GROUP_TOP_REENTRY_CENTER_INSET_PX,
    groupBottomEntryCenterInset: TAB_GROUP_BOTTOM_ENTRY_CENTER_INSET_PX,
  })
})
