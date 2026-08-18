import test from 'node:test'
import assert from 'node:assert/strict'

import {
  dropdownPositionFromTrigger,
  filterRecentProjects,
  isProjectDropdownInternalTarget,
  nextHighlightedIndex,
  projectBranchLabel,
  projectDetailCardPosition,
} from '../../src/renderer/internal-pages/newtab/components/project-dropdown.helpers.ts'

const SAMPLE_PROJECTS = [
  { path: '/Users/me/Code/inspector', name: 'inspector', lastOpened: 1 },
  { path: '/Users/me/Code/sandbox', name: 'sandbox', lastOpened: 2 },
  { path: '/tmp/Other', name: 'Other', lastOpened: 3 },
]

test('projectBranchLabel returns the current branch', () => {
  assert.equal(projectBranchLabel({
    path: '/Users/me/.radius/worktrees/feature',
    name: 'feature',
    lastOpened: 1,
    kind: 'worktree',
    branch: 'codex/archive-hover',
  }), 'codex/archive-hover')
})

test('projectBranchLabel describes detached worktrees', () => {
  assert.equal(projectBranchLabel({
    path: '/Users/me/.radius/worktrees/detached',
    name: 'detached',
    lastOpened: 1,
    kind: 'worktree',
    branch: null,
  }), 'Detached HEAD')
})

test('project detail card prefers the right side of the dropdown', () => {
  assert.deepEqual(projectDetailCardPosition({
    rowTop: 200,
    dropdownLeft: 32,
    dropdownWidth: 280,
    cardWidth: 248,
    cardHeight: 132,
    gap: 8,
    viewportWidth: 700,
    viewportHeight: 600,
    viewportPadding: 8,
  }), { left: 320, top: 192, side: 'right' })
})

test('project detail card falls back to the left near the viewport edge', () => {
  assert.deepEqual(projectDetailCardPosition({
    rowTop: 580,
    dropdownLeft: 400,
    dropdownWidth: 280,
    cardWidth: 248,
    cardHeight: 132,
    gap: 8,
    viewportWidth: 700,
    viewportHeight: 600,
    viewportPadding: 8,
  }), { left: 144, top: 460, side: 'left' })
})

test('filterRecentProjects returns a fresh copy when query is empty', () => {
  const result = filterRecentProjects(SAMPLE_PROJECTS, '')
  assert.deepEqual(result, SAMPLE_PROJECTS)
  assert.notEqual(result, SAMPLE_PROJECTS)
})

test('filterRecentProjects matches name substrings case-insensitively', () => {
  const result = filterRecentProjects(SAMPLE_PROJECTS, 'INSPEC')
  assert.deepEqual(result.map((p) => p.name), ['inspector'])
})

test('filterRecentProjects matches path substrings', () => {
  const result = filterRecentProjects(SAMPLE_PROJECTS, '/tmp')
  assert.deepEqual(result.map((p) => p.name), ['Other'])
})

test('filterRecentProjects ignores leading/trailing whitespace in the query', () => {
  const result = filterRecentProjects(SAMPLE_PROJECTS, '   sandbox  ')
  assert.deepEqual(result.map((p) => p.name), ['sandbox'])
})

test('filterRecentProjects returns empty when nothing matches', () => {
  assert.deepEqual(filterRecentProjects(SAMPLE_PROJECTS, 'no-such-project'), [])
})

test('nextHighlightedIndex wraps forward and starts from -1', () => {
  assert.equal(nextHighlightedIndex(-1, 'next', 3), 0)
  assert.equal(nextHighlightedIndex(0, 'next', 3), 1)
  assert.equal(nextHighlightedIndex(2, 'next', 3), 0)
})

test('nextHighlightedIndex wraps backward and starts from -1 to last', () => {
  assert.equal(nextHighlightedIndex(-1, 'previous', 3), 2)
  assert.equal(nextHighlightedIndex(0, 'previous', 3), 2)
  assert.equal(nextHighlightedIndex(2, 'previous', 3), 1)
})

test('nextHighlightedIndex returns the input index when itemCount is 0', () => {
  assert.equal(nextHighlightedIndex(-1, 'next', 0), -1)
  assert.equal(nextHighlightedIndex(5, 'previous', 0), 5)
})

function fakeNode(): Node {
  return { nodeType: 1 } as Node
}

function fakeElement(containedNodes: Iterable<Node>): HTMLElement {
  const nodes = new Set(containedNodes)
  return {
    contains: (node: Node) => nodes.has(node),
  } as HTMLElement
}

test('isProjectDropdownInternalTarget treats trigger descendants as internal', () => {
  const target = fakeNode()
  const trigger = fakeElement([target])
  const dropdown = fakeElement([])

  assert.equal(isProjectDropdownInternalTarget(target, trigger, dropdown), true)
})

test('isProjectDropdownInternalTarget treats dropdown descendants as internal', () => {
  const target = fakeNode()
  const trigger = fakeElement([])
  const dropdown = fakeElement([target])

  assert.equal(isProjectDropdownInternalTarget(target, trigger, dropdown), true)
})

test('isProjectDropdownInternalTarget rejects outside or non-node targets', () => {
  const target = fakeNode()
  const trigger = fakeElement([])
  const dropdown = fakeElement([])

  assert.equal(isProjectDropdownInternalTarget(target, trigger, dropdown), false)
  assert.equal(isProjectDropdownInternalTarget(null, trigger, dropdown), false)
  assert.equal(isProjectDropdownInternalTarget({} as EventTarget, trigger, dropdown), false)
})

function fakeTrigger(rect: { left: number; bottom: number }): HTMLElement {
  return {
    getBoundingClientRect: () => ({
      left: rect.left,
      bottom: rect.bottom,
      // Other fields aren't read by the helper, but keep the shape sane.
      top: 0,
      right: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
  } as unknown as HTMLElement
}

test('dropdownPositionFromTrigger anchors below the trigger by verticalGap', () => {
  const pos = dropdownPositionFromTrigger(fakeTrigger({ left: 100, bottom: 200 }), {
    width: 280,
    verticalGap: 4,
    viewportPadding: 8,
    viewportWidth: 1000,
  })
  assert.deepEqual(pos, { left: 100, top: 204 })
})

test('dropdownPositionFromTrigger clamps to viewportPadding on the left', () => {
  const pos = dropdownPositionFromTrigger(fakeTrigger({ left: 0, bottom: 100 }), {
    width: 280,
    verticalGap: 1,
    viewportPadding: 8,
    viewportWidth: 1000,
  })
  assert.equal(pos.left, 8)
})

test('dropdownPositionFromTrigger clamps to maxLeft on the right', () => {
  const pos = dropdownPositionFromTrigger(fakeTrigger({ left: 950, bottom: 100 }), {
    width: 280,
    verticalGap: 1,
    viewportPadding: 8,
    viewportWidth: 1000,
  })
  // maxLeft = 1000 - 280 - 8 = 712
  assert.equal(pos.left, 712)
})
