import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSolSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('empty folder group pin commits carry target pinned state into native reorder', () => {
  const reorderShimSource = readSolSource('src/renderer/features/tabs/hooks/use-sidebar-tab-reorder-shims.ts')
  const runtimeSource = readSolSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')

  assert.match(
    reorderShimSource,
    /reorderTabGroup\(groupId, absoluteIndex, \{\s*pinned: true,\s*pinnedGroupIndex: clampedGroupIndex,\s*\}\)/,
    'pinning a dragged group into the pinned area should not rely on a prior async state update',
  )
  assert.match(
    reorderShimSource,
    /draggedTabIds\.size === 0 \? \{\s*pinned: false,\s*normalGroupOrderIndex: newIndex\s*\} : undefined/,
    'unpinning an empty dragged group should carry the target pinned state into the reorder commit',
  )
  assert.match(
    runtimeSource,
    /const targetPinned = options\.pinned \?\? group\.pinned === true/,
    'group reorder commits should derive the intended pinned state from reorder options',
  )
  assert.match(
    runtimeSource,
    /targetPinned &&\s*isProjectFolderTabGroup\(group\) &&\s*typeof options\.pinnedGroupIndex === 'number'[\s\S]*nativeTabGroupTitleProperties\(\{ \.\.\.targetGroupModel, nativeGroupId \}\)/,
    'empty restored folder groups should write pinned metadata when committed into the pinned area',
  )
  assert.match(
    runtimeSource,
    /const pinnedGroups = setTabGroupPinnedModel\(prev, groupId, true\)[\s\S]*reorderPinnedTabGroupOrder\(pinnedGroups, groupId, options\.pinnedGroupIndex \?\? 0\)/,
    'the model reorder should pin the group before calculating pinned group order',
  )
})
