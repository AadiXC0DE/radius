/**
 * Diff of two serialized accessibility trees (one line per node, two spaces of
 * indentation per level), rendered so that reading the output top to bottom
 * gives every changed line its true parent.
 *
 * The previous implementation compared the trees as bags of lines and kept one
 * global set of lines it had already printed. On fleet-250-1112-gpt61sol-seeded-r1
 * that produced three kinds of wrong output across 1,042 diffs:
 *
 * - A context ancestor was printed once per diff. A later change under the
 *   same ancestor was printed with no parent line, so it read as a child of
 *   whichever ancestor happened to be printed last (new carousel buttons in
 *   `main` shown under `banner`).
 * - Identical changed lines were printed once: 2,864 of 24,230 changed lines
 *   (12%) were missing while the header still counted them.
 * - A line that moved, or an identical line removed in one place and added in
 *   another, was not a change at all.
 *
 * This is a line-sequence diff instead (Myers), so the edit script is exact:
 * applying the `-` and `+` lines in order turns the old serialized tree into
 * the new one. Lines come out in document order, a removal next to the line
 * that replaced it. Before a changed line is printed, the lines already on
 * screen above it are compared with its real ancestors (by position in its own
 * tree, never by text); any ancestor that is not the visual parent is printed
 * again. An unchanged ancestor is context (`  `). A changed ancestor that has
 * to be shown a second time keeps its marker and says so, so `+`/`-` lines
 * without that note still add up to `added` / `removed`.
 *
 * Returns null when the trees are further apart than `maxEdits` changed lines;
 * the caller sends the full tree, which is what a diff that large loses to
 * anyway.
 *
 * Self-contained on purpose: it ships to the page through
 * Function.prototype.toString() (see AX_TREE_DIFF_SOURCE), so it must not
 * reference anything outside its own body.
 */
export function axTreeDiff(
  previous: string[],
  current: string[],
  maxEdits = 800,
): { text: string; added: number; removed: number; entries: Array<{ marker: '+' | '-' | ' '; previous: number; current: number; repeated: boolean }> } | null {
  const n = previous.length
  const m = current.length
  let start = 0
  while (start < n && start < m && previous[start] === current[start]) start += 1
  let endPrevious = n
  let endCurrent = m
  while (endPrevious > start && endCurrent > start && previous[endPrevious - 1] === current[endCurrent - 1]) {
    endPrevious -= 1
    endCurrent -= 1
  }
  if (start === endPrevious && start === endCurrent) return { text: '', added: 0, removed: 0, entries: [] }

  // previous index -> current index of the line it is matched with, or -1.
  const pairOfPrevious = new Int32Array(n).fill(-1)
  const pairOfCurrent = new Int32Array(m).fill(-1)
  const pair = (p: number, c: number) => { pairOfPrevious[p] = c; pairOfCurrent[c] = p }
  for (let i = 0; i < start; i += 1) pair(i, i)
  for (let i = endPrevious; i < n; i += 1) pair(i, i - endPrevious + endCurrent)

  // Myers shortest edit script on the differing middle.
  const middlePrevious = endPrevious - start
  const middleCurrent = endCurrent - start
  const limit = Math.min(middlePrevious + middleCurrent, Math.max(1, maxEdits))
  const offset = limit + 1
  const furthest = new Int32Array(2 * limit + 3)
  const history: Int32Array[] = []
  let editCount = -1
  for (let d = 0; d <= limit && editCount < 0; d += 1) {
    // State before round d, for diagonals -d-1..d+1.
    history.push(furthest.slice(offset - d - 1, offset + d + 2))
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && furthest[offset + k - 1] < furthest[offset + k + 1])
        ? furthest[offset + k + 1]
        : furthest[offset + k - 1] + 1
      let y = x - k
      while (x < middlePrevious && y < middleCurrent && previous[start + x] === current[start + y]) { x += 1; y += 1 }
      furthest[offset + k] = x
      if (x >= middlePrevious && y >= middleCurrent) { editCount = d; break }
    }
  }
  if (editCount < 0) return null
  {
    let x = middlePrevious
    let y = middleCurrent
    for (let d = editCount; d > 0; d -= 1) {
      const before = history[d]
      const at = (k: number) => before[k + d + 1]
      const k = x - y
      const fromK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1
      const fromX = at(fromK)
      const fromY = fromX - fromK
      while (x > fromX && y > fromY) { x -= 1; y -= 1; pair(start + x, start + y) }
      if (x === fromX) y -= 1
      else x -= 1
    }
    while (x > 0 && y > 0) { x -= 1; y -= 1; pair(start + x, start + y) }
  }

  const indentOf = (line: string) => line.length - line.replace(/^ */, '').length
  const parentsOf = (lines: string[]) => {
    const parents = new Int32Array(lines.length).fill(-1)
    const open: number[] = []
    const openIndent: number[] = []
    for (let i = 0; i < lines.length; i += 1) {
      const indent = indentOf(lines[i])
      while (open.length && openIndent[open.length - 1] >= indent) { open.pop(); openIndent.pop() }
      if (open.length) parents[i] = open[open.length - 1]
      open.push(i)
      openIndent.push(indent)
    }
    return parents
  }
  const parentOfPrevious = parentsOf(previous)
  const parentOfCurrent = parentsOf(current)

  const out: string[] = []
  const entries: Array<{ marker: '+' | '-' | ' '; previous: number; current: number; repeated: boolean }> = []
  // The lines a reader currently sees as the ancestors of whatever is printed
  // next: each printed line closes every open line at its depth or deeper.
  const visible: Array<{ indent: number; previous: number; current: number }> = []
  const print = (marker: '+' | '-' | ' ', line: string, p: number, c: number, repeated: boolean) => {
    const indent = indentOf(line)
    while (visible.length && visible[visible.length - 1].indent >= indent) visible.pop()
    visible.push({ indent, previous: p, current: c })
    out.push(`${marker} ${line}${repeated ? '  (repeated for context)' : ''}`)
    entries.push({ marker, previous: p, current: c, repeated })
  }
  const printChange = (side: 'previous' | 'current', index: number) => {
    const lines = side === 'previous' ? previous : current
    const parents = side === 'previous' ? parentOfPrevious : parentOfCurrent
    const pairs = side === 'previous' ? pairOfPrevious : pairOfCurrent
    const chain: number[] = []
    for (let a = parents[index]; a >= 0; a = parents[a]) chain.unshift(a)
    let shared = 0
    while (shared < chain.length && shared < visible.length && visible[shared][side] === chain[shared]) shared += 1
    visible.length = shared
    for (let i = shared; i < chain.length; i += 1) {
      const ancestor = chain[i]
      const other = pairs[ancestor]
      const p = side === 'previous' ? ancestor : other
      const c = side === 'previous' ? other : ancestor
      // A changed ancestor was printed as a change when the walk reached it
      // (document order); it is only needed again when lines of the other
      // tree came between it and this descendant.
      if (other >= 0) print(' ', lines[ancestor], p, c, false)
      else print(side === 'previous' ? '-' : '+', lines[ancestor], p, c, true)
    }
    print(side === 'previous' ? '-' : '+', lines[index], side === 'previous' ? index : -1, side === 'previous' ? -1 : index, false)
  }

  let added = 0
  let removed = 0
  let p = 0
  let c = 0
  while (p < n || c < m) {
    if (p < n && pairOfPrevious[p] === c && c < m) { p += 1; c += 1 }
    else if (p < n && pairOfPrevious[p] < 0) { removed += 1; printChange('previous', p); p += 1 }
    else { added += 1; printChange('current', c); c += 1 }
  }
  return { text: out.join('\n'), added, removed, entries }
}

/**
 * Page-side copy; see the note on self-containment above. Some transpilers
 * (tsx in the test runner) wrap inner functions in a `__name` helper that does
 * not exist in the page, so the source carries its own no-op.
 */
export const AX_TREE_DIFF_SOURCE = `((__name) => (${axTreeDiff.toString()}))((target) => target)`
