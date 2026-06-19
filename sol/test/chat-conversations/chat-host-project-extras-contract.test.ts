import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSolSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function sourceBetween(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start)
  assert.notEqual(startIndex, -1, `missing source marker: ${start}`)
  const endIndex = source.indexOf(end, startIndex)
  assert.notEqual(endIndex, -1, `missing source marker: ${end}`)
  return source.slice(startIndex, endIndex)
}

test('active tab context writes project workspace extras atomically', () => {
  const hostSource = readSolSource('src/renderer/features/chat/host/browser-shell-chat-host.tsx')
  const syncFieldsEqualSource = sourceBetween(
    hostSource,
    'function tabExtrasSyncFieldsEqual',
    'type RuntimeSelectionByConversationId',
  )
  const setActiveTabContextSource = sourceBetween(
    hostSource,
    'const setActiveBrowserTabContext',
    'const getSelectedConversationForTab',
  )

  assert.match(syncFieldsEqualSource, /workspaceKind/)
  assert.match(syncFieldsEqualSource, /workspaceId/)
  assert.match(syncFieldsEqualSource, /sourceProjectPath/)
  assert.match(syncFieldsEqualSource, /persistenceRootPath/)

  assert.match(setActiveTabContextSource, /request\.projectPath === undefined/)
  assert.match(setActiveTabContextSource, /projectWorkspaceTabExtras\(project\)/)
  assert.match(setActiveTabContextSource, /\.\.\.extrasPatch/)
})

test('project tab grouping is attach-time, not a continuous extras reconciliation loop', () => {
  const tabsContextSource = readSolSource('src/renderer/features/tabs/context/tabs-context.tsx')
  const runtimeSource = readSolSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const startChatSurfaceSource = readSolSource('src/renderer/features/shell/components/start-chat-split-surface.tsx')
  const createGroupWithTabSource = sourceBetween(
    runtimeSource,
    'const createGroupWithTab = React.useCallback',
    'const renameTabGroup = React.useCallback',
  )

  assert.doesNotMatch(tabsContextSource, /deriveProjectChatTabGroupInputs/)
  assert.doesNotMatch(tabsContextSource, /reconcileManagedProjectTabGroups/)
  assert.match(tabsContextSource, /attachProjectToBrowserTabAndGroup/)
  assert.match(tabsContextSource, /organizeTabIntoProjectGroup/)
  assert.match(tabsContextSource, /managed:\s*false/)
  assert.match(createGroupWithTabSource, /getWebContentsNamespace\(\)\.groupTabs\(\[tabId\]\)/)
  assert.match(createGroupWithTabSource, /syncTabs\(\)/)
  assert.match(startChatSurfaceSource, /attachProjectToBrowserTabAndGroup/)
  assert.match(startChatSurfaceSource, /detachProjectFromBrowserTabAndGroup/)
  assert.doesNotMatch(startChatSurfaceSource, /attachProjectToBrowserTab\(/)
  assert.doesNotMatch(startChatSurfaceSource, /detachProjectFromBrowserTab\(/)
})

test('worktree creation opens through the workspace-tab orchestration path', () => {
  const tabsContextSource = readSolSource('src/renderer/features/tabs/context/tabs-context.tsx')
  const worktreeDialogsSource = readSolSource('src/renderer/features/tabs/hooks/use-worktree-dialogs.tsx')
  const newtabAttachProjectSource = readSolSource('src/renderer/features/tabs/hooks/use-newtab-attach-project-subscription.ts')
  const startChatSurfaceSource = readSolSource('src/renderer/features/shell/components/start-chat-split-surface.tsx')
  const workspaceDescriptorSource = readSolSource('src/renderer/features/tabs/lib/workspace-tab-descriptor.ts')
  const openWorkspaceTabSource = sourceBetween(
    tabsContextSource,
    'const openWorkspaceTab = React.useCallback',
    'const openCreatedWorktreeTab = React.useCallback',
  )
  const openCreatedWorktreeTabSource = sourceBetween(
    tabsContextSource,
    'const openCreatedWorktreeTab = React.useCallback',
    'const handleWorktreeDeleted = React.useCallback',
  )
  const startChatProjectAttachSource = sourceBetween(
    startChatSurfaceSource,
    'const handlePickProject = React.useCallback',
    'const handleClearProject = React.useCallback',
  )

  assert.match(openWorkspaceTabSource, /runtime\.createTab\(buildAttachedWorkspaceNewtabUrl\(workspace\), false\)/)
  assert.match(openWorkspaceTabSource, /attachWorkspaceToBrowserTabAndGroup\(tabId, workspace\)/)
  assert.match(openWorkspaceTabSource, /runtime\.switchTab\(tabId\)/)
  assert.match(openCreatedWorktreeTabSource, /activate:\s*!shouldPreserveActiveStreamingChat/)
  assert.match(tabsContextSource, /@renderer\/features\/tabs\/lib\/workspace-tab-descriptor/)
  assert.doesNotMatch(tabsContextSource, /function workspaceLabelForTabDescriptor/)
  assert.match(workspaceDescriptorSource, /projectAttached/)
  assert.match(workspaceDescriptorSource, /projectToWorkspaceTabDescriptor/)

  assert.match(worktreeDialogsSource, /openWorkspaceTab\(response\.workspace\)/)
  assert.doesNotMatch(worktreeDialogsSource, /runtime\.createTab/)
  assert.doesNotMatch(worktreeDialogsSource, /recentProjectsStore/)
  assert.doesNotMatch(newtabAttachProjectSource, /recentProjectsStore/)
  assert.doesNotMatch(startChatProjectAttachSource, /recentProjectsStore\.recordProjectOpen/)
})

test('ordinary new tabs clear stale chat host project extras', () => {
  const tabsContextSource = readSolSource('src/renderer/features/tabs/context/tabs-context.tsx')
  const activeTabHostSyncSource = readSolSource('src/renderer/features/tabs/hooks/use-active-tab-host-sync.ts')
  const addTabSource = sourceBetween(
    tabsContextSource,
    'const addTab = React.useCallback',
    'const addTabToGroupRight = React.useCallback',
  )
  const contextValueSource = sourceBetween(
    tabsContextSource,
    'const tabsContextValue = useMemo<TabsContextProps>',
    'const tabsFrameActionRef = React.useRef',
  )

  assert.match(addTabSource, /await runtime\.addTab\(url\)/)
  assert.match(addTabSource, /removeBrowserTab\(tabId\)/)
  assert.match(addTabSource, /await runtime\.addTabToRight\(tabId\)/)
  assert.match(addTabSource, /removeBrowserTab\(createdTabId\)/)
  assert.match(contextValueSource, /addTab,\s*\n\s*addTabToRight,/)
  assert.doesNotMatch(contextValueSource, /addTab:\s*runtime\.addTab/)
  assert.doesNotMatch(contextValueSource, /addTabToRight:\s*runtime\.addTabToRight/)
  assert.match(activeTabHostSyncSource, /registerTabDestroyedCleanup/)
  assert.match(activeTabHostSyncSource, /chat-host:remove-browser-tab/)
})
