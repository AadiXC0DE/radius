import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  getRetryDelay,
  shouldAutoRetry,
  scheduleRetry,
} from '../chat-retry-manager'
import type { ClassifiedChatError } from '../chat-error-classifier'

function makeClassified(overrides: Partial<ClassifiedChatError> = {}): ClassifiedChatError {
  return {
    category: 'provider_outage',
    title: 'Test',
    description: 'Test error',
    retryable: true,
    autoRetry: true,
    autoRetryMaxAttempts: 3,
    retryDelayMs: 3000,
    ...overrides,
  }
}

describe('getRetryDelay', () => {
  it('returns base delay for attempt 0', () => {
    expect(getRetryDelay(3000, 0)).toBe(3000)
  })

  it('doubles delay for each subsequent attempt', () => {
    expect(getRetryDelay(3000, 1)).toBe(6000)
    expect(getRetryDelay(3000, 2)).toBe(12000)
    expect(getRetryDelay(3000, 3)).toBe(24000)
  })

  it('caps at 30 seconds', () => {
    expect(getRetryDelay(3000, 10)).toBe(30000)
  })
})

describe('shouldAutoRetry', () => {
  it('returns true when autoRetry is enabled and under max attempts', () => {
    const classified = makeClassified({ autoRetry: true, autoRetryMaxAttempts: 3 })
    expect(shouldAutoRetry(classified, 0)).toBe(true)
    expect(shouldAutoRetry(classified, 1)).toBe(true)
    expect(shouldAutoRetry(classified, 2)).toBe(true)
  })

  it('returns false when at max attempts', () => {
    const classified = makeClassified({ autoRetry: true, autoRetryMaxAttempts: 3 })
    expect(shouldAutoRetry(classified, 3)).toBe(false)
    expect(shouldAutoRetry(classified, 4)).toBe(false)
  })

  it('returns false when autoRetry is disabled', () => {
    const classified = makeClassified({ autoRetry: false })
    expect(shouldAutoRetry(classified, 0)).toBe(false)
  })
})

describe('scheduleRetry', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('calls callback after delay', () => {
    const callback = vi.fn()
    scheduleRetry(5000, callback)

    expect(callback).not.toHaveBeenCalled()

    vi.advanceTimersByTime(5000)
    expect(callback).toHaveBeenCalledTimes(1)
  })

  it('cleanup cancels the timer', () => {
    const callback = vi.fn()
    const cleanup = scheduleRetry(5000, callback)

    cleanup()
    vi.advanceTimersByTime(10000)

    expect(callback).not.toHaveBeenCalled()
  })
})
