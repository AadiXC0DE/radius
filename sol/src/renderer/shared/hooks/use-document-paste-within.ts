import * as React from 'react'

import { useLatestRef } from './use-latest-ref'

// #region DEBUG
const DOCUMENT_PASTE_DEBUG_ENDPOINT = 'http://127.0.0.1:48743/document-paste'
let documentPasteDebugSeq = 0

function summarizePasteNode(node: EventTarget | HTMLElement | null): Record<string, unknown> | null {
  const elementCtor = typeof Element === 'undefined' ? null : Element
  if (!node || !elementCtor || !(node instanceof elementCtor)) {
    return node ? { kind: Object.prototype.toString.call(node) } : null
  }

  return {
    tagName: node.tagName,
    id: node.id || null,
    className: typeof node.className === 'string' ? node.className.slice(0, 200) : null,
    chatInputShell: Boolean(node.closest('[data-chat-input-shell]')),
    chatInputDropZone: Boolean(node.closest('[data-chat-input-drop-zone]')),
    proseMirror: Boolean(node.closest('.ProseMirror')),
  }
}

function logDocumentPasteDebug(stage: string, data: Record<string, unknown> = {}): void {
  const payload = {
    message: `[DEBUG H2] ${stage}`,
    hypothesis: 'H2',
    stage,
    seq: ++documentPasteDebugSeq,
    href: typeof window === 'undefined' ? null : window.location.href,
    time: typeof performance === 'undefined' ? Date.now() : performance.now(),
    wallTime: new Date().toISOString(),
    data,
  }

  void fetch(DOCUMENT_PASTE_DEBUG_ENDPOINT, {
    body: JSON.stringify(payload),
    headers: { 'content-type': 'application/json' },
    keepalive: true,
    method: 'POST',
  }).catch(() => undefined)
}
// #endregion DEBUG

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
      // #region DEBUG
      logDocumentPasteDebug('document paste capture inspected', {
        containsTarget,
        defaultPrevented: event.defaultPrevented,
        eventPhase: event.eventPhase,
        isTrusted: event.isTrusted,
        timeStamp: event.timeStamp,
        target: summarizePasteNode(event.target),
        container: summarizePasteNode(container),
      })
      // #endregion DEBUG
      if (!container || !target) return
      if (!containsTarget) return
      // #region DEBUG
      logDocumentPasteDebug('document paste forwarded to handler', {
        defaultPrevented: event.defaultPrevented,
        eventPhase: event.eventPhase,
        timeStamp: event.timeStamp,
        target: summarizePasteNode(event.target),
        container: summarizePasteNode(container),
      })
      // #endregion DEBUG
      onPasteRef.current(event)
    }

    document.addEventListener('paste', handler, true)
    return () => document.removeEventListener('paste', handler, true)
  }, [containerRef, onPasteRef])
}
