import * as React from 'react'

import { useLatestRef } from './use-latest-ref'

/**
 * Forward `document` paste events to a handler only when the paste
 * target is inside the supplied container ref.
 *
 * Useful when the input we care about is composed deep inside a
 * third-party editor (TipTap) whose own paste handlers swallow the
 * `ClipboardEvent` before it bubbles to the input wrapper. The browser
 * fires `'paste'` on `document` regardless, so we filter by container
 * containment here.
 */
export function useDocumentPasteWithin(
  containerRef: React.RefObject<HTMLElement | null>,
  onPaste: (event: ClipboardEvent) => void,
): void {
  const onPasteRef = useLatestRef(onPaste)

  React.useEffect(() => {
    const handler = (event: ClipboardEvent) => {
      const container = containerRef.current
      if (!container || !event.target) return
      if (!container.contains(event.target as Node)) return
      onPasteRef.current(event)
    }

    document.addEventListener('paste', handler)
    return () => document.removeEventListener('paste', handler)
  }, [containerRef, onPasteRef])
}
