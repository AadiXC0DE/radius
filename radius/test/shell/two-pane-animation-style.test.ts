import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getAnimatedStyle,
  TWO_PANE_CLOSE_DURATION_MS,
  TWO_PANE_OPEN_DURATION_MS,
  TWO_PANE_TIMING_FUNCTION,
} from '../../src/renderer/features/shell/lib/two-pane-animation-style.ts'

test('getAnimatedStyle uses opening duration and willChange while opening', () => {
  const style = getAnimatedStyle('opening', 'transform')
  assert.equal(style.transitionProperty, 'transform')
  assert.equal(style.transitionDuration, `${TWO_PANE_OPEN_DURATION_MS}ms`)
  assert.equal(style.transitionTimingFunction, TWO_PANE_TIMING_FUNCTION)
  assert.equal(style.willChange, 'transform')
})

test('getAnimatedStyle uses closing duration and willChange while closing', () => {
  const style = getAnimatedStyle('closing', 'width')
  assert.equal(style.transitionProperty, 'width')
  assert.equal(style.transitionDuration, `${TWO_PANE_CLOSE_DURATION_MS}ms`)
  assert.equal(style.willChange, 'width')
})

test('getAnimatedStyle zeroes the duration in steady states', () => {
  for (const state of ['open', 'closed'] as const) {
    const style = getAnimatedStyle(state, 'transform')
    assert.equal(style.transitionDuration, '0ms')
    assert.equal(style.willChange, 'auto')
  }
})

test('getAnimatedStyle threads the property string through unchanged', () => {
  const style = getAnimatedStyle('opening', 'margin, border-radius, box-shadow, height')
  assert.equal(style.transitionProperty, 'margin, border-radius, box-shadow, height')
  assert.equal(style.willChange, 'margin, border-radius, box-shadow, height')
})
