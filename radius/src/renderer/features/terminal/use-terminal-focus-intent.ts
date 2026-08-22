import * as React from 'react'

export interface TerminalFocusIntent {
  cancelTerminalFocus: () => void
  requestTerminalFocus: () => void
  terminalFocusRequestId: number | null
}

/**
 * Records explicit user intent separately from terminal readiness. A request
 * survives lazy mounting, while cancellation prevents a late mount from
 * reclaiming focus after the user has moved back to another surface.
 */
export function useTerminalFocusIntent(): TerminalFocusIntent {
  const nextRequestIdRef = React.useRef(0)
  const [terminalFocusRequestId, setTerminalFocusRequestId] = React.useState<number | null>(null)

  const requestTerminalFocus = React.useCallback(() => {
    nextRequestIdRef.current += 1
    setTerminalFocusRequestId(nextRequestIdRef.current)
  }, [])

  const cancelTerminalFocus = React.useCallback(() => {
    setTerminalFocusRequestId(null)
  }, [])

  return {
    cancelTerminalFocus,
    requestTerminalFocus,
    terminalFocusRequestId,
  }
}

interface ConsumeTerminalFocusIntentOptions {
  focus: () => boolean
  focusRequestId: number | null | undefined
  ready: boolean
}

/** Consume each explicit request at most once, after its terminal is ready. */
export function useConsumeTerminalFocusIntent({
  focus,
  focusRequestId,
  ready,
}: ConsumeTerminalFocusIntentOptions): void {
  const consumedRequestIdRef = React.useRef<number | null>(null)

  React.useLayoutEffect(() => {
    if (
      !ready ||
      focusRequestId === null ||
      focusRequestId === undefined ||
      consumedRequestIdRef.current === focusRequestId
    ) {
      return
    }

    if (focus()) {
      consumedRequestIdRef.current = focusRequestId
    }
  }, [focus, focusRequestId, ready])
}
