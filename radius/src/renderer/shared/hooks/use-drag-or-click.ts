import * as React from 'react'

import { useLatestRef } from './use-latest-ref'

interface UseDragOrClickOptions {
  /**
   * Movement (in CSS px) past which we classify the gesture as a drag
   * and call `onDragStart`. Below this threshold a `pointerup` is
   * treated as a click. Defaults to 3px to match macOS title-bar drag.
   */
  thresholdPx?: number
  /**
   * Fires once `pointerup` lands within `thresholdPx` of the original
   * `pointerdown`. Receives the original synthetic React event so the
   * caller can focus an input, run a popover, etc.
   */
  onClick: (event: React.PointerEvent<HTMLElement>) => void
  /**
   * Fires the first time the pointer travels past `thresholdPx`
   * before release. Receives the original `pointerdown`'s screen-space
   * position (matches `MouseEvent.screenX` / `screenY`) so callers can
   * forward it to a native window-drag bridge.
   */
  onDragStart: (
    point: { screenX: number; screenY: number },
    event: PointerEvent,
  ) => void
  /** Stops new gestures from starting. */
  disabled?: boolean
}

interface PendingGestureState {
  pointerId: number
  startScreenX: number
  startScreenY: number
  startClientX: number
  startClientY: number
  originalEvent: React.PointerEvent<HTMLElement>
}

// Interactive tags whose own click/focus behavior should win over the
// window-drag gesture. We deliberately do NOT include `INPUT` here
// because chrome surfaces (e.g. the URL bar) commonly use a readonly
// input that fills the whole surface — treating that input as
// auto-skip would defeat the gesture entirely. Inputs that should
// retain native behavior can opt out with `data-no-window-drag`.
const INTERACTIVE_TAG_NAMES = new Set(['BUTTON', 'A', 'TEXTAREA', 'SELECT'])
const NO_DRAG_ATTRIBUTE = 'data-no-window-drag'

// True when `target` is inside `root` and any element on the path
// between them is itself interactive (button/anchor/etc.) or carries
// the `data-no-window-drag` opt-out. Used to suppress the gesture
// when the press starts on a real interactive child so existing
// click handlers keep working untouched.
function shouldSkipGesture(target: EventTarget | null, root: HTMLElement): boolean {
  if (!(target instanceof Element)) return false
  let node: Element | null = target
  while (node && node !== root) {
    if (INTERACTIVE_TAG_NAMES.has(node.tagName)) return true
    if ((node as HTMLElement).hasAttribute?.(NO_DRAG_ATTRIBUTE)) return true
    node = node.parentElement
  }
  return false
}

/**
 * Click vs drag classifier for chrome surfaces that should both react
 * to a short press AND let the user reposition the window with a
 * press-and-drag. Mirrors the gesture used by macOS title bars.
 *
 * Wire the returned `onPointerDown` onto the surface element. While a
 * gesture is in flight, the hook subscribes to `window` `pointermove`
 * / `pointerup` / `pointercancel`. The first move past `thresholdPx`
 * triggers `onDragStart` and unsubscribes — the renderer is done; the
 * caller is expected to hand off to a native window-drag (which then
 * owns the rest of the event stream). A `pointerup` before the
 * threshold instead triggers `onClick`.
 *
 * Children that are real interactive elements (button, input, etc.)
 * or carry `data-no-window-drag` short-circuit the gesture so their
 * existing click handlers keep working untouched.
 */
export function useDragOrClick({
  thresholdPx = 3,
  onClick,
  onDragStart,
  disabled = false,
}: UseDragOrClickOptions): {
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void
} {
  const onClickRef = useLatestRef(onClick)
  const onDragStartRef = useLatestRef(onDragStart)
  const thresholdRef = useLatestRef(thresholdPx)
  const pendingRef = React.useRef<PendingGestureState | null>(null)
  const cleanupRef = React.useRef<(() => void) | null>(null)

  const cleanup = React.useCallback(() => {
    cleanupRef.current?.()
    cleanupRef.current = null
    pendingRef.current = null
  }, [])

  React.useEffect(() => cleanup, [cleanup])

  const onPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (disabled) return
      if (event.button !== 0) return
      const root = event.currentTarget
      if (!(root instanceof HTMLElement)) return
      if (shouldSkipGesture(event.target, root)) return

      cleanup()

      pendingRef.current = {
        pointerId: event.pointerId,
        startScreenX: event.screenX,
        startScreenY: event.screenY,
        startClientX: event.clientX,
        startClientY: event.clientY,
        originalEvent: event,
      }

      const handleMove = (moveEvent: PointerEvent) => {
        const pending = pendingRef.current
        if (!pending) return
        if (moveEvent.pointerId !== pending.pointerId) return
        const dx = moveEvent.clientX - pending.startClientX
        const dy = moveEvent.clientY - pending.startClientY
        if (Math.hypot(dx, dy) < thresholdRef.current) return
        const start = {
          screenX: pending.startScreenX,
          screenY: pending.startScreenY,
        }
        cleanup()
        onDragStartRef.current(start, moveEvent)
      }

      const handleUp = (upEvent: PointerEvent) => {
        const pending = pendingRef.current
        if (!pending) return
        if (upEvent.pointerId !== pending.pointerId) return
        const original = pending.originalEvent
        const dx = upEvent.clientX - pending.startClientX
        const dy = upEvent.clientY - pending.startClientY
        cleanup()
        if (Math.hypot(dx, dy) < thresholdRef.current) {
          onClickRef.current(original)
        }
      }

      const handleCancel = (cancelEvent: PointerEvent) => {
        const pending = pendingRef.current
        if (!pending) return
        if (cancelEvent.pointerId !== pending.pointerId) return
        cleanup()
      }

      window.addEventListener('pointermove', handleMove)
      window.addEventListener('pointerup', handleUp)
      window.addEventListener('pointercancel', handleCancel)
      cleanupRef.current = () => {
        window.removeEventListener('pointermove', handleMove)
        window.removeEventListener('pointerup', handleUp)
        window.removeEventListener('pointercancel', handleCancel)
      }
    },
    [cleanup, disabled, onClickRef, onDragStartRef, thresholdRef],
  )

  return { onPointerDown }
}
