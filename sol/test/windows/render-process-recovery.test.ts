import assert from 'node:assert/strict'
import test from 'node:test'

import {
  planRenderProcessRecovery,
  pruneRecoveryAttempts,
  RENDER_PROCESS_RECOVERY_MAX_ATTEMPTS,
  RENDER_PROCESS_RECOVERY_WINDOW_MS,
} from '../../src/main/windows/render-process-recovery'

test('recovers from a crashed renderer', () => {
  const decision = planRenderProcessRecovery({ reason: 'crashed', recentAttempts: [], now: 1_000 })
  assert.equal(decision.recover, true)
  assert.equal(decision.outcome, 'recoverable')
  assert.equal(decision.attemptsInWindow, 0)
})

test('recovers from oom, launch-failed and integrity-failure', () => {
  for (const reason of ['oom', 'launch-failed', 'integrity-failure']) {
    const decision = planRenderProcessRecovery({ reason, recentAttempts: [], now: 0 })
    assert.equal(decision.recover, true, `expected ${reason} to be recoverable`)
  }
})

test('does not auto-recover from intentional or non-crash exits', () => {
  for (const reason of ['clean-exit', 'killed', 'abnormal-exit', 'unknown-reason']) {
    const decision = planRenderProcessRecovery({ reason, recentAttempts: [], now: 0 })
    assert.equal(decision.recover, false, `expected ${reason} to be skipped`)
    assert.equal(decision.outcome, 'non-recoverable-reason')
  }
})

test('stops after max attempts within the window (anti crash-loop)', () => {
  const now = 100_000
  const recent = Array.from(
    { length: RENDER_PROCESS_RECOVERY_MAX_ATTEMPTS },
    (_unused, index) => now - index * 1_000,
  )
  const decision = planRenderProcessRecovery({ reason: 'crashed', recentAttempts: recent, now })
  assert.equal(decision.recover, false)
  assert.equal(decision.outcome, 'attempts-exhausted')
  assert.equal(decision.attemptsInWindow, RENDER_PROCESS_RECOVERY_MAX_ATTEMPTS)
})

test('recovers again once earlier attempts age out of the window', () => {
  const now = 1_000_000
  const stale = [
    now - RENDER_PROCESS_RECOVERY_WINDOW_MS - 1,
    now - RENDER_PROCESS_RECOVERY_WINDOW_MS - 5_000,
  ]
  const decision = planRenderProcessRecovery({ reason: 'crashed', recentAttempts: stale, now })
  assert.equal(decision.recover, true)
  assert.equal(decision.attemptsInWindow, 0)
})

test('pruneRecoveryAttempts keeps in-window timestamps and drops stale ones', () => {
  const now = 1_000_000
  const kept = now - 1_000
  const dropped = now - RENDER_PROCESS_RECOVERY_WINDOW_MS - 1
  assert.deepEqual(pruneRecoveryAttempts([kept, dropped], now), [kept])
})
