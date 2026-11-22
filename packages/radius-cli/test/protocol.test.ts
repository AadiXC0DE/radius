import assert from 'node:assert/strict'
import test from 'node:test'

import {
  decodeGroupId,
  decodeTabId,
  decodeWindowId,
  encodeGroupId,
  encodeTabId,
  encodeWindowId,
  RADIUS_AUTOMATION_CAPABILITIES,
  RADIUS_AUTOMATION_EVENT_SCHEMA_VERSION,
} from '../src/protocol.js'

test('public IDs encode canonical identities without a parallel registry', () => {
  assert.equal(decodeTabId(encodeTabId(42)), 42)
  assert.equal(decodeWindowId(encodeWindowId(7)), 7)
  assert.equal(decodeGroupId(encodeGroupId('group/worktree one')), 'group/worktree one')
  assert.equal(decodeTabId('tab_0'), null)
  assert.equal(decodeWindowId('window_nope'), null)
})

test('public capabilities include reusable group creation and tab opening', () => {
  assert.equal(RADIUS_AUTOMATION_EVENT_SCHEMA_VERSION, 1)
  assert.equal(RADIUS_AUTOMATION_CAPABILITIES['events.subscribe'], 1)
  assert.equal(RADIUS_AUTOMATION_CAPABILITIES['groups.create'], 1)
  assert.equal(RADIUS_AUTOMATION_CAPABILITIES['tabs.open'], 1)
  assert.equal(RADIUS_AUTOMATION_CAPABILITIES['tabs.openProjectChat'], 1)
  for (const capability of ['tabs.move', 'groups.move', 'spaces.list', 'spaces.get']) {
    assert.equal(RADIUS_AUTOMATION_CAPABILITIES[capability], 1)
  }
})
