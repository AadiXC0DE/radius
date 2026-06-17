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
  const newtabSource = readSolSource('src/renderer/internal-pages/newtab/NewTab.tsx')
  const newtabCommandHandlersSource = readSolSource('src/renderer/features/tabs/internal-pages/newtab-command-handlers.ts')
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
