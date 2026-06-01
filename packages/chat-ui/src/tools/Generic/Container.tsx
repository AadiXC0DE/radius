import * as React from 'react'

import { GenericToolPresentation, extractGenericToolSummary } from './Presentation'
import type { ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'

export const GenericTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const [copied, setCopied] = React.useState(false)
  const copyTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming
  const wasCancelled = item.status === 'cancelled' || ((item.status === 'started' || item.status === 'streaming') && !isGlobalStreaming)
  const summary = React.useMemo(() => extractGenericToolSummary(payload), [payload])
  const hasError = payload?.result?.error != null

  const jsonString = React.useMemo(() => {
    const rawItem = item.payload !== undefined ? item : { ...item, ...(payload !== undefined ? { payload } : {}) }
    return JSON.stringify(rawItem, null, 2) ?? ''
  }, [item, payload])

  const canCopy = React.useMemo(() => {
    return typeof navigator !== 'undefined' && !!navigator.clipboard && Boolean(jsonString)
  }, [jsonString])

  const handleCopy = React.useCallback(async () => {
    if (!canCopy || typeof navigator === 'undefined' || !navigator.clipboard) return

    try {
      await navigator.clipboard.writeText(jsonString)
      setCopied(true)

      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current)

      copyTimeoutRef.current = setTimeout(() => {
        setCopied(false)
        copyTimeoutRef.current = null
      }, 2000)
    } catch {
      // Clipboard write failed — silently ignore (host can wire its own logger).
    }
  }, [canCopy, jsonString])

  React.useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current)
    }
  }, [])

  return (
    <GenericToolPresentation
      label={item.label}
      status={active ? 'active' : wasCancelled ? 'cancelled' : 'idle'}
      summary={summary}
      hasError={hasError}
      jsonString={jsonString}
      canCopy={canCopy}
      onCopy={handleCopy}
      copied={copied}
      shimmerStyle={shimmerStyle}
      activeLabel={item.label || 'Running tool'}
    />
  )
}
