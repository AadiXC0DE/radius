import type { GhosttyTerminal } from '../vendor/ghostty-web/lib/ghostty'

export interface TerminalTextRow {
  text: string
  /** UTF-16 offsets map to terminal cells, not JS character counts. */
  starts: number[]
  ends: number[]
  wrapped: boolean
}
export interface TerminalSearchMatch { start: number; end: number }

export function readTerminalTextRow(core: GhosttyTerminal, row: number, caseSensitive = true): TerminalTextRow {
  const history = core.getScrollbackLength(), inHistory = row < history
  const cells = inHistory ? core.getScrollbackLine(row) : core.getLine(row - history)
  let text = ''
  const starts: number[] = [], ends: number[] = []
  for (let col = 0; col < (cells?.length ?? 0); col++) {
    const cell = cells![col]
    if (cell.width === 0) continue
    let value = cell.grapheme_len
      ? inHistory ? core.getScrollbackGraphemeString(row, col) : core.getGraphemeString(row - history, col)
      : String.fromCodePoint(cell.codepoint || 32)
    value = value.normalize('NFC')
    if (!caseSensitive) value = value.toLowerCase()
    text += value
    for (let i = 0; i < value.length; i++) {
      starts.push(row * core.cols + col)
      ends.push(row * core.cols + col + Math.max(1, cell.width))
    }
  }
  return { text, starts, ends, wrapped: inHistory ? core.isHistoryRowWrapped(row) : core.isRowWrapped(row - history) }
}

/** Literal, Unicode-aware search. Work yields between bounded row batches. */
export async function searchTerminal(core: GhosttyTerminal, query: string, options: {
  caseSensitive?: boolean; signal?: AbortSignal; limit?: number
} = {}): Promise<{ matches: TerminalSearchMatch[]; truncated: boolean }> {
  const sensitive = options.caseSensitive ?? false, limit = options.limit ?? 1000
  const needle = (sensitive ? query : query.toLowerCase()).normalize('NFC')
  const matches: TerminalSearchMatch[] = []
  if (!needle) return { matches, truncated: false }
  let text = '', starts: number[] = [], ends: number[] = []
  const scan = () => {
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + Math.max(1, needle.length))) {
      matches.push({ start: starts[at], end: ends[at + needle.length - 1] })
      if (matches.length >= limit) return true
    }
    return false
  }
  const length = core.getScrollbackLength() + core.rows
  let deadline = performance.now() + 4
  for (let row = 0; row < length; row++) {
    options.signal?.throwIfAborted()
    const next = readTerminalTextRow(core, row, sensitive)
    if (!next.wrapped) {
      if (scan()) return { matches, truncated: true }
      text = ''; starts = []; ends = []
    }
    text += next.text; starts.push(...next.starts); ends.push(...next.ends)
    if (performance.now() >= deadline) {
      await new Promise<void>(resolve => setTimeout(resolve, 0))
      deadline = performance.now() + 4
    }
  }
  options.signal?.throwIfAborted()
  const truncated = scan()
  return { matches, truncated }
}
