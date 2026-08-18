import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readRadiusSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('empty folder group pin commits carry target pinned state into native reorder', () => {
  const reorderShimSource = readRadiusSource('src/renderer/features/tabs/hooks/use-sidebar-tab-reorder-shims.ts')
  // Stage-B write-through: the reorder command lives in the workspace model.
  const workspaceModelSource = readRadiusSource('src/renderer/features/tabs/workspace/tab-workspace-model.ts')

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
    workspaceModelSource,
    /const targetPinned = options\.pinned \?\? group\.pinned === true/,
    'group reorder commits should derive the intended pinned state from reorder options',
  )
  assert.match(
    workspaceModelSource,
    /targetPinned &&\s*isProjectFolderTabGroup\(group\) &&\s*typeof options\.pinnedGroupIndex === 'number'[\s\S]*?'workspace\.reorder-empty-pinned-project-group',\s*\{ \.\.\.targetGroupModel/,
    'empty restored folder groups should write pinned metadata when committed into the pinned area',
  )
  assert.match(
    workspaceModelSource,
    /const pinnedGroups = setTabGroupPinnedModel\(currentGroups, groupId, true\)[\s\S]*?reorderPinnedTabGroupOrder\(\s*pinnedGroups,\s*groupId,\s*options\.pinnedGroupIndex \?\? 0,\s*\)/,
    'the model reorder should pin the group before calculating pinned group order',
  )
})
