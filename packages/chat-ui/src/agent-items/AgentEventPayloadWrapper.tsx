import * as React from 'react'

import { AgentStreamingContext } from '../contexts/AgentStreamingContext'

type AgentEventPayloadWrapperProps = {
  item: { kind: string; payload?: unknown; [key: string]: unknown }
  children: React.ReactNode
}

const FADE_IN_DURATION_MS = 150

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

export function AgentEventPayloadWrapper({
  item,
  children,
}: AgentEventPayloadWrapperProps) {
  const { isStreaming } = React.useContext(AgentStreamingContext)
  // Only fade in when the wrapper mounts during an active stream — i.e. a
  // genuinely-new item is arriving — and the user can actually see it. On
  // remounts of historical content (tab switch, conversation reload) the chat
  // is settled, so no fade. An item that mounts while the document is hidden
  // is never seen arriving either: a hidden page runs no animation frames, so
  // its fade would freeze at opacity 0 and play the moment the tab returns,
  // making already-settled content look like it is arriving again.
  const isFirstRender = React.useRef(true)
  const [shouldAnimate, setShouldAnimate] = React.useState<boolean>(
    () => isStreaming && !isDocumentHidden(),
  )

  React.useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false
      if (!shouldAnimate) return undefined
      const timeoutId = setTimeout(() => setShouldAnimate(false), FADE_IN_DURATION_MS)
      return () => clearTimeout(timeoutId)
    }
    return undefined
  }, [shouldAnimate])

  // A fade that started right before the tab was hidden is frozen mid-way and
  // would finish on return; drop it instead so the item is simply present.
  React.useEffect(() => {
    if (!shouldAnimate || typeof document === 'undefined') return undefined
    const settle = () => setShouldAnimate(false)
    document.addEventListener('visibilitychange', settle)
    return () => document.removeEventListener('visibilitychange', settle)
  }, [shouldAnimate])

  if (!children) return null

  return (
    <div
      className={`relative w-full ${shouldAnimate ? 'agent-item-fade-in' : ''}`}
      data-agent-event-kind={item.kind}
    >
      {children}
    </div>
  )
}
