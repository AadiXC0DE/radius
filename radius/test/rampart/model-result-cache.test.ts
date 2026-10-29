import test from 'node:test'
import assert from 'node:assert/strict'
import { ModelResultCache } from '../../src/main/features/rampart/model-result-cache'

test('verdict reuse requires identical full text and cannot be mutated by a caller', () => {
  const cache = new ModelResultCache()
  const text = 'Email: fictional@example.net'
  const verdict = { spans: [{ start: 7, end: text.length }] }
  cache.put(text, verdict)
  verdict.spans[0].end = 8
  const first = cache.get(text)!
  assert.deepEqual(first.spans, [{ start: 7, end: text.length }])
  first.spans.length = 0
  assert.equal(cache.get(text)!.spans.length, 1)
  for (const changed of ['Email: public', text + 'x', text.toUpperCase(), text.slice(7)]) assert.equal(cache.get(changed), undefined)
})

test('LRU eviction is bounded by both count and charged memory; oversized entries are not retained', () => {
  const cache = new ModelResultCache(1024, 2)
  cache.put('a', { spans: [] }); cache.put('b', { spans: [] })
  cache.get('a'); cache.put('c', { spans: [] })
  assert.equal(cache.get('b'), undefined)
  assert.deepEqual(cache.get('a'), { spans: [] })
  cache.put('d'.repeat(260), { spans: [] })
  assert.equal(cache.get('c'), undefined)
  assert.equal(cache.get('a'), undefined)
  cache.put('x'.repeat(1000), { spans: [] })
  assert.equal(cache.get('x'.repeat(1000)), undefined)
  cache.clear()
  assert.equal(cache.get('d'.repeat(260)), undefined)
})
