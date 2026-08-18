import * as React from 'react'

/**
 * Toggle the document cursor to `col-resize` while `active` is true.
 *
 * Centralizes the body-cursor side effect so callers don't have to
 * remember to reset it on hover-leave, drag-end, AND unmount paths
 * separately. The cleanup runs whenever `active` flips to false (or
 * on unmount), guaranteeing the cursor returns to default.
 */
export function useColResizeCursor(active: boolean): void {
  React.useEffect(() => {
    if (!active) return undefined
    const previous = document.body.style.cursor
    document.body.style.cursor = 'col-resize'
    return () => {
      document.body.style.cursor = previous
    }
  }, [active])
}
