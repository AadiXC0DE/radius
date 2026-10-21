import type { LocatorSource, SourceCell } from '../../page-session/text-capture.ts'
export { LOCATOR_SOURCE_SCRIPT } from '../../page-session/text-capture.ts'
export type { LocatorSource, SourceCell, SourceTable } from '../../page-session/text-capture.ts'

const normalize = (value: string) => value.replace(/\s+/g, ' ').trim()

/** Keep nested tables intact across the journal's generic depth limit. */
export function encodeLocatorSource(source: LocatorSource): string {
  const json = JSON.stringify(source)
  if (json.length <= 180_000) return json
  return JSON.stringify({ ...source, complete: false, tables: [], notes: [], text: source.text.slice(0, 30_000), context: source.context.slice(0, 30_000) })
}

/** Resolve semantic headers and actual spans. Ambiguous/unsupported tables fail closed. */
export function resolveTableCell(source: LocatorSource, row: string, column: string) {
  const matches: { table: number; row: number; column: number; text: string; placement?: LocatorSource['placement'] }[] = []
  if (!source.complete) return { matches, reason: 'Source capture is incomplete; the relationship cannot be verified.' }
  for (const [tableIndex, table] of source.tables.entries()) {
    const grid: SourceCell[][] = []
    let malformed = false
    for (let r = 0; r < table.rows.length; r++) {
      grid[r] ??= []
      let c = 0
      for (const cell of table.rows[r]) {
        while (grid[r][c] && c < 100) c++
        // rowspan=0 is scoped to a row group, which this compact capture does
        // not preserve. Do not infer a relationship across an unknown boundary.
        const rs = cell.rowSpan
        if (rs < 1 || rs > 100 || cell.colSpan < 1 || cell.colSpan > 100 || c + cell.colSpan > 100) { malformed = true; break }
        for (let y = r; y < Math.min(r + rs, table.rows.length); y++) {
          grid[y] ??= []
          for (let x = c; x < c + cell.colSpan; x++) {
            if (grid[y][x]) malformed = true
            grid[y][x] = cell
          }
        }
        c += cell.colSpan
      }
    }
    if (malformed) continue
    for (let r = 0; r < grid.length; r++) {
      if (!grid[r].some((cell) => cell?.header && cell.scope !== 'col' && cell.scope !== 'colgroup' && normalize(cell.text) === normalize(row))) continue
      for (let c = 0; c < grid[r].length; c++) {
        const cell = grid[r][c]
        if (!cell || cell.header) continue
        const headers = grid.slice(0, r).map((cells) => cells[c]).filter((header) => header?.header && header.scope !== 'row' && header.scope !== 'rowgroup')
        if (headers.some((header) => normalize(header.text) === normalize(column))) matches.push({ table: tableIndex, row: r, column: c, text: cell.text, placement: cell.placement })
      }
    }
  }
  return { matches, reason: matches.length === 1 ? undefined : `Expected one cell for row "${row}" and column "${column}"; found ${matches.length}.` }
}
