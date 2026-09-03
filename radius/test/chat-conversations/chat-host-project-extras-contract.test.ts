import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readRadiusSource(path: string): string {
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
  const hostSource = readRadiusSource('src/renderer/features/chat/host/browser-shell-chat-host.tsx')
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
  const tabsContextSource = readRadiusSource('src/renderer/features/tabs/context/tabs-context.tsx')
  const runtimeSource = readRadiusSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const newtabSource = readRadiusSource('src/renderer/internal-pages/newtab/NewTab.tsx')
  const newtabCommandHandlersSource = readRadiusSource('src/renderer/features/tabs/internal-pages/newtab-command-handlers.ts')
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
  assert.match(newtabSource, /sendNewtabAttachProject\(post\)/)
  assert.match(newtabSource, /sendNewtabSelectRecentProject\(post/)
  assert.match(newtabSource, /sendNewtabRemoveProject\(post\)/)
  assert.match(newtabCommandHandlersSource, /onAttachProject/)
  assert.match(newtabCommandHandlersSource, /onSelectRecentProject/)
  assert.match(newtabCommandHandlersSource, /onRemoveProject/)
  assert.doesNotMatch(newtabSource, /attachProjectToBrowserTab\(/)
  assert.doesNotMatch(newtabSource, /detachProjectFromBrowserTab\(/)
})

test('worktree creation opens through the workspace-tab orchestration path', () => {
  const tabsContextSource = readRadiusSource('src/renderer/features/tabs/context/tabs-context.tsx')
  const worktreeDialogsSource = readRadiusSource('src/renderer/features/tabs/hooks/use-worktree-dialogs.tsx')
  const newtabAttachProjectSource = readRadiusSource('src/renderer/features/tabs/hooks/use-newtab-attach-project-subscription.ts')
  const chatPageSource = readRadiusSource('src/renderer/internal-pages/chat/main.tsx')
  const workspaceDescriptorSource = readRadiusSource('src/renderer/features/tabs/lib/workspace-tab-descriptor.ts')
  const openWorkspaceTabSource = sourceBetween(
    tabsContextSource,
    'const openWorkspaceTabWithProjectGroup = React.useCallback',
    'const openCreatedWorktreeTab = React.useCallback',
  )
  const openCreatedWorktreeTabSource = sourceBetween(
    tabsContextSource,
    'const openCreatedWorktreeTab = React.useCallback',
    'const handleWorktreeDeleted = React.useCallback',
  )
  const chatPageProjectAttachSource = sourceBetween(
    chatPageSource,
    'const handleAttachProject = React.useCallback',
    'const toggleBranchMenu = React.useCallback',
  )

  assert.match(openWorkspaceTabSource, /runtime\.createTabInNewGroup/)
  assert.match(openWorkspaceTabSource, /runtime\.createTabInNewGroup\([\s\S]*options\.activate !== false/)
  assert.match(openCreatedWorktreeTabSource, /activate:\s*true/)
  assert.doesNotMatch(openCreatedWorktreeTabSource, /shouldPreserveActiveStreamingChat/)
  assert.match(tabsContextSource, /@renderer\/features\/tabs\/lib\/workspace-tab-descriptor/)
  assert.doesNotMatch(tabsContextSource, /function workspaceLabelForTabDescriptor/)
  assert.match(workspaceDescriptorSource, /projectAttached/)
  assert.match(workspaceDescriptorSource, /projectToWorkspaceTabDescriptor/)

  assert.match(worktreeDialogsSource, /onCreationPrepared/)
  assert.match(worktreeDialogsSource, /openWorkspaceOnce\(payload\.workspace\)/)
  assert.match(worktreeDialogsSource, /openWorkspaceOnce\(response\.workspace\)/)
  assert.doesNotMatch(worktreeDialogsSource, /runtime\.createTab/)
  assert.doesNotMatch(worktreeDialogsSource, /recentProjectsStore/)
  assert.doesNotMatch(newtabAttachProjectSource, /recentProjectsStore/)
  assert.match(chatPageProjectAttachSource, /sendChatSurfaceAttachProject\(post\)/)
  assert.match(chatPageProjectAttachSource, /sendChatSurfaceSelectRecentProject\(post/)
  assert.match(chatPageProjectAttachSource, /sendChatSurfaceRemoveProject\(post\)/)
  assert.doesNotMatch(chatPageProjectAttachSource, /recentProjectsStore\.recordProjectOpen/)
})

test('chat tab restore metadata carries workspace identity', () => {
  const restoreSource = readRadiusSource('src/renderer/features/chat/tab-restore/use-chat-tab-restore.ts')
  const tabGroupsSource = readRadiusSource('src/renderer/features/tabs/groups/tab-groups.ts')
  const tabSessionSource = readRadiusSource('src/shared/tabs/tab-session.ts')

  assert.match(tabGroupsSource, /workspaceKind\?: BrowserShellWorkspaceKind/)
  assert.match(tabGroupsSource, /workspaceId\?: string/)
  assert.match(tabGroupsSource, /sourceProjectPath\?: string/)
  assert.match(tabSessionSource, /metadata\?: unknown/)
  assert.doesNotMatch(tabSessionSource, /chat\?: BrowserShellPersistedTabChatRestoreMetadata/)
  assert.doesNotMatch(tabSessionSource, /function normalizeTabChatRestoreMetadata/)
  assert.match(tabGroupsSource, /chatRestoreMetadataFromNativeMetadata/)
  assert.match(restoreSource, /const workspaceKind = extras\?\.workspaceKind/)
  assert.match(restoreSource, /const workspaceId = extras\?\.workspaceId/)
  assert.match(restoreSource, /const sourceProjectPath = extras\?\.sourceProjectPath/)
  assert.match(tabGroupsSource, /radius\?\.\s*chat/)
})

test('chat context identity carries workspace metadata for URL-only restores', () => {
  const hostSource = readRadiusSource('src/renderer/features/chat/host/browser-shell-chat-host.tsx')
  const sharedChatContractSource = readRadiusSource('src/shared/chat/contracts.ts')
  const bridgeSource = readRadiusSource('src/renderer/features/tabs/hooks/use-chat-internal-page-bridge.ts')
  const hostIdentityTypeSource = sourceBetween(
    hostSource,
    'export interface BrowserShellChatIdentity',
    'export interface BrowserShellChatContext',
  )
  const resolveContextSource = sourceBetween(
    hostSource,
    'const resolveChatContext = React.useCallback',
    'const activeChatContext = React.useMemo',
  )
  const buildProjectSnapshotSource = sourceBetween(
    bridgeSource,
    'function buildProjectSnapshot',
    'function emptyGitSnapshot',
  )

  assert.match(sharedChatContractSource, /workspaceKind\?: BrowserShellWorkspaceKind \| null/)
  assert.match(sharedChatContractSource, /workspaceId\?: string \| null/)
  assert.match(sharedChatContractSource, /sourceProjectPath\?: string \| null/)
  assert.match(hostIdentityTypeSource, /workspaceKind\?: BrowserShellWorkspaceKind \| null/)
  assert.match(hostIdentityTypeSource, /workspaceId\?: string \| null/)
  assert.match(hostIdentityTypeSource, /sourceProjectPath\?: string \| null/)
  assert.match(resolveContextSource, /workspaceKind: project\?\.kind \?\? extras\?\.workspaceKind/)
  assert.match(resolveContextSource, /workspaceId: project\?\.workspaceId \?\? extras\?\.workspaceId/)
  assert.match(resolveContextSource, /sourceProjectPath: project\?\.sourceProjectPath \?\? extras\?\.sourceProjectPath/)
  assert.match(buildProjectSnapshotSource, /workspaceKind: identity\?\.workspaceKind \?\? extras\?\.workspaceKind \?\? null/)
  assert.match(buildProjectSnapshotSource, /workspaceId: identity\?\.workspaceId \?\? extras\?\.workspaceId \?\? null/)
  assert.match(buildProjectSnapshotSource, /sourceProjectPath: identity\?\.sourceProjectPath \?\? extras\?\.sourceProjectPath \?\? null/)
})

test('ordinary new tabs clear stale chat host project extras', () => {
  const tabsContextSource = readRadiusSource('src/renderer/features/tabs/context/tabs-context.tsx')
  const activeTabHostSyncSource = readRadiusSource('src/renderer/features/tabs/hooks/use-active-tab-host-sync.ts')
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
