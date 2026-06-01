import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createDefaultTerminalTabs,
  getTerminalTabCloseState,
} from '../../src/renderer/features/terminal/terminal-tabs-state.ts'

const first = { instanceId: 'default', ordinal: 1 }
const second = { instanceId: 'terminal-2', ordinal: 2 }
const third = { instanceId: 'terminal-3', ordinal: 3 }

test('closing the last terminal tab hides the dock without changing tab state', () => {
  assert.deepEqual(
    getTerminalTabCloseState([first], first.instanceId, first.instanceId),
    {
      activeInstanceId: first.instanceId,
      shouldHide: true,
      tabs: [first],
    },
  )
})

test('closing the active terminal tab selects the previous tab', () => {
  assert.deepEqual(
    getTerminalTabCloseState([first, second, third], second.instanceId, second.instanceId),
    {
      activeInstanceId: first.instanceId,
      shouldHide: false,
      tabs: [first, third],
    },
  )
})

test('closing an inactive terminal tab preserves the active tab', () => {
  assert.deepEqual(
    getTerminalTabCloseState([first, second, third], third.instanceId, first.instanceId),
    {
      activeInstanceId: third.instanceId,
      shouldHide: false,
      tabs: [second, third],
    },
  )
})

test('default terminal tabs start with a single default instance', () => {
  assert.deepEqual(createDefaultTerminalTabs(), [first])
})
