import * as React from 'react'

import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'

export interface TimedFlag {
  /** True between `start()` and the auto-clear timeout (or an explicit `clear()`). */
  active: boolean
  /** Set the flag and (re)arm the auto-clear timer. */
  start: () => void
  /** Cancel any pending timer and set the flag to false. */
  clear: () => void
}

/**
 * Boolean flag that auto-clears after `durationMs`. Use for short-lived
 * UI reservations like the chat-button "opening" slot, where the
 * surrounding state machine should observe `active === true` for a
 * bounded window without callers having to thread timer cleanup
 * themselves.
 *
 *   const opening = useTimedFlag(800)
 *   opening.start()           // active = true; auto-clears in 800ms
 *   opening.clear()           // cancel + active = false
 *
 * `start`/`clear` are stable across renders so they're safe to put in
 * `useCallback` dep arrays. The auto-clear timer is cancelled on
 * unmount and on every fresh `start()` (so re-arming the flag mid-
 * window resets the clock).
 *
 * Reads `durationMs` through a `useLatestRef` so a duration prop change
 * during an active window picks up on the next `start()` without
 * destroying the current timer.
 */
export function useTimedFlag(durationMs: number): TimedFlag {
  const [active, setActive] = React.useState(false)
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const durationRef = useLatestRef(durationMs)

  const cancelTimer = React.useCallback(() => {
    if (timerRef.current === null) return
    clearTimeout(timerRef.current)
    timerRef.current = null
  }, [])

  const clear = React.useCallback(() => {
    cancelTimer()
    setActive(false)
  }, [cancelTimer])

  const start = React.useCallback(() => {
    cancelTimer()
    setActive(true)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      setActive(false)
    }, durationRef.current)
  }, [cancelTimer, durationRef])

  React.useEffect(() => {
    return () => {
      cancelTimer()
    }
  }, [cancelTimer])

  return { active, start, clear }
}
