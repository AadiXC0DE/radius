import * as React from 'react'

import { useLatestRef } from './use-latest-ref'

/**
 * Run the latest callback only when the component actually unmounts.
 *
 * Keeping the effect subscription stable is important for teardown callbacks:
 * a normal dependency cleanup during a re-render is not an unmount.
 */
export function useUnmountCallback(callback: () => void): void {
  const callbackRef = useLatestRef(callback)
  const invokeLatestCallback = React.useCallback(() => {
    callbackRef.current()
  }, [callbackRef])

  React.useEffect(() => {
    return invokeLatestCallback
  }, [invokeLatestCallback])
}
