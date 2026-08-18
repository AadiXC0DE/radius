import * as React from 'react'

/**
 * Park the latest value of `value` in a `MutableRefObject` so callbacks
 * created in render-time-stable closures (event subscriptions, async
 * callbacks, third-party adapters) can read the freshest value without
 * re-subscribing.
 *
 * The assignment happens in the render body rather than inside a
 * `useEffect`. This is intentional and the safer choice in concurrent
 * mode: an effect that mirrors a prop into a ref can be skipped when
 * React discards a render (e.g. a Suspense retry) — the ref then holds
 * a stale value the next time a callback fires. Writing the ref during
 * render guarantees the captured callback always sees the value
 * associated with the most recent commit.
 *
 * IMPORTANT: never read `ref.current` during render. Reads must happen
 * in callbacks, effects, or imperative APIs. Reading during render
 * defeats the point and breaks tearing in concurrent rendering.
 */
export function useLatestRef<T>(value: T): React.MutableRefObject<T> {
  const ref = React.useRef(value)
  ref.current = value
  return ref
}
