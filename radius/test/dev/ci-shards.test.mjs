import assert from 'node:assert/strict'
import test from 'node:test'

import { balancedShard } from '../../scripts/lib/ci-timings.mjs'

const split = (items, count, cost) => Array.from({ length: count }, (_, index) => balancedShard(items, `${index + 1}/${count}`, cost))

test('every item runs in exactly one shard, in its original order', () => {
  const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  const costs = { a: 5, b: 90, c: 1, d: 40, e: 40, g: 3 }
  const shards = split(items, 3, (item) => costs[item])
  assert.deepEqual(shards.flat().sort(), items)
  for (const shard of shards) assert.deepEqual(shard, items.filter((item) => shard.includes(item)))
})

test('the longest items are spread so no shard carries two of them', () => {
  const costs = { slow1: 300, slow2: 300, fast1: 10, fast2: 10, fast3: 10, fast4: 10 }
  const loads = split(Object.keys(costs), 2, (item) => costs[item])
    .map((shard) => shard.reduce((sum, item) => sum + costs[item], 0))
  assert.deepEqual(loads, [320, 320])
})

test('items with no recorded time count as the median and the split is deterministic', () => {
  const items = ['new-a', 'known-1', 'known-2', 'known-3', 'new-b']
  const costs = { 'known-1': 10, 'known-2': 20, 'known-3': 30 }
  assert.deepEqual(split(items, 2, (item) => costs[item]), split(items, 2, (item) => costs[item]))
  assert.deepEqual(balancedShard(items, undefined, () => 1), items)
  assert.throws(() => balancedShard(items, '3/2', () => 1), /RADIUS_TEST_SHARD/)
})
