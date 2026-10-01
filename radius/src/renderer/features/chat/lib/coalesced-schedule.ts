/**
 * Schedule a callback to run once, soon, in a way that does NOT depend on the
 * document actually painting.
 *
 * `requestAnimationFrame` is a *presentation* primitive: the browser only
 * services rAF callbacks while the document is producing frames. A document
 * that is hidden, occluded, or simply not repainting (e.g. a host shell whose
 * visible content lives in a separate contentview) can have its rAF callbacks
 * starved indefinitely. Using rAF to schedule non-visual work — flushing a
 * streamed-event queue, publishing store updates — therefore stalls streaming
 * whenever that document stops painting.
 *
 * This helper fires via `setTimeout` (a macrotask that runs regardless of
 * paint, even when the document is hidden — only throttled to ~1s in the
 * background, never paused) and ALSO via `requestAnimationFrame` when
 * available. Whichever fires first runs the callback and cancels the other, so
 * we keep frame-aligned coalescing while the document is painting and fall back
 * to timer cadence the moment it is not.
 */
export interface CoalescedSchedule {
  /** Cancel the pending callback if it has not run yet. */
  cancel(): void
}

const FALLBACK_DELAY_MS = 16

export function scheduleCoalesced(callback: () => void): CoalescedSchedule {
  let done = false
  let rafId: number | null = null
  let timerId: ReturnType<typeof setTimeout> | null = null

  const clear = () => {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId)
    }
    if (timerId !== null) {
      clearTimeout(timerId)
    }
    rafId = null
    timerId = null
  }

  const run = () => {
    if (done) return
    done = true
    clear()
    callback()
  }

  // A hidden document has nothing to coalesce against: no frames are produced,
  // and Chromium aligns its timers to one-second wake-ups, so the 16 ms
  // fallback below can hold a batch for up to a second. A MessageChannel
  // message is a plain macrotask that hidden pages do not throttle, so flush on
  // the next turn of the event loop instead.
  if (
    typeof document !== 'undefined' &&
    document.visibilityState === 'hidden' &&
    typeof MessageChannel === 'function'
  ) {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      channel.port1.close()
      run()
    }
    channel.port2.postMessage(null)
    return {
      cancel() {
        if (done) return
        done = true
        channel.port1.close()
      },
    }
  }

  // setTimeout always fires, even when the document is not painting. This is
  // the correctness guarantee.
  timerId = setTimeout(run, FALLBACK_DELAY_MS)
  // rAF fires sooner (frame-aligned) while the document is actually painting.
  if (typeof requestAnimationFrame === 'function') {
    rafId = requestAnimationFrame(run)
  }

  return {
    cancel() {
      if (done) return
      done = true
      clear()
    },
  }
}
