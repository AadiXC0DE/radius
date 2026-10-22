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
    const groups = table.rowGroups
    if (groups && (groups.length !== table.rows.length || groups.some(group => !group || !Number.isInteger(group.id) || !['thead', 'tbody', 'tfoot', 'table'].includes(group.kind)))) continue
    let malformed = false
    for (let r = 0; r < table.rows.length; r++) {
      grid[r] ??= []
      let c = 0
      for (const cell of table.rows[r]) {
        while (grid[r][c] && c < 100) c++
        // Legacy captures lack row groups; rowspan=0 remains unsupported.
        // Explicit spans that cross a captured group boundary also fail closed.
        const rs = cell.rowSpan
        if (rs < 1 || rs > 100 || cell.colSpan < 1 || cell.colSpan > 100 || c + cell.colSpan > 100) { malformed = true; break }
        for (let y = r; y < Math.min(r + rs, table.rows.length); y++) {
          if (groups && groups[y].id !== groups[r].id) malformed = true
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
      if (!grid[r].some((cell) => cell?.header && (cell.scope === '' || cell.scope === 'row') && normalize(cell.text) === normalize(row))) continue
      for (let c = 0; c < grid[r].length; c++) {
        const cell = grid[r][c]
        // Explicit header IDs and column-group relationships need more
        // structure than this capture supports; never substitute a guessed one.
        if (!cell || cell.header || cell.explicitHeaders) continue
        for (let above = r - 1; above >= 0; above--) {
          if (groups && groups[above].id !== groups[r].id && groups[above].kind !== 'thead') continue
          const header = grid[above][c]
          if (!header?.header || header.scope === 'row' || header.scope === 'rowgroup') continue
          // The nearest applicable header replaces older headers, even when
          // those older headers contain the requested text. Rowspan expansion
          // preserves leaves in multi-row headers without using parent labels.
          if ((header.scope === '' || header.scope === 'col') && normalize(header.text) === normalize(column)) {
            matches.push({ table: tableIndex, row: r, column: c, text: cell.text, placement: cell.placement })
          }
          break
        }
      }
    }
  }
  return { matches, reason: matches.length === 1 ? undefined : `Expected one cell for row "${row}" and column "${column}"; found ${matches.length}.` }
}
