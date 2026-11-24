import assert from 'node:assert/strict'
import { test } from 'vitest'

import { capOutputForDisplay, DEFAULT_TOOL_OUTPUT_DISPLAY_CAP } from '../output-cap'

test('returns short output unchanged', () => {
  const input = 'hello world\nsecond line'
  const result = capOutputForDisplay(input)
  assert.equal(result.truncated, false)
  assert.equal(result.text, input)
  assert.equal(result.originalLength, input.length)
  assert.equal(result.originalLineCount, 2)
  assert.equal(result.omittedChars, 0)
})

test('caps a multi-MB output to a small head + tail window', () => {
  const big = 'x'.repeat(2_000_000)
  const result = capOutputForDisplay(big)
  assert.equal(result.truncated, true)
  assert.equal(result.originalLength, 2_000_000)
  assert.ok(result.text.length < 100_000, `expected capped text, got ${result.text.length}`)
  assert.ok(result.omittedChars > 1_900_000)
})

test('keeps the start and end of the original content', () => {
  const big = 'START_MARKER\n' + 'y'.repeat(1_000_000) + '\nEND_MARKER'
  const result = capOutputForDisplay(big)
  assert.equal(result.truncated, true)
  assert.ok(result.text.startsWith('START_MARKER'))
  assert.ok(result.text.endsWith('END_MARKER'))
})

test('respects custom threshold and head/tail sizes', () => {
  const input = 'a'.repeat(1_000)
  const result = capOutputForDisplay(input, {
    thresholdChars: 100,
    headChars: 20,
    tailChars: 10,
    headLines: 100,
    tailLines: 100,
    marker: '<<cut>>',
  })
  assert.equal(result.truncated, true)
  assert.equal(result.text, `${'a'.repeat(20)}<<cut>>${'a'.repeat(10)}`)
  assert.equal(result.omittedChars, 1_000 - 30)
})

test('does not cap when head + tail would cover the whole string', () => {
  const input = 'b'.repeat(150)
  const result = capOutputForDisplay(input, {
    thresholdChars: 100,
    headChars: 100,
    tailChars: 100,
    headLines: 100,
    tailLines: 100,
  })
  assert.equal(result.truncated, false)
  assert.equal(result.text, input)
})

test('caps by line count even when under the char head limit', () => {
  const input = Array.from({ length: 5_000 }, (_unused, index) => `line-${index}`).join('\n')
  const result = capOutputForDisplay(input, {
    thresholdChars: 100,
    headChars: 1_000_000,
    tailChars: 1_000_000,
    headLines: 10,
    tailLines: 5,
    marker: '\n--cut--\n',
  })
  assert.equal(result.truncated, true)
  assert.ok(result.text.startsWith('line-0\n'))
  assert.ok(result.text.includes('line-9'))
  assert.ok(!result.text.includes('line-2500'))
  assert.ok(result.text.trimEnd().endsWith('line-4999'))
})

test('handles non-string input defensively', () => {
  // @ts-expect-error intentionally passing a non-string
  const result = capOutputForDisplay(undefined)
  assert.equal(result.truncated, false)
  assert.equal(result.text, '')
  assert.equal(result.originalLength, 0)
})

test('default marker is present in capped output', () => {
  const result = capOutputForDisplay('z'.repeat(500_000))
  assert.equal(result.truncated, true)
  assert.ok(result.text.includes(DEFAULT_TOOL_OUTPUT_DISPLAY_CAP.marker))
})

test('default cap bites just above the threshold (head + tail < threshold)', () => {
  // Regression guard: the head + tail budget must stay below the threshold so a
  // payload only modestly larger than the threshold is still truncated. If the
  // window ever grows past the threshold this input would pass through untouched.
  const justOver = 'q'.repeat(DEFAULT_TOOL_OUTPUT_DISPLAY_CAP.thresholdChars + 1_000)
  const result = capOutputForDisplay(justOver)
  assert.equal(result.truncated, true)
  assert.ok(
    result.text.length < justOver.length,
    `expected capped text shorter than input, got ${result.text.length}`,
  )
  assert.ok(
    DEFAULT_TOOL_OUTPUT_DISPLAY_CAP.headChars + DEFAULT_TOOL_OUTPUT_DISPLAY_CAP.tailChars <
      DEFAULT_TOOL_OUTPUT_DISPLAY_CAP.thresholdChars,
    'head + tail budget must stay below the threshold',
  )
})
