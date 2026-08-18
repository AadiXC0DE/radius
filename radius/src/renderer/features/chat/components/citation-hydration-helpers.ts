/**
 * Pure helpers shared by `citation-hydration.tsx` (the React chip
 * renderer) and the test surface. Kept in a `.ts` file so node's
 * `--experimental-strip-types` can load it without a JSX transform.
 */

export interface CitationSourceSnapshot {
  sourceId: number
  title: string
  canonicalUrl: string
  favicon?: string
  snippet: string
}

export type CitationToken =
  | { kind: 'text'; text: string }
  | { kind: 'cite'; sourceId: number; source: CitationSourceSnapshot | null }

const CITATION_RE = /\[src:(\d+)\]/g

/**
 * Splits `text` into a list of plain-text segments + citation tokens.
 * Tokens reference their source snapshot when known; unknown source
 * ids fall through with `source: null` so the renderer can show a
 * "missing source" affordance instead of swallowing content.
 */
export function tokenizeCitationText(
  text: string,
  sources: readonly CitationSourceSnapshot[],
): CitationToken[] {
  const out: CitationToken[] = []
  const byId = new Map(sources.map((s) => [s.sourceId, s]))
  let lastIndex = 0
  let m: RegExpExecArray | null
  CITATION_RE.lastIndex = 0
  while ((m = CITATION_RE.exec(text)) !== null) {
    if (m.index > lastIndex) {
      out.push({ kind: 'text', text: text.slice(lastIndex, m.index) })
    }
    const id = Number.parseInt(m[1], 10)
    const source = byId.get(id) ?? null
    out.push({ kind: 'cite', sourceId: id, source })
    lastIndex = m.index + m[0].length
  }
  if (lastIndex < text.length) {
    out.push({ kind: 'text', text: text.slice(lastIndex) })
  }
  return out
}
