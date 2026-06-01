/**
 * Streaming drain controller — pure rate equalizer between a monotonic
 * source string (e.g. `AssistantItem.text` from chat-core) and the
 * `displayText` consumed by the React markdown renderer.
 *
 * Provider-blind by design: the controller adapts to whatever rate the
 * source is filling at, with backpressure-aware proportional drain plus
 * a fast-flush regime when the source has signalled completion.
 *
 * Properties:
 *   - Monotonic: `displayLen` only ever grows.
 *   - Bounded:   `displayLen <= sourceLen` always.
 *   - Steady:    when `bufferDepth ≈ 0` the controller is a near pass-through.
 *   - Absorbing: when bursts land (`bufferDepth >> 0`) drain rate ramps up
 *                proportionally so the backlog clears before the next burst.
 *   - Flushing:  on `isFinal` the controller drains the remaining backlog
 *                within `flushTimeMs` so completion lands quickly.
 *
 * The pure function below contains no React, no DOM, no clocks. The hook in
 * `hooks/useStreamingDrain.ts` wraps it in a RAF loop and React state.
 */

export interface StreamingDrainOptions {
  /** Typewriter floor — drain rate (chars/sec) when buffer is small. */
  minRate?: number
  /** Burst absorption cap — drain rate (chars/sec) when buffer is huge. */
  maxRate?: number
  /** Proportional gain (1/sec): `drainRate = bufferDepth * k`. */
  proportionalK?: number
  /** Target window (ms) to drain remaining backlog once `isFinal` is true. */
  flushTimeMs?: number
}

/**
 * Default tunables. Derivation:
 *
 *   minRate = 30 chars/sec
 *     Comfortable typewriter floor — about 6 words/sec at average English
 *     word length. Below this the reveal looks artificially slow; above it,
 *     the per-word CSS fade overlaps too tightly to read as typing.
 *
 *   maxRate = 300 chars/sec
 *     Burst absorption cap — a 300-char chunk arriving at t=0 fully drains
 *     within ~1 second, so the next burst lands on an empty buffer rather
 *     than queueing visibly. Higher than this and the catch-up reads as a
 *     block dump; lower and Claude/OpenCode-style 60-char/380ms cadence
 *     can't be smoothed.
 *
 *   proportionalK = 2.0/sec
 *     Drain rate scales linearly with the backlog: a 60-char buffer drains
 *     at ~120 chars/sec (still below maxRate), a 150-char buffer drains at
 *     maxRate. Picks a balance where small backlogs stay typewriter-paced
 *     and large ones speed up automatically.
 *
 *   flushTimeMs = 200 ms
 *     Final-state target. When `isFinal` arrives with backlog still queued,
 *     finish within roughly one perceptual blink so completion feels
 *     responsive without skipping the per-word fade animation entirely.
 */
export const DEFAULT_STREAMING_DRAIN_OPTIONS: Required<StreamingDrainOptions> = {
  minRate: 30,
  maxRate: 300,
  proportionalK: 2.0,
  flushTimeMs: 200,
}

export interface NextDisplayLenArgs {
  displayLen: number
  sourceLen: number
  isFinal: boolean
  /** Tick interval in ms since the previous advance. Caller supplies; the
   *  hook caps this to a sane upper bound for tab-resume scenarios. */
  dtMs: number
  opts?: StreamingDrainOptions
}

export interface NextDisplayLenResult {
  /** New display length (already clamped to `[displayLen, sourceLen]`). */
  nextLen: number
  /** Effective drain rate (chars/sec) used to compute this step. Useful for
   *  diagnostics; consumers can ignore it. */
  drainRate: number
}

const clamp = (value: number, lo: number, hi: number): number =>
  Math.min(Math.max(value, lo), hi)

/**
 * Pure controller step. Given the current `displayLen` and the source/state,
 * return the next display length and the drain rate that produced it.
 */
export function nextDisplayLen(args: NextDisplayLenArgs): NextDisplayLenResult {
  const opts = { ...DEFAULT_STREAMING_DRAIN_OPTIONS, ...(args.opts ?? {}) }
  const { displayLen, sourceLen, isFinal, dtMs } = args

  if (sourceLen <= displayLen) {
    return { nextLen: displayLen, drainRate: 0 }
  }
  if (dtMs <= 0) {
    return { nextLen: displayLen, drainRate: 0 }
  }

  const bufferDepth = sourceLen - displayLen

  let drainRate: number
  if (isFinal) {
    // Land the remaining backlog within flushTimeMs (with the typewriter
    // floor honoured so we don't artificially slow tiny final tails).
    const flushRate = (bufferDepth * 1000) / Math.max(opts.flushTimeMs, 1)
    drainRate = Math.max(opts.minRate, flushRate)
  }
  else {
    drainRate = clamp(bufferDepth * opts.proportionalK, opts.minRate, opts.maxRate)
  }

  // Always advance at least 1 char per tick once we've decided to drain — a
  // sub-1-char step would round to 0 and stall the loop on very short ticks.
  const step = Math.max(1, Math.ceil((drainRate * dtMs) / 1000))
  const nextLen = Math.min(sourceLen, displayLen + step)

  return { nextLen, drainRate }
}
