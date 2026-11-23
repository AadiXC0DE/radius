/**
 * Generic extractor — port of Dia's default selector chain
 * (`//*[@role='main']`, `//*[@role='article']`, `//main`).
 *
 * Takes raw HTML acquired by the renderer and runs html2markdown
 * scoped to the first matching content container. Falls back to
 * the full <body> when no selector hits.
 */

import { html2markdown, type HTML2MarkdownOutput } from '../html2markdown.ts'
import type { LinkStyle } from '../../../../shared/content-fetch/content-fetch-models.ts'

export interface GenericExtractorInput {
  html: string
  url: string
  title?: string
  linkStyle?: LinkStyle
  /** Extra selectors to try BEFORE the generic chain (used by site rules). */
  selectors?: string[]
  /** Identity URL transform unless caller provides one (Phase 5 wires real one). */
  urlTransform?: (url: string) => string
  includeTitle?: boolean
}

export interface GenericExtractorOutput {
  markdown: string
  matchedSelector?: string
  references: HTML2MarkdownOutput['references']
  metaTags: HTML2MarkdownOutput['metaTags']
  debug: HTML2MarkdownOutput['debug']
}

export const GENERIC_SELECTORS: readonly string[] = [
  "[role=main]",
  "[role=article]",
  "main",
  "article",
]

export function genericExtract(input: GenericExtractorInput): GenericExtractorOutput {
  const selectors = [...(input.selectors ?? []), ...GENERIC_SELECTORS]
  const result = html2markdown(input.html, {
    contentSelectors: selectors,
    linkStyle: input.linkStyle ?? 'inline',
    urlTransform: input.urlTransform,
    includeTitle: input.includeTitle,
  })
  return {
    markdown: result.content,
    matchedSelector: result.debug.matchedSelector,
    references: result.references,
    metaTags: result.metaTags,
    debug: result.debug,
  }
}
