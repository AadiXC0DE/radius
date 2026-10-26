import assert from 'node:assert/strict'
import test from 'node:test'

import { CodexCanonicalEventNormalizer } from '../../src/main/lib/codex/codex-canonical-events.ts'

test('thread/tokenUsage/updated becomes a context.updated event with per-call and thread totals', () => {
  const normalizer = new CodexCanonicalEventNormalizer('token-usage-test')
  const events = normalizer.normalize({
    method: 'thread/tokenUsage/updated',
    params: {
      threadId: 't1',
      turnId: 'u1',
      tokenUsage: {
        modelContextWindow: 272_000,
        last: { inputTokens: 12_345, cachedInputTokens: 10_000, cacheWriteInputTokens: 500, outputTokens: 678, reasoningOutputTokens: 400, totalTokens: 13_023 },
        total: { inputTokens: 90_000, cachedInputTokens: 70_000, outputTokens: 4_000, reasoningOutputTokens: 2_000, totalTokens: 94_000 },
      },
    },
  })
  assert.equal(events.length, 1)
  assert.equal(events[0].kind, 'context.updated')
  assert.equal(events[0].status, 'completed')
  // usedTokens is the last call's total (current window occupancy), never the
  // thread's cumulative total; cachedTokens counts cache reads and writes.
  assert.deepEqual(events[0].payload, {
    usedTokens: 13_023,
    maxTokens: 272_000,
    inputTokens: 12_345,
    outputTokens: 678,
    cachedTokens: 10_500,
    providerUsage: {
      threadId: 't1',
      last: { inputTokens: 12_345, cachedInputTokens: 10_000, cacheWriteInputTokens: 500, outputTokens: 678, reasoningOutputTokens: 400, totalTokens: 13_023 },
      total: { inputTokens: 90_000, cachedInputTokens: 70_000, outputTokens: 4_000, reasoningOutputTokens: 2_000, totalTokens: 94_000 },
    },
  })
})

test('a token usage notification without a usage body or with a null window is tolerated', () => {
  const normalizer = new CodexCanonicalEventNormalizer('token-usage-test')
  assert.deepEqual(normalizer.normalize({ method: 'thread/tokenUsage/updated', params: { threadId: 't1' } }), [])
  const events = normalizer.normalize({
    method: 'thread/tokenUsage/updated',
    params: { tokenUsage: { modelContextWindow: null, last: { inputTokens: 5, outputTokens: 1, totalTokens: 6 }, total: { totalTokens: 600 } } },
  })
  assert.deepEqual(events[0].payload, { usedTokens: 6, inputTokens: 5, outputTokens: 1,
    providerUsage: { threadId: '', last: { inputTokens: 5, outputTokens: 1, totalTokens: 6 }, total: { totalTokens: 600 } },
  })
})
