import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function sourceBetween(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start)
  assert.notEqual(startIndex, -1, `missing source marker: ${start}`)
  const endIndex = source.indexOf(end, startIndex)
  assert.notEqual(endIndex, -1, `missing source marker: ${end}`)
  return source.slice(startIndex, endIndex)
}

function assertOrdered(source: string, first: string, second: string): void {
  const firstIndex = source.indexOf(first)
  const secondIndex = source.indexOf(second)
  assert.notEqual(firstIndex, -1, `missing source marker: ${first}`)
  assert.notEqual(secondIndex, -1, `missing source marker: ${second}`)
  assert.ok(firstIndex < secondIndex, `${first} must run before ${second}`)
}

test('created worktree tabs clear stale chat state before attaching workspace extras', () => {
  const tabsContextSource = readFileSync(
    resolve(repoRoot, 'src/renderer/features/tabs/context/tabs-context.tsx'),
    'utf8',
  )
  const openWorkspaceTabSource = sourceBetween(
    tabsContextSource,
    'const openWorkspaceTabWithProjectGroup = React.useCallback',
    'const openCreatedWorktreeTab = React.useCallback',
  )
  const newGroupBranch = sourceBetween(
    openWorkspaceTabSource,
    'if (!existingGroup) {',
    'const existingProject = createProjectRecord',
  )
  const existingGroupBranch = sourceBetween(
    openWorkspaceTabSource,
    'const existingProject = createProjectRecord',
    'return { groupId: created.groupId, project, tabId }',
  )

  assertOrdered(
    newGroupBranch,
    'removeBrowserTab(created.tabId)',
    'attachWorkspaceToBrowserTab(created.tabId, workspace)',
  )
  assertOrdered(
    existingGroupBranch,
    'removeBrowserTab(tabId)',
    'attachWorkspaceToBrowserTab(tabId, workspace)',
  )
})
