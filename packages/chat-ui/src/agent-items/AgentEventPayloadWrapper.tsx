import * as React from 'react'

import { safeJsonStringify } from '../helpers'
import { AgentStreamingContext } from '../contexts/AgentStreamingContext'

type AgentEventPayloadWrapperProps = {
  item: { kind: string; payload?: unknown; [key: string]: unknown }
  children: React.ReactNode
}

const COPIED_BADGE_DURATION_MS = 2000
const FADE_IN_DURATION_MS = 150

export function AgentEventPayloadWrapper({
  item,
  children,
}: AgentEventPayloadWrapperProps) {
  const [copied, setCopied] = React.useState(false)
  const resetTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const { isStreaming } = React.useContext(AgentStreamingContext)
  // Only fade in when the wrapper mounts during an active stream — i.e. a
  // genuinely-new item is arriving. On remounts of historical content (tab
  // switch, conversation reload) the chat is settled, so no fade.
  const isFirstRender = React.useRef(true)
  const [shouldAnimate, setShouldAnimate] = React.useState<boolean>(() => isStreaming)

  React.useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false
      if (!shouldAnimate) return undefined
      const timeoutId = setTimeout(() => setShouldAnimate(false), FADE_IN_DURATION_MS)
      return () => clearTimeout(timeoutId)
    }
    return undefined
  }, [shouldAnimate])

  const payloadString = React.useMemo(() => stringifyAgentEventItem(item), [item])

  const handleContextMenu = React.useCallback(async (event: React.MouseEvent<HTMLDivElement>) => {
    // If the user has text selected, defer to the native context menu so
    // they can copy their selection. The "right-click to copy raw payload"
    // shortcut only triggers when there is no active selection.
    if (hasActiveTextSelection()) return
    if (!payloadString || typeof navigator === 'undefined' || !navigator.clipboard) return
    event.preventDefault()
    await navigator.clipboard.writeText(payloadString)
    setCopied(true)
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
    resetTimerRef.current = setTimeout(() => {
      setCopied(false)
      resetTimerRef.current = null
    }, COPIED_BADGE_DURATION_MS)
  }, [payloadString])

  React.useEffect(() => {
    return () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
    }
  }, [])

  if (!children) return null

  return (
    <div
      className={`relative w-full ${shouldAnimate ? 'agent-item-fade-in' : ''}`}
      onContextMenu={handleContextMenu}
      data-agent-event-kind={item.kind}
    >
      {children}
      {payloadString && copied ? (
        <span className="pointer-events-none absolute right-2 top-2 rounded bg-emerald-600 px-2 py-1 text-[10px] font-medium uppercase tracking-[0.08em] text-neutral-50 shadow-sm transition-opacity duration-150">
          Copied
        </span>
      ) : null}
    </div>
  )
}

function stringifyAgentEventItem(item: AgentEventPayloadWrapperProps['item']): string | null {
  // The wrapped object intentionally re-spreads `payload` so that `safeJsonStringify`
  // sees a plain shape with predictable key ordering rather than whatever subclass
  // instance the agent runtime handed us.
  const wrapped = item.payload !== undefined ? { ...item, payload: item.payload } : item
  const stringified = safeJsonStringify(wrapped)
  if (stringified !== null) return stringified
  // Last-ditch fallback for payloads that defeat JSON serialization entirely
  // (e.g. a `toJSON` that throws). Prefer the payload itself so primitive
  // payloads still produce something readable rather than `[object Object]`.
  try {
    return String(item.payload ?? item)
  } catch {
    return null
  }
}

function hasActiveTextSelection(): boolean {
  if (typeof window === 'undefined' || !window.getSelection) return false
  return (window.getSelection()?.toString().length ?? 0) > 0
}
