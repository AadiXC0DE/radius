import assert from 'node:assert/strict'
import test from 'node:test'

import thinkingLevelIndicator from '@inspector/chat-core/thinking-level-indicator'

const { thinkingLevelIndicatorState } = thinkingLevelIndicator

const solLevels = ['off', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']
  .map((id) => ({ id }))

test('thinking indicator creates one bar for every enabled non-off level', () => {
  assert.deepEqual(thinkingLevelIndicatorState('off', solLevels), {
    filledBars: 0,
    totalBars: 6,
  })
  assert.deepEqual(thinkingLevelIndicatorState('xhigh', solLevels), {
    filledBars: 4,
    totalBars: 6,
  })
  assert.deepEqual(thinkingLevelIndicatorState('max', solLevels), {
    filledBars: 5,
    totalBars: 6,
  })
  assert.deepEqual(thinkingLevelIndicatorState('ultra', solLevels), {
    filledBars: 6,
    totalBars: 6,
  })
})

test('thinking indicator normalizes to each model enabled option set', () => {
  assert.deepEqual(
    thinkingLevelIndicatorState('high', [
      { id: 'off' },
      { id: 'low' },
      { id: 'medium', disabled: true },
      { id: 'high' },
    ]),
    { filledBars: 2, totalBars: 2 },
  )
  assert.deepEqual(
    thinkingLevelIndicatorState('medium', [
      { id: 'low' },
      { id: 'medium' },
      { id: 'high' },
    ]),
    { filledBars: 2, totalBars: 3 },
  )
})
