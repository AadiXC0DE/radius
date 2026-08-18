import * as React from 'react'

export interface NativeBoundsCompensation {
  scale: number
  left: number
  top: number
}

const DEFAULT_COMPENSATION: NativeBoundsCompensation = { scale: 1, left: 0, top: 0 }

function compensationsAreEqual(a: NativeBoundsCompensation, b: NativeBoundsCompensation): boolean {
  return (
    Math.abs(a.scale - b.scale) < 0.0001 &&
    Math.abs(a.left - b.left) < 0.1 &&
    Math.abs(a.top - b.top) < 0.1
  )
}

/**
 * Workaround for the native holder applying `window.devicePixelRatio`
 * a second time when mapping CSS bounds to the underlying NSView.
 *
 * We measure the `targetElement.parentElement`'s rect and compute the
 * CSS offsets that cancel out the extra DPR scaling, returning the
 * `{ scale, left, top }` triple that callers apply to the
 * `<contentview>` element's inline style.
 *
 * Re-measures on:
 *   - parent ResizeObserver fires
 *   - window resize
 * Throttled through `requestAnimationFrame` so a burst of resize
 * events coalesces into a single state update.
 */
export function useNativeBoundsCompensation(
  targetElement: Element | null,
): NativeBoundsCompensation {
  const [compensation, setCompensation] = React.useState<NativeBoundsCompensation>(DEFAULT_COMPENSATION)

  React.useEffect(() => {
    if (!targetElement) return undefined
    const parent = targetElement.parentElement
    if (!parent) return undefined

    let frame = 0
    const measure = () => {
      if (frame) window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        frame = 0
        const rect = parent.getBoundingClientRect()
        const scale = Math.max(1, window.devicePixelRatio || 1)
        const next: NativeBoundsCompensation = {
          scale,
          left: rect.x * (scale - 1),
          top: rect.y * (scale - 1),
        }
        setCompensation((current) => (compensationsAreEqual(current, next) ? current : next))
      })
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    window.addEventListener('resize', measure)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [targetElement])

  return compensation
}
