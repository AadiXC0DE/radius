import test from 'node:test'
import assert from 'node:assert/strict'

import { axTreeDiff, AX_TREE_DIFF_SOURCE } from '../../src/main/features/browser-harness/page-session/ax-tree-diff.ts'

type Diff = NonNullable<ReturnType<typeof axTreeDiff>>

const indentOf = (line: string) => line.length - line.replace(/^ */, '').length

function parentsOf(lines: string[]): number[] {
  const parents: number[] = []
  const open: number[] = []
  lines.forEach((line, i) => {
    while (open.length && indentOf(lines[open[open.length - 1]]) >= indentOf(line)) open.pop()
    parents.push(open.length ? open[open.length - 1] : -1)
    open.push(i)
  })
  return parents
}

/**
 * Independent statement of what an accurate diff is, written without reference
 * to how axTreeDiff builds its output:
 *
 * 1. Exact edit script: the `-`/context lines are a subsequence of the old
 *    tree, the `+`/context lines of the new one, and old minus removed plus
 *    added is the new tree, line for line.
 * 2. Nothing missing or doubled: every changed line is printed exactly once
 *    without the "repeated" note, and the counts match.
 * 3. True parents: reading the output top to bottom, the line a reader takes
 *    as the parent of each printed line (nearest line above with less
 *    indentation) is that line's real parent in its own tree.
 */
function assertAccurate(previous: string[], current: string[], diff: Diff): void {
  const printed = diff.text === '' ? [] : diff.text.split('\n')
  assert.equal(printed.length, diff.entries.length)
  const parentOfPrevious = parentsOf(previous)
  const parentOfCurrent = parentsOf(current)
  const removed = new Set<number>()
  const added = new Set<number>()
  const visible: Array<{ indent: number; entry: Diff['entries'][number] }> = []
  let lastPrevious = -1
  let lastCurrent = -1
  diff.entries.forEach((entry, i) => {
    const source = entry.marker === '+' ? current[entry.current] : previous[entry.previous]
    assert.equal(printed[i], `${entry.marker} ${source}${entry.repeated ? '  (repeated for context)' : ''}`)
    if (entry.marker === ' ') assert.equal(previous[entry.previous], current[entry.current])
    if (entry.marker === '-' && !entry.repeated) {
      assert.equal(removed.has(entry.previous), false, 'a removed line is printed once')
      removed.add(entry.previous)
      assert.ok(entry.previous > lastPrevious, 'removals are in old-tree order')
      lastPrevious = entry.previous
    }
    if (entry.marker === '+' && !entry.repeated) {
      assert.equal(added.has(entry.current), false, 'an added line is printed once')
      added.add(entry.current)
      assert.ok(entry.current > lastCurrent, 'additions are in new-tree order')
      lastCurrent = entry.current
    }
    const indent = indentOf(source)
    while (visible.length && visible[visible.length - 1].indent >= indent) visible.pop()
    const shown = visible[visible.length - 1]?.entry
    const trueParents = [
      ...(entry.previous >= 0 ? [{ side: 'previous' as const, parent: parentOfPrevious[entry.previous] }] : []),
      ...(entry.current >= 0 ? [{ side: 'current' as const, parent: parentOfCurrent[entry.current] }] : []),
    ]
    assert.ok(
      trueParents.some(({ side, parent }) => (shown ? shown[side] : -1) === parent),
      `line ${i} (${printed[i]}) is shown under ${shown ? JSON.stringify(shown) : 'the root'} but its parent is ${JSON.stringify(trueParents)}`,
    )
    visible.push({ indent, entry })
  })
  assert.equal(diff.removed, removed.size)
  assert.equal(diff.added, added.size)
  const rebuilt: string[] = []
  let c = 0
  previous.forEach((line, p) => {
    if (removed.has(p)) return
    while (added.has(c)) rebuilt.push(current[c++])
    rebuilt.push(line)
    c += 1
  })
  while (c < current.length) rebuilt.push(current[c++])
  assert.deepEqual(rebuilt, current, 'old tree minus removed plus added is the new tree')
}

const tree = (text: string) => text.split('\n').filter((line) => line.trim())

test('a change under an ancestor that was already shown gets that ancestor again', () => {
  // The Trader Joe's shape: removals under main, additions under banner AND main.
  const previous = tree(`
- banner [ref=e3]:
  - button "Search Search" [ref=e7]
- main [ref=e9]:
  - button "Previous page" [ref=e11]
  - button "Next page" [ref=e14]
`)
  const current = tree(`
- banner [ref=e3]:
  - button "Search" [ref=e119]
  - button "Search Search" [ref=e7]
- main [ref=e9]:
  - button "Previous page" [ref=e122]
  - button "Next page" [ref=e123]
`)
  const diff = axTreeDiff(previous, current)!
  assertAccurate(previous, current, diff)
  assert.equal(diff.text, [
    '  - banner [ref=e3]:',
    '+   - button "Search" [ref=e119]',
    '  - main [ref=e9]:',
    '-   - button "Previous page" [ref=e11]',
    '-   - button "Next page" [ref=e14]',
    '+   - button "Previous page" [ref=e122]',
    '+   - button "Next page" [ref=e123]',
  ].join('\n'))
})

test('identical changed lines are all printed and counted', () => {
  const previous = tree(`
- list [ref=e1]:
  - listitem [ref=e2]:
    - text: A
  - listitem [ref=e3]:
    - text: B
`)
  const current = tree(`
- list [ref=e1]:
  - listitem [ref=e2]:
    - text: A
    - img
    - text: Free shipping
  - listitem [ref=e3]:
    - text: B
    - img
    - text: Free shipping
`)
  const diff = axTreeDiff(previous, current)!
  assertAccurate(previous, current, diff)
  assert.equal(diff.added, 4)
  assert.equal(diff.text.match(/^\+ {5}- img$/gm)?.length, 2)
  assert.equal(diff.text.match(/^\+ {5}- text: Free shipping$/gm)?.length, 2)
})

test('a line that moves, or leaves one parent and appears under another, is a change', () => {
  const previous = tree(`
- group [ref=e1]:
  - text: Sale
- group [ref=e2]:
  - text: New
`)
  const moved = tree(`
- group [ref=e1]:
- group [ref=e2]:
  - text: New
  - text: Sale
`)
  const diff = axTreeDiff(previous, moved)!
  assertAccurate(previous, moved, diff)
  assert.equal(diff.added + diff.removed, 2)

  const reordered = [previous[2], previous[3], previous[0], previous[1]]
  const swap = axTreeDiff(previous, reordered)!
  assertAccurate(previous, reordered, swap)
  assert.ok(swap.added > 0 && swap.added === swap.removed)
})

test('equal trees, empty trees and a replaced root', () => {
  const lines = tree('- main [ref=e1]:\n  - link "A" [ref=e2]')
  assert.deepEqual(axTreeDiff(lines, [...lines]), { text: '', added: 0, removed: 0, entries: [] })
  for (const [a, b] of [[[], lines], [lines, []], [lines, tree('- dialog [ref=e9]:\n  - button "OK" [ref=e10]')]] as const) {
    assertAccurate([...a], [...b], axTreeDiff([...a], [...b])!)
  }
})

test('trees further apart than the edit limit return null so the caller sends the full tree', () => {
  const previous = Array.from({ length: 30 }, (_, i) => `- link "old ${i}"`)
  const current = Array.from({ length: 30 }, (_, i) => `- link "new ${i}"`)
  assert.equal(axTreeDiff(previous, current, 20), null)
  assertAccurate(previous, current, axTreeDiff(previous, current, 60)!)
})

// Deterministic generator: random trees and random edits (insert a subtree,
// delete a subtree, rename a node, move a subtree, duplicate a subtree).
function rng(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Node = { text: string; children: Node[] }

// Few distinct names on purpose: identical lines under different parents are
// exactly where a text-keyed renderer goes wrong.
const NAMES = ['listitem:', 'text: Free shipping', 'img', 'group:', 'button "Next page"', 'link "Details"', 'paragraph:', 'separator']

function randomTree(next: () => number, depth = 0): Node[] {
  const count = depth === 0 ? 2 + Math.floor(next() * 3) : Math.floor(next() * 4)
  return Array.from({ length: count }, () => ({
    text: NAMES[Math.floor(next() * NAMES.length)],
    children: depth < 3 && next() < 0.6 ? randomTree(next, depth + 1) : [],
  }))
}

function serialize(nodes: Node[], depth = 0, out: string[] = []): string[] {
  for (const node of nodes) {
    out.push(`${'  '.repeat(depth)}- ${node.text}`)
    serialize(node.children, depth + 1, out)
  }
  return out
}

function allLists(nodes: Node[], out: Node[][] = []): Node[][] {
  out.push(nodes)
  for (const node of nodes) allLists(node.children, out)
  return out
}

function mutate(nodes: Node[], next: () => number): void {
  const lists = allLists(nodes)
  const pick = () => lists[Math.floor(next() * lists.length)]
  const list = pick()
  const kind = Math.floor(next() * 5)
  const at = Math.floor(next() * (list.length + 1))
  if (kind === 0 || list.length === 0) list.splice(at, 0, ...randomTree(next, 3).slice(0, 1), { text: NAMES[Math.floor(next() * NAMES.length)], children: [] })
  else if (kind === 1) list.splice(Math.min(at, list.length - 1), 1)
  else if (kind === 2) list[Math.min(at, list.length - 1)].text = `${NAMES[Math.floor(next() * NAMES.length)]} [changed]`
  else if (kind === 3) { const [taken] = list.splice(Math.min(at, list.length - 1), 1); const to = pick(); to.splice(Math.floor(next() * (to.length + 1)), 0, taken) }
  else list.splice(at, 0, structuredClone(list[Math.min(at, list.length - 1)]))
}

test('every diff of 2,000 random tree edits is an exact edit script with true parents', () => {
  const next = rng(20261112)
  let checked = 0
  for (let round = 0; round < 2_000; round += 1) {
    const nodes = randomTree(next)
    const previous = serialize(nodes)
    const edits = 1 + Math.floor(next() * 6)
    for (let i = 0; i < edits; i += 1) mutate(nodes, next)
    const current = serialize(nodes)
    const diff = axTreeDiff(previous, current)
    assert.ok(diff, 'small trees are always within the edit limit')
    assertAccurate(previous, current, diff)
    checked += 1
  }
  assert.equal(checked, 2_000)
})

test('the page-side source is self-contained and behaves the same', () => {
  const pageSide = new Function(`return ${AX_TREE_DIFF_SOURCE}`)() as typeof axTreeDiff
  const previous = tree('- main [ref=e1]:\n  - link "A" [ref=e2]\n  - link "B" [ref=e3]')
  const current = tree('- main [ref=e1]:\n  - link "B" [ref=e3]\n  - link "C" [ref=e4]')
  assert.deepEqual(pageSide(previous, current), axTreeDiff(previous, current))
})
