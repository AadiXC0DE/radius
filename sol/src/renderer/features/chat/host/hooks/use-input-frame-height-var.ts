import * as React from 'react'

interface UseInputFrameHeightVarArgs {
  surfaceRef: React.RefObject<HTMLDivElement | null>
  inputFrameRef: React.RefObject<HTMLDivElement | null>
  isFullscreen: boolean
  bottomInsetExtra?: number
}

/**
 * Publish the chat composer's measured height as the
 * `--chat-transcript-bottom-inset` CSS custom property on the
 * surface root, so the transcript can reserve scroll padding equal
 * to the floating input frame's height in fullscreen mode.
 *
 * No-ops when `isFullscreen` is `false` (the docked layout uses a
 * static flex layout instead) and when `ResizeObserver` is
 * unavailable (the initial measurement still runs synchronously
 * inside `useLayoutEffect`).
 */
export function useInputFrameHeightVar({
  surfaceRef,
  inputFrameRef,
  isFullscreen,
  bottomInsetExtra = 0,
}: UseInputFrameHeightVarArgs): void {
  React.useLayoutEffect(() => {
    if (!isFullscreen) return

    const inputFrame = inputFrameRef.current
    if (!inputFrame) return

    const sync = () => {
      const nextHeight = Math.ceil(inputFrame.getBoundingClientRect().height)
      surfaceRef.current?.style.setProperty(
        '--chat-transcript-bottom-inset',
        `${Math.max(nextHeight + bottomInsetExtra + 16, 96)}px`,
      )
    }

    sync()

    if (typeof ResizeObserver === 'undefined') return
    const resizeObserver = new ResizeObserver(sync)
    resizeObserver.observe(inputFrame)
    return () => resizeObserver.disconnect()
  }, [bottomInsetExtra, inputFrameRef, isFullscreen, surfaceRef])
}
