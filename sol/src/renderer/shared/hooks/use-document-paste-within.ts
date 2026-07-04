import * as React from 'react'

import { useLatestRef } from './use-latest-ref'

/**
 * Forward `document` paste events to a handler only when the paste
 * target is inside the supplied container ref.
 *
 * Useful when the input we care about is composed deep inside a
 * third-party editor (TipTap) whose own paste handlers can consume the
 * `ClipboardEvent` before it bubbles to the input wrapper. Listen in
 * capture phase so image clipboard payloads are attached before the
 * editor falls back to inserting any accompanying text/html representation.
 */
export function useDocumentPasteWithin(
  containerRef: React.RefObject<HTMLElement | null>,
  onPaste: (event: ClipboardEvent) => void,
): void {
  const onPasteRef = useLatestRef(onPaste)

  React.useEffect(() => {
    const handler = (event: ClipboardEvent) => {
      const container = containerRef.current
      const target = event.target as Node | null
      const containsTarget = Boolean(container && target && container.contains(target))
      if (!container || !target) return
      if (!containsTarget) return
      onPasteRef.current(event)
    }

    document.addEventListener('paste', handler, true)
    return () => document.removeEventListener('paste', handler, true)
  }, [containerRef, onPasteRef])
}
