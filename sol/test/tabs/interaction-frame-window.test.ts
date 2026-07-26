import assert from 'node:assert/strict'
import test from 'node:test'

import { interactionFrameDurations } from '../../scripts/lib/interaction-frame-window.mjs'

test('interaction frame windows compare the same command-anchored interval', () => {
  const lowCardinality = interactionFrameDurations(
    [7521.5, 7528.1, 7535.5, 7541.1, 7563.3, 7568.9, 7576.8, 7584.1, 7591, 7598],
    7527.3,
    64,
    7694.8,
  )
  const highCardinality = interactionFrameDurations(
    [14500, 14514.3, 14520.8, 14527.8, 14555.6, 14562.5, 14568.1, 14576],
    14509.6,
    64,
    14610.8,
  )

  assert.ok(Math.abs(Math.max(...lowCardinality) - 22.2) < 0.001)
  assert.ok(Math.abs(Math.max(...highCardinality) - 27.8) < 0.001)
  assert.equal(lowCardinality.length, 9)
  assert.equal(highCardinality.length, 7)
})

test('interaction frame windows include a censored outstanding frame', () => {
  assert.deepEqual(
    interactionFrameDurations([100, 108], 101, 32, 125),
    [8, 17],
  )
})
