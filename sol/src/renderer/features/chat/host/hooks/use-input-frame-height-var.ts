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
  const startBottomRef = React.useRef<{
    bottomOffset: number
    surfaceHeight: number
    value: number
  } | null>(null)

  React.useLayoutEffect(() => {
    if (!isFullscreen) return

    const inputFrame = inputFrameRef.current
    if (!inputFrame) return

    const sync = () => {
      const surface = surfaceRef.current
      if (!surface) return

      const inputFrameHeight = inputFrame.getBoundingClientRect().height
      const nextHeight = Math.ceil(inputFrameHeight)
      const surfaceHeight = surface.getBoundingClientRect().height || window.innerHeight
      const inputFrameStyle = window.getComputedStyle(inputFrame)
      const bottomOffset = Number.parseFloat(inputFrameStyle.bottom)
      const safeBottomOffset = Number.isFinite(bottomOffset) ? bottomOffset : 0
      const startBottom = startBottomRef.current
      const shouldRecalculateStartBottom =
        !startBottom
        || Math.abs(startBottom.surfaceHeight - surfaceHeight) > 1
        || Math.abs(startBottom.bottomOffset - safeBottomOffset) > 1
      const pixelAlignedStartBottom = shouldRecalculateStartBottom
        ? (() => {
            const startCenterY = Math.min(390, Math.max(290, surfaceHeight * 0.45))
            const pixelAlignedStartTop = Math.round(startCenterY - inputFrameHeight / 2)
            const nextStartBottom = pixelAlignedStartTop + inputFrameHeight
            startBottomRef.current = {
              bottomOffset: safeBottomOffset,
              surfaceHeight,
              value: nextStartBottom,
            }
            return nextStartBottom
          })()
        : startBottom.value
      const restingInputBottom = surfaceHeight - safeBottomOffset
      const startTranslateY = pixelAlignedStartBottom - restingInputBottom

      surface.style.setProperty('--chat-input-frame-height', `${nextHeight}px`)
      surface.style.setProperty('--chat-input-frame-half-height', `${nextHeight / 2}px`)
      surface.style.setProperty('--internal-chat-start-input-translate-y', `${startTranslateY}px`)
      surface.style.setProperty(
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
