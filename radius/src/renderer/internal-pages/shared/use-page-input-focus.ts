import * as React from 'react'
import { PageInputFocus } from './page-input-focus'

export function usePageInputFocus(options: {
  enabled?: boolean
  focusDefault: () => void
  cancelPendingFocus?: () => void
  isBlocked?: () => boolean
}): () => void {
  const optionsRef = React.useRef(options)
  React.useLayoutEffect(() => { optionsRef.current = options }, [options])
  const controllerRef = React.useRef<PageInputFocus | null>(null)
  React.useLayoutEffect(() => {
    if (options.enabled === false) return
    const controller = new PageInputFocus(document,
      () => optionsRef.current.focusDefault(),
      () => optionsRef.current.isBlocked?.() ?? false,
      () => optionsRef.current.cancelPendingFocus?.())
    controllerRef.current = controller
    const stop = controller.start()
    return () => { controllerRef.current = null; stop() }
  }, [options.enabled])
  return React.useCallback(() => controllerRef.current?.restore(), [])
}
