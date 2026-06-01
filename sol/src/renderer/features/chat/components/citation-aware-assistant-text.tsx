import * as React from 'react'

import {
  hydrateCitationsInText,
  type CitationSourceSnapshot,
} from './citation-hydration'

/**
 * Browser-shell citation-aware wrapper around an assistant text segment.
 *
 * When the active conversation has any registered sources (i.e. the user
 * attached a tab earlier), `[src:N]` markers in the text become tappable
 * `CitationChip`s; otherwise the text renders untouched and we fall back
 * to the chat-ui markdown pipeline.
 *
 * For now the implementation is a one-pass plain-text render — once the
 * agent emits a richer markdown stream we'll layer hydration into the
 * react-markdown components map. This keeps the v1 surface visible to
 * the user without modifying the upstream `@inspector/chat-ui` package.
 */
export interface CitationAwareAssistantTextProps {
  text: string
  sources: readonly CitationSourceSnapshot[]
  /** Renderer used when the text has no citations (default: paragraph). */
  fallbackRenderer?: (text: string) => React.ReactNode
}

const CITATION_PROBE = /\[src:\d+\]/

const defaultFallbackRenderer = (text: string): React.ReactNode => (
  <div className="text-sm leading-relaxed text-neutral-900 dark:text-neutral-100 whitespace-pre-wrap">
    {text}
  </div>
)

export const CitationAwareAssistantText: React.FC<CitationAwareAssistantTextProps> = ({
  text,
  sources,
  fallbackRenderer = defaultFallbackRenderer,
}) => {
  const hasCitations = CITATION_PROBE.test(text)
  if (!hasCitations || sources.length === 0) {
    return <>{fallbackRenderer(text)}</>
  }
  return (
    <div
      className="text-sm leading-relaxed text-neutral-900 dark:text-neutral-100 whitespace-pre-wrap"
      data-streaming-style-part="assistant-text-with-citations"
    >
      {hydrateCitationsInText(text, sources)}
    </div>
  )
}
