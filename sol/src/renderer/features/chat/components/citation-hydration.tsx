import * as React from 'react'
import { getRenderableFaviconSrc } from '@renderer/shared/lib/favicon-cache'

import {
  tokenizeCitationText,
  type CitationSourceSnapshot,
} from './citation-hydration-helpers'

export type { CitationSourceSnapshot } from './citation-hydration-helpers'
export { tokenizeCitationText } from './citation-hydration-helpers'

/**
 * Renderer-side citation chips for `[src:N]` markers in agent text.
 * The pure tokenization logic lives in `citation-hydration-helpers.ts`;
 * this file owns the React presentational layer.
 */

export interface CitationChipProps {
  sourceId: number
  source: CitationSourceSnapshot
}

const chipClassName =
  'mention inline-flex items-center gap-1 rounded-md bg-[var(--chat-citation-bg,var(--chat-surface-muted))] px-1 py-0.5 text-xs text-[var(--chat-message-text)]'

export const CitationChip: React.FC<CitationChipProps> = ({ sourceId, source }) => {
  const tooltip = `${source.title}\n${source.canonicalUrl}\n\n${source.snippet}`
  const faviconSrc = getRenderableFaviconSrc(source.favicon)
  return (
    <a
      href={source.canonicalUrl}
      target="_blank"
      rel="noreferrer noopener"
      title={tooltip}
      className={chipClassName}
    >
      {faviconSrc ? (
        <img src={faviconSrc} alt="" className="h-3 w-3 rounded-sm" />
      ) : null}
      <span aria-label={`source ${sourceId}: ${source.title}`}>
        [{sourceId}]
      </span>
    </a>
  )
}

export const UnknownCitationChip: React.FC<{ sourceId: number }> = ({ sourceId }) => (
  <span
    className={chipClassName}
    title={`Citation [src:${sourceId}] could not be resolved (source missing or stale)`}
  >
    [src:{sourceId}?]
  </span>
)

export function hydrateCitationsInText(
  text: string,
  sources: readonly CitationSourceSnapshot[],
): React.ReactNode {
  const tokens = tokenizeCitationText(text, sources)
  return (
    <>
      {tokens.map((token, i) => {
        if (token.kind === 'text') return <React.Fragment key={i}>{token.text}</React.Fragment>
        if (!token.source) return <UnknownCitationChip key={i} sourceId={token.sourceId} />
        return <CitationChip key={i} sourceId={token.sourceId} source={token.source} />
      })}
    </>
  )
}
