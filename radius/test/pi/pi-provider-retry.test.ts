import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  isPiProviderRateLimitError,
  parsePiProviderRateLimitError,
  parseRetryAfterMs,
} from '../../src/main/lib/pi/pi-provider-errors.ts'
import {
  formatProviderRetryNotice,
  PiProviderRetryCoordinator,
  providerRetryKey,
  type PiProviderRetryState,
} from '../../src/main/lib/agent-runtime/host/pi-provider-retry.ts'

test('Pi provider rate-limit parser handles OpenAI TPM retry hints', () => {
  const parsed = parsePiProviderRateLimitError(
    'Rate limit reached for gpt-5.5 in organization org on tokens per min (TPM): Limit 4000000, Used 3999900. Please try again in 3.368s.',
  )

  assert.equal(parsed?.type, 'rate_limit')
  assert.equal(parsed?.retryAfterMs, 3368)
})

test('Pi provider rate-limit parser handles millisecond retry hints and clamps negatives', () => {
  assert.equal(parseRetryAfterMs('Please try again in 212ms.'), 212)
  assert.equal(parseRetryAfterMs('retry-after: -5 seconds'), 0)
})

test('Pi provider rate-limit parser ignores ordinary provider errors', () => {
  assert.equal(isPiProviderRateLimitError('Provider request failed: invalid image_url'), false)
  assert.equal(parsePiProviderRateLimitError('WebSocket closed 1000'), null)
})

test('Pi provider retry coordinator shares cooldown by provider and model', () => {
  let now = 1_000
  const coordinator = new PiProviderRetryCoordinator({
    maxRetries: 3,
    maxPausedMs: 10_000,
    baseDelayMs: 1_000,
    maxDelayMs: 8_000,
    jitterRatio: 0,
  }, () => now, () => 0)
  const key = providerRetryKey('openai', 'gpt-5.5')
  const state: PiProviderRetryState = { attempts: 0, pausedMs: 0 }

  const first = coordinator.planRetry(key, state, {
    type: 'rate_limit',
    message: 'Rate limit reached. Please try again in 3.368s.',
    retryAfterMs: 3_368,
  })
  assert.equal(first.exhausted, false)
  if (first.exhausted) throw new Error('unexpected exhaustion')
  assert.equal(first.delayMs, 3_368)
  assert.equal(first.pausedMsAfterDelay, 3_368)

  state.attempts = first.attempt
  state.pausedMs = first.pausedMsAfterDelay
  now += 1_000

  const second = coordinator.planRetry(key, state, {
    type: 'rate_limit',
    message: 'Rate limit reached. Please try again in 100ms.',
    retryAfterMs: 100,
  })
  assert.equal(second.exhausted, false)
  if (second.exhausted) throw new Error('unexpected exhaustion')
  assert.equal(second.delayMs, 2_368)
})

test('Pi provider retry notice is transcript-friendly status text', () => {
  assert.equal(
    formatProviderRetryNotice({
      key: 'openai/gpt-5.5',
      attempt: 1,
      maxRetries: 10,
      delayMs: 3368,
      pausedMs: 3368,
    }),
    'Waiting for model capacity; retrying in 3.4s (attempt 1/10).',
  )
})

test('Pi provider retry coordinator can share cooldown across processes through an append ledger', () => {
  let now = 1_000
  const cooldownFile = join(mkdtempSync(join(tmpdir(), 'radius-pi-provider-retry-')), 'cooldowns.jsonl')
  const policy = {
    maxRetries: 3,
    maxPausedMs: 10_000,
    baseDelayMs: 1_000,
    maxDelayMs: 8_000,
    jitterRatio: 0,
  }
  const key = providerRetryKey('openai', 'gpt-5.5')
  const firstCoordinator = new PiProviderRetryCoordinator(policy, () => now, () => 0, cooldownFile)

  const first = firstCoordinator.planRetry(key, { attempts: 0, pausedMs: 0 }, {
    type: 'rate_limit',
    message: 'Rate limit reached. Please try again in 3.368s.',
    retryAfterMs: 3_368,
  })
  assert.equal(first.exhausted, false)
  if (first.exhausted) throw new Error('unexpected exhaustion')

  now += 1_000
  const secondCoordinator = new PiProviderRetryCoordinator(policy, () => now, () => 0, cooldownFile)
  assert.equal(secondCoordinator.cooldownDelayMs(key), 2_368)
})

test('Pi provider retry coordinator exhausts on retry and pause budgets', () => {
  const byRetries = new PiProviderRetryCoordinator({
    maxRetries: 1,
    maxPausedMs: 10_000,
    baseDelayMs: 1_000,
    maxDelayMs: 8_000,
    jitterRatio: 0,
  }, () => 0, () => 0)

  assert.equal(byRetries.planRetry('openai/gpt-5.5', {
    attempts: 1,
    pausedMs: 1_000,
  }, {
    type: 'rate_limit',
    message: 'Rate limit reached.',
    retryAfterMs: null,
  }).exhausted, true)

  const byPauseBudget = new PiProviderRetryCoordinator({
    maxRetries: 3,
    maxPausedMs: 500,
    baseDelayMs: 1_000,
    maxDelayMs: 8_000,
    jitterRatio: 0,
  }, () => 0, () => 0)

  assert.equal(byPauseBudget.planRetry('openai/gpt-5.5', {
    attempts: 0,
    pausedMs: 0,
  }, {
    type: 'rate_limit',
    message: 'Rate limit reached.',
    retryAfterMs: null,
  }).exhausted, true)
})
