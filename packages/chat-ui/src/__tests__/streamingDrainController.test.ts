import { describe, expect, it } from 'vitest'

import {
  DEFAULT_STREAMING_DRAIN_OPTIONS,
  nextDisplayLen,
} from '../helpers/streamingDrainController'

describe('streamingDrainController.nextDisplayLen', () => {
  it('returns displayLen unchanged when sourceLen <= displayLen', () => {
    const result = nextDisplayLen({
      displayLen: 10,
      sourceLen: 10,
      isFinal: false,
      dtMs: 16,
    })
    expect(result.nextLen).toBe(10)
    expect(result.drainRate).toBe(0)
  })

  it('returns displayLen unchanged when dtMs <= 0', () => {
    const result = nextDisplayLen({
      displayLen: 10,
      sourceLen: 100,
      isFinal: false,
      dtMs: 0,
    })
    expect(result.nextLen).toBe(10)
    expect(result.drainRate).toBe(0)
  })

  it('advances at least 1 char on small buffers (typewriter floor)', () => {
    // Tiny backlog (4 chars) at the default proportional gain would drain at
    // 4 * 2.0 = 8 chars/sec — below minRate=30. The controller clamps to the
    // floor and the integer-step rule forces ceil(30 * 16 / 1000) = 1 char.
    const result = nextDisplayLen({
      displayLen: 0,
      sourceLen: 4,
      isFinal: false,
      dtMs: 16,
    })
    expect(result.nextLen).toBeGreaterThanOrEqual(1)
    expect(result.nextLen).toBeLessThanOrEqual(4)
    expect(result.drainRate).toBe(DEFAULT_STREAMING_DRAIN_OPTIONS.minRate)
  })

  it('clamps drain rate to maxRate on large bursts', () => {
    // Large backlog (300 chars) at proportionalK=2 would want 600 chars/sec —
    // clamps to maxRate=300. Step = ceil(300 * 16 / 1000) = 5 chars.
    const result = nextDisplayLen({
      displayLen: 0,
      sourceLen: 300,
      isFinal: false,
      dtMs: 16,
    })
    expect(result.drainRate).toBe(DEFAULT_STREAMING_DRAIN_OPTIONS.maxRate)
    expect(result.nextLen).toBe(5)
  })

  it('uses flush regime when isFinal is true', () => {
    // 60 chars left, flushTimeMs=200 → flushRate = 60 * 1000 / 200 = 300 c/s.
    // Step = ceil(300 * 16 / 1000) = 5.
    const result = nextDisplayLen({
      displayLen: 0,
      sourceLen: 60,
      isFinal: true,
      dtMs: 16,
    })
    expect(result.drainRate).toBe(300)
    expect(result.nextLen).toBe(5)
  })

  it('flush regime still respects the typewriter floor on tiny tails', () => {
    // 1-char tail with isFinal=true: flushRate = 1*1000/200 = 5 c/s, below
    // floor 30 c/s, so floor wins and step = ceil(30*16/1000) = 1.
    const result = nextDisplayLen({
      displayLen: 0,
      sourceLen: 1,
      isFinal: true,
      dtMs: 16,
    })
    expect(result.drainRate).toBe(DEFAULT_STREAMING_DRAIN_OPTIONS.minRate)
    expect(result.nextLen).toBe(1)
  })

  it('never advances past sourceLen', () => {
    // dt = 100ms at floor would step ceil(30*100/1000) = 3 chars. Cap to source.
    const result = nextDisplayLen({
      displayLen: 8,
      sourceLen: 9,
      isFinal: false,
      dtMs: 100,
    })
    expect(result.nextLen).toBe(9)
  })

  it('is monotonic — successive calls only advance forward and reach sourceLen', () => {
    let displayLen = 0
    const sourceLen = 200
    let lastLen = displayLen
    // 200 ticks × 16ms ≈ 3.2s. Big initial burst (drainRate clamped to
    // maxRate=300) drains ~150 chars in 30 ticks, then proportional decay
    // tails off until the typewriter floor (30 c/s, 1 char/tick) lands the
    // last few chars. Generous bound — testing the property, not the rate.
    for (let i = 0; i < 200; i += 1) {
      const result = nextDisplayLen({
        displayLen,
        sourceLen,
        isFinal: false,
        dtMs: 16,
      })
      expect(result.nextLen).toBeGreaterThanOrEqual(lastLen)
      expect(result.nextLen).toBeLessThanOrEqual(sourceLen)
      lastLen = result.nextLen
      displayLen = result.nextLen
      if (displayLen === sourceLen) break
    }
    expect(displayLen).toBe(sourceLen)
  })

  it('honours custom opts overriding defaults', () => {
    const result = nextDisplayLen({
      displayLen: 0,
      sourceLen: 1000,
      isFinal: false,
      dtMs: 16,
      opts: { maxRate: 50 },
    })
    expect(result.drainRate).toBe(50)
    expect(result.nextLen).toBe(1) // ceil(50 * 16 / 1000) = 1
  })
})
