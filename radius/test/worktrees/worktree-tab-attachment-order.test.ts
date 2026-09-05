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

test('optimistic worktree groups expose creating, ready, and failed lifecycle states', () => {
  const tabsContextSource = readFileSync(
    resolve(repoRoot, 'src/renderer/features/tabs/context/tabs-context.tsx'),
    'utf8',
  )
  const worktreeDialogsSource = readFileSync(
    resolve(repoRoot, 'src/renderer/features/tabs/hooks/use-worktree-dialogs.tsx'),
    'utf8',
  )
  const chatPageSource = readFileSync(
    resolve(repoRoot, 'src/renderer/internal-pages/chat/main.tsx'),
    'utf8',
  )
  const newtabPageSource = readFileSync(
    resolve(repoRoot, 'src/renderer/internal-pages/newtab/NewTab.tsx'),
    'utf8',
  )
  const chatBranchDropdownSource = readFileSync(
    resolve(repoRoot, 'src/renderer/features/chat/components/chat-branch-dropdown.tsx'),
    'utf8',
  )
  const chatBridgeSource = readFileSync(
    resolve(repoRoot, 'src/renderer/features/tabs/hooks/chat-command-bridge.ts'),
    'utf8',
  )
  const newtabBridgeSource = readFileSync(
    resolve(repoRoot, 'src/renderer/features/tabs/hooks/use-newtab-snapshot-bridge.ts'),
    'utf8',
  )

  assert.match(tabsContextSource, /name: workspaceGroupLabelForStatus\(project\.label, worktreeStatus\)/)
  assert.match(tabsContextSource, /worktreeStatus: 'failed'/)
  assert.match(tabsContextSource, /worktreeError: failure\.error/)
  assert.match(tabsContextSource, /workspaceGroupLabelForStatus\(workspace\.label, 'failed'\)/)
  assert.match(tabsContextSource, /runtime\.renameTabGroup\(group\.id, workspaceLabelForTabDescriptor\(workspace\)\)/)
  assert.match(worktreeDialogsSource, /settlePreparedWorkspaceFailure\(response\)/)
  assert.match(worktreeDialogsSource, /if \(promptForName && worktreeDialogPendingRef\.current\) return/)
  assert.match(worktreeDialogsSource, /if \(promptForName\) worktreeDialogPendingRef\.current = true/)
  assert.match(worktreeDialogsSource, /if \(promptForName\) worktreeDialogPendingRef\.current = false/)
  assert.doesNotMatch(worktreeDialogsSource, /setCreatingWorktreeRootPath/)
  assert.match(worktreeDialogsSource, /autoLabel: true/)
  assert.match(worktreeDialogsSource, /suppressErrorDialogTypes: \['remote-sync-failed'\]/)
  assert.doesNotMatch(worktreeDialogsSource, /attempt < 5/)
  assert.match(tabsContextSource, /failure\.errorType === 'cancelled'/)
  assert.equal(
    [...tabsContextSource.matchAll(/if \(!runtime\.getWebContentsById\(result\.tabId\)\) return/g)].length,
    3,
  )
  assert.doesNotMatch(tabsContextSource, /runtime\.browser\.tabs\.some\(\(tab\) => tab\.tabId === result\.tabId\)/)
  assert.match(chatPageSource, /const isWorktreeUnavailable = isWorktreeCreating \|\| isWorktreeFailed/)
  assert.match(chatPageSource, /const showBranchControl = hasAttachedProject/)
  assert.match(chatPageSource, /const isBranchControlLoading = isWorktreeCreating/)
  assert.doesNotMatch(chatPageSource, /!hasResolvedBranchStatus/)
  assert.match(chatPageSource, /\? 'Loading'/)
  assert.doesNotMatch(chatPageSource, /Preparing worktree…/)
  assert.match(chatPageSource, /<WorktreeCreationFailure/)
  assert.doesNotMatch(chatPageSource, /<WorktreeLifecycleState/)
  assert.match(newtabPageSource, /<TipTapEditor/)
  assert.match(newtabPageSource, /disabled={!hasTyped \|\| isWorktreeUnavailable}/)
  assert.match(newtabPageSource, /\? 'Loading'/)
  assert.doesNotMatch(newtabPageSource, /Preparing worktree…/)
  assert.match(newtabPageSource, /<WorktreeCreationFailure/)
  assert.doesNotMatch(newtabPageSource, /<WorktreeLifecycleState/)
  assert.match(chatBranchDropdownSource, /lifecycleStatus === 'loading'/)
  assert.match(chatBranchDropdownSource, /\? 'Loading'/)
  assert.doesNotMatch(chatBranchDropdownSource, /Preparing worktree…/)
  assert.match(chatBranchDropdownSource, /data-worktree-status={lifecycleStatus}/)
  assert.match(chatBridgeSource, /worktreeStatus: extras\?\.worktreeStatus \?\? null/)
  assert.match(chatBridgeSource, /extras\?\.worktreeStatus \?\? ''/)
  assert.match(newtabBridgeSource, /const worktreeError = activeTabExtras\?\.worktreeError \?\? null/)
  for (const page of [chatPageSource, newtabPageSource]) {
    assert.match(page, /resolveSurfaceWorktreeStatus\([\s\S]*?projectAttachment\.worktreeRetrying/)
  }
  assert.match(tabsContextSource, /worktreeRetrying: !workspace/)
  assert.match(tabsContextSource, /worktreeRetrying: undefined/)
  assert.match(chatBridgeSource, /worktreeRetrying: extras\?\.worktreeRetrying \?\? false/)
  assert.match(newtabBridgeSource, /worktreeRetrying,/)
})
