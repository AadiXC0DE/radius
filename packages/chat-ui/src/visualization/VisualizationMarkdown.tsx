import * as React from 'react'
import { splitVisualizationMarkdown } from '@inspector/chat-core/visualization'

const Preview = React.lazy(() => import('./VisualizationPreview'))

/** Keep normal Markdown in its existing renderer and give artifacts stable sibling keys. */
export function VisualizationMarkdown({ text, sourceId, isStreaming, enabled = true, children }: {
  text: string
  sourceId: string
  isStreaming: boolean
  enabled?: boolean
  children: (text: string) => React.ReactNode
}) {
  const parts = React.useMemo(() => enabled ? splitVisualizationMarkdown(text, isStreaming) : [], [enabled, text, isStreaming])
  if (!enabled) return <>{children(text)}</>
  return <>{parts.map(part => part.kind === 'markdown'
    ? <React.Fragment key={part.key}>{children(part.text)}</React.Fragment>
    : part.kind === 'pending'
      ? <span key={part.key} role="status" aria-label="Preparing visualization" />
      : <React.Suspense key={part.key} fallback={<p role="status">Loading visualization…</p>}>
        <Preview sourceId={sourceId} reference={part.reference} isStreaming={isStreaming} />
      </React.Suspense>)}</>
}
