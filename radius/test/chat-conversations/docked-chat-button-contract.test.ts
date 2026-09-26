import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { isNewtabUrl } from '../../src/shared/internal-pages/urls.ts'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const rendererRoot = resolve(repoRoot, 'src/renderer')

function readBrowserShellSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function readRendererSources(dir = rendererRoot): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return readRendererSources(path)
    if (!entry.isFile() || !/\.[cm]?[tj]sx?$/.test(entry.name)) return []
    return readFileSync(path, 'utf8')
  })
}

test('chrome Chat button opens the docked panel instead of a split chat tab', () => {
  const sessionSource = readBrowserShellSource('src/renderer/features/shell/hooks/use-browser-shell-frame-session.ts')
  const topBarSource = readBrowserShellSource('src/renderer/features/shell/components/browser-top-bar.tsx')
  const rendererSources = readRendererSources()

  assert.match(sessionSource, /openChatPanelForActiveTab/)
  assert.match(sessionSource, /useChatPanel/)
  assert.match(sessionSource, /useBrowserShortcut\('chat\.toggle-side-panel', \(\) => \{[\s\S]*toggleChatPanel\(\)/)
  assert.match(sessionSource, /chatButtonAvailable: chromeVariant !== 'page-popup' && !chatPanelOpen && !chatButtonOpening/)
  assert.doesNotMatch(rendererSources.join('\n'), /openChatForActiveTabSplit/)
  assert.doesNotMatch(topBarSource, /Open chat split/)
})

test('selected internal-chat text asks in a separate sidechat surface', () => {
  const internalChatSource = readBrowserShellSource('src/renderer/internal-pages/chat/main.tsx')
  const commandBridgeSource = readBrowserShellSource('src/renderer/features/tabs/hooks/chat-command-bridge.ts')
  const bridgeBootstrapSource = readBrowserShellSource('src/renderer/features/tabs/runtime/renderer-chat-internal-page-runtime.ts')
  const bridgeRuntimeSource = readBrowserShellSource('src/renderer/features/tabs/runtime/renderer-chat-internal-page-runtime-service.ts')

  assert.match(internalChatSource, /type: 'ask-in-side-chat'/)
  assert.match(commandBridgeSource, /handleAskInSideChat/)
  assert.match(commandBridgeSource, /getDeps\(\)\.openDocked\(undefined, activeTab\.tabId/)
  assert.match(commandBridgeSource, /enqueueChatSurfaceQuoteAttachment/)
  assert.match(bridgeBootstrapSource, /openDocked: rendererChatConversationService\.openDocked/)
  assert.match(bridgeRuntimeSource, /activeBrowserViewContext: chatState\.activeBrowserViewContext/)
  assert.doesNotMatch(bridgeBootstrapSource, /useBrowserShellChatHost/)
  const askHandlerSource = commandBridgeSource.match(
    /const handleAskInSideChat = [\s\S]*?(?=\n {2}const ensureCommandSession)/,
  )?.[0]
  assert.ok(askHandlerSource)
  assert.match(askHandlerSource, /const activeTab = getTab\(\)/)
  assert.doesNotMatch(askHandlerSource, /getActiveTab/)
  assert.doesNotMatch(askHandlerSource, /sendMessage|handleSend|pendingSeed/)
  assert.doesNotMatch(commandBridgeSource, /setActiveConversation[\s\S]*handleAskInSideChat/)
})

test('the final split-pane Chat action stays AppKit-owned while its pane is inactive', () => {
  const splitCellSource = readBrowserShellSource('src/renderer/features/shell/components/browser-split-cell.tsx')
  const sessionSource = readBrowserShellSource('src/renderer/features/shell/hooks/use-browser-shell-frame-session.ts')
  const splitToolbarStoreSource = readBrowserShellSource('src/renderer/features/native-shell/native-split-pane-toolbar-store.ts')
  const topBarSource = readBrowserShellSource('src/renderer/features/shell/components/browser-top-bar.tsx')
  const panelSource = readBrowserShellSource('src/renderer/features/chat/components/legacy-chat-side-panel.tsx')
  const nativeControllerSource = readBrowserShellSource('native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift')
  const nativeChromeSource = readBrowserShellSource('native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeNavigationChrome.swift')

  assert.match(splitCellSource, /isNewtabUrl, NEWTAB_URL/)
  assert.match(splitCellSource, /const chatId = parseChatPageUrl\(cellUrl\)/)
  assert.match(splitCellSource, /const isLastVisible = leaf\.id === lastVisibleCellId/)
  assert.match(splitCellSource, /const chatButtonEligible =\s*isLastVisible && chatButtonAvailable/)
  assert.match(splitCellSource, /const chatButtonReserveSlot =\s*isLastVisible && reserveChatButtonSlot/)
  assert.doesNotMatch(splitCellSource, /chatButtonEligible[\s\S]*!chatId/)
  assert.doesNotMatch(splitCellSource, /chatButtonEligible[\s\S]*!isNewtab/)
  assert.doesNotMatch(splitCellSource, /parseTerminalPopoutPageUrl|terminalPopout/)
  assert.match(splitCellSource, /onToggle: chatButtonEligible \? handleChatButtonToggle : undefined/)
  assert.match(splitCellSource, /toggleChatPanel\(\)/)
  assert.match(sessionSource, /startChatButtonOpening\(\)/)
  assert.match(sessionSource, /reserveChatButtonSlot: chromeVariant !== 'page-popup' && !chatPanelOpen && chatButtonOpening/)
  assert.match(splitToolbarStoreSource, /function passiveToolbar\([\s\S]*chatActionVisible: boolean/)
  assert.match(splitToolbarStoreSource, /chatActionVisible,\s*chatActionEnabled: chatActionVisible/)
  assert.match(
    splitToolbarStoreSource,
    /input\.presentation\.chatActionVisible[\s\S]*leaf\.id === lastVisibleCellId/,
  )
  assert.doesNotMatch(topBarSource, /nativeChatToolbar|data-native-chat-action-spacer/)
  assert.match(topBarSource, /onToggleChatPanel \? \(\s*<Tooltip title="Open chat">/)
  assert.match(topBarSource, /reserveChatButtonSlot/)
  assert.match(topBarSource, /w-\[68px\]/)
  assert.match(nativeControllerSource, /splitPaneChatControlViews/)
  assert.match(nativeControllerSource, /updateSplitPaneChatControlViews/)
  assert.match(nativeControllerSource, /\.openChatPanel\(tabId: tabId, cellId: cellId\)/)
  assert.match(nativeChromeSource, /accessibilityScope\.map \{ "radius\.toolbar\.open-chat\./)
  assert.doesNotMatch(splitCellSource, /onToggleChatPanel=\{leaf\.id === lastVisibleCellId \? onToggleChatPanel : undefined\}/)
  assert.doesNotMatch(topBarSource, /aria-pressed=\{chatPanelOpen\}/)
  assert.doesNotMatch(topBarSource, /Close chat/)
  assert.match(panelSource, /title="Close chat"/)
  assert.match(panelSource, /onClick=\{close\}/)
})

test('fullscreen chat terminal button lives in chrome beside the address bar', () => {
  const topBarSource = readBrowserShellSource('src/renderer/features/shell/components/browser-top-bar.tsx')
  const cellTopBarSource = readBrowserShellSource('src/renderer/features/shell/components/browser-cell-top-bar.tsx')
  const chatSurfaceSource = readBrowserShellSource('src/renderer/features/chat/components/chat-surface.tsx')
  const chatProjectTerminalDockSource = readBrowserShellSource('src/renderer/features/chat/hooks/use-chat-project-terminal-dock.ts')
  const chatCommandBridgeSource = readBrowserShellSource('src/renderer/features/tabs/hooks/chat-command-bridge.ts')
  const shortcutProviderSource = readBrowserShellSource('src/renderer/lib/shortcuts/browser-shortcuts-provider.tsx')
  const newtabSource = readBrowserShellSource('src/renderer/internal-pages/newtab/NewTab.tsx')

  assert.match(shortcutProviderSource, /export function useRunBrowserShortcut/)
  assert.match(topBarSource, /onToggleTerminal\?: \(\) => void/)
  assert.match(cellTopBarSource, /const showTerminalChromeButton = chatAddressBarDisplay !== null/)
  assert.match(cellTopBarSource, /showTerminalToggleButton=\{showTerminalChromeButton\}/)
  assert.match(cellTopBarSource, /terminalToggleDisabled=\{!canToggleTerminal\}/)
  assert.match(cellTopBarSource, /const terminalProjectPath = chatAddressBarDisplay\?\.projectPath \?\? null/)
  assert.match(cellTopBarSource, /const canToggleTerminal = Boolean\(tab && chatAddressBarDisplay\)/)
  assert.match(cellTopBarSource, /function postTerminalToggleToWebContents/)
  assert.match(cellTopBarSource, /cell\.webContents \?\? frame\.getWebContentsById\(tab\.tabId\)/)
  assert.match(cellTopBarSource, /postTerminalToggleToWebContents\(targetWebContents, options\)/)
  assert.match(cellTopBarSource, /browser-shell:newtab-terminal-toggle/)
  assert.match(cellTopBarSource, /useBrowserShortcut\('terminal\.toggle', \(\) => \{[\s\S]*onToggleTerminal\(\{ focusIfOpen: true \}\)/)
  assert.match(cellTopBarSource, /browser-shell:project-terminal-toggle/)
  assert.match(cellTopBarSource, /browserTabId: tab\.tabId/)
  assert.match(cellTopBarSource, /focusIfOpen/)
  assert.match(topBarSource, /<ExtensionActionToolbar/)
  assert.match(topBarSource, /\{showTerminalToggleButton \? \(/)
  assert.match(topBarSource, /onClick=\{onToggleTerminal\}/)
  assert.match(topBarSource, /disabled=\{terminalToggleDisabled\}/)
  assert.match(topBarSource, /aria-label="Toggle terminal"/)
  assert.match(topBarSource, /<SquareTerminal className="size-\[17px\]" \/>/)
  assert.doesNotMatch(topBarSource, /runBrowserShortcut\('terminal\.toggle'\)/)
  assert.match(chatSurfaceSource, /useChatProjectTerminalDock/)
  assert.match(chatSurfaceSource, /<ProjectTerminalDock[\s\S]*allowHomeDirectory/)
  assert.match(chatSurfaceSource, /projectLabel=\{chatContext\.identity\.projectLabel \?\? \(chatContext\.identity\.projectPath \? undefined : 'Home'\)\}/)
  assert.match(chatProjectTerminalDockSource, /browser-shell:project-terminal-toggle/)
  assert.match(chatProjectTerminalDockSource, /detail\?\.browserTabId !== activeBrowserTabId/)
  assert.doesNotMatch(chatProjectTerminalDockSource, /useBrowserShortcut\('terminal\.toggle'/)
  assert.match(chatCommandBridgeSource, /browser-shell:newtab-terminal-toggle/)
  assert.match(chatCommandBridgeSource, /newtab:toggle-terminal', payload/)
  assert.match(newtabSource, /newtab:toggle-terminal/)
  assert.match(newtabSource, /<ProjectTerminalDock[\s\S]*allowHomeDirectory/)
  assert.match(newtabSource, /const terminalProjectPath = projectAttachment\.projectPath \?\? null/)
  assert.match(newtabSource, /projectLabel=\{terminalProjectLabel\}/)
  assert.match(newtabSource, /projectPath=\{terminalProjectPath\}/)
  assert.match(newtabSource, /const closeTerminalAndFocusInput = React\.useCallback/)
  assert.match(newtabSource, /onClose=\{closeTerminalAndFocusInput\}/)
  assert.match(newtabSource, /focusPageEditor\(inputRef\.current\)/)
  assert.doesNotMatch(newtabSource, /<SquareTerminal/)
  assert.doesNotMatch(
    chatSurfaceSource,
    /terminalFeature|\bSquareTerminal\b|Attach a project to open terminal/,
  )
})

test('fullscreen chat does not inherit the newtab bookmarks bar', () => {
  const cellTopBarSource = readBrowserShellSource('src/renderer/features/shell/components/browser-cell-top-bar.tsx')
  const chatHostSource = readBrowserShellSource('src/renderer/features/chat/host/browser-shell-chat-host.tsx')
  const chatContextSource = readBrowserShellSource('src/renderer/features/chat/context/chat-conversations-context.tsx')
  const chatSelectorsSource = readBrowserShellSource('src/renderer/features/chat/host/browser-shell-chat-host-selectors.ts')
  const chatChromeStateSource = readBrowserShellSource('src/renderer/features/chat/host/hooks/use-chat-chrome-state.ts')
  const chatCommandBridgeSource = readBrowserShellSource('src/renderer/features/tabs/hooks/chat-command-bridge.ts')

  assert.match(cellTopBarSource, /useChatChromeState/)
  assert.match(cellTopBarSource, /chatChromeState=\{chatChromeState\}/)
  assert.match(cellTopBarSource, /const chatAddressBarDisplay = chatChromeState\.addressBarDisplay/)
  assert.match(cellTopBarSource, /const newtab = isNewtabUrl\(cell\.cellUrl\)/)
  assert.match(cellTopBarSource, /const showNewtabBookmarks = newtab && !chatChromeState\.hasMessageActivity/)
  assert.match(cellTopBarSource, /useBookmarksBarItems\(shouldShowBookmarkBar \? cell\.webContents : null\)/)
  assert.match(
    cellTopBarSource,
    /const bookmarkBarItems = shouldShowBookmarkBar \? bookmarksBar\.items : undefined/,
  )
  assert.doesNotMatch(cellTopBarSource, /parseChatPageUrl/)
  assert.doesNotMatch(cellTopBarSource, /conversationHasMessageActivity/)
  assert.match(chatChromeStateSource, /const routedConversationId = React\.useMemo\(\(\) => parseChatPageUrl\(cellUrl\), \[cellUrl\]\)/)
  assert.match(chatChromeStateSource, /const surfaceConversationId = routedConversationId \?\? fallbackConversationId/)
  assert.match(chatChromeStateSource, /activeConversationIdByBrowserTabId\[browserTabId\] \?\? null/)
  assert.match(chatChromeStateSource, /deriveChatAddressBarDisplayMetadata/)
  assert.match(chatChromeStateSource, /conversationHasMessageActivity\(chatHostState, surfaceConversationId\)/)
  assert.doesNotMatch(chatChromeStateSource, /tabExtrasById\[browserTabId\]\?\.activeConversationId/)
  assert.match(chatHostSource, /markConversationMessageActivity: \(scopeId: string, conversationId: string, timestamp\?: number\) => void/)
  assert.match(chatHostSource, /const markConversationMessageActivity = rendererChatConversationService\.markConversationMessageActivity/)
  assert.match(chatContextSource, /markConversationMessageActivity: host\.markConversationMessageActivity/)
  assert.match(chatSelectorsSource, /export function conversationHasMessageActivity/)
  assert.match(chatSelectorsSource, /return typeof found\?\.conversation\.lastMessageAt === 'number'/)
  assert.match(chatCommandBridgeSource, /existingMessages\.length > 0\) \{[\s\S]*markConversationMessageActivity\(context\.identity\.scopeId, selected\.conversation\.id\)/)
  assert.match(chatCommandBridgeSource, /markConversationMessageActivity\([\s\S]*session\.context\.identity\.scopeId,[\s\S]*session\.identity\.conversation\.id,[\s\S]*\)[\s\S]*BrowserShellStreamingSessionService\.sendMessage/)
  assert.doesNotMatch(cellTopBarSource, /useBookmarksBarItems\(newtab \? cell\.webContents : null\)/)
  assert.doesNotMatch(cellTopBarSource, /const showNewtabBookmarks = newtab && chatAddressBarDisplay === null/)
  assert.equal(isNewtabUrl('radius://chat/?id=chat-1'), false)
})

test('terminal popout URLs render through the Radius Core extension contentview', () => {
  const cellContentSource = readBrowserShellSource('src/renderer/features/shell/components/browser-cell-content.tsx')
  const splitCellSource = readBrowserShellSource('src/renderer/features/shell/components/browser-split-cell.tsx')

  assert.doesNotMatch(cellContentSource, /TerminalPopoutSurface/)
  assert.doesNotMatch(cellContentSource, /parseTerminalPopoutPageUrl/)
  assert.match(cellContentSource, /\{webContents \? \(/)
  assert.match(cellContentSource, /<ContentViewportPane/)
  assert.doesNotMatch(cellContentSource, /import \{ ChatSplitSurface \}/)
  assert.doesNotMatch(cellContentSource, /<ChatSplitSurface/)
  assert.doesNotMatch(splitCellSource, /parseTerminalPopoutPageUrl|terminalPopout/)
  assert.match(splitCellSource, /const chatButtonEligible =\s*isLastVisible && chatButtonAvailable/)
})

test('project diff button lives in the Radius browser top bar', () => {
  const topBarSource = readBrowserShellSource('src/renderer/features/shell/components/browser-top-bar.tsx')
  const cellTopBarSource = readBrowserShellSource('src/renderer/features/shell/components/browser-cell-top-bar.tsx')
  const cellContentSource = readBrowserShellSource('src/renderer/features/shell/components/browser-cell-content.tsx')
  const splitCellSource = readBrowserShellSource('src/renderer/features/shell/components/browser-split-cell.tsx')
  const frameContextSource = readBrowserShellSource('src/renderer/features/shell/contexts/browser-shell-frame-context.tsx')
  const diffDockSource = readBrowserShellSource('src/renderer/features/project-git/diff/components/project-git-diff-dock.tsx')
  const diffDockStateSource = readBrowserShellSource('src/renderer/features/project-git/diff/lib/project-git-diff-dock-state.ts')
  const drawerSource = readBrowserShellSource('src/renderer/features/project-git/diff/components/project-git-diff-drawer.tsx')
  const chatSurfaceSource = readBrowserShellSource('src/renderer/features/chat/components/chat-surface.tsx')
  const chatSidePanelSource = readBrowserShellSource('src/renderer/features/chat/components/chat-side-panel-content.tsx')
  const runtimeSource = readBrowserShellSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const splitServiceSource = readBrowserShellSource(
    'src/renderer/features/tabs/runtime/renderer-tab-split-service.ts',
  )
  const tabsContextSource = readBrowserShellSource('src/renderer/features/tabs/context/tabs-context.tsx')
  const appSource = readBrowserShellSource('src/renderer/app/App.tsx')

  assert.doesNotMatch(topBarSource, /import \{[\s\S]*Diff[\s\S]*\} from 'lucide-react'/)
  assert.match(topBarSource, /function DiffViewerIcon/)
  assert.match(topBarSource, /viewBox="0 0 24 24"/)
  assert.match(topBarSource, /stroke="currentColor"/)
  assert.match(topBarSource, /M6 22a2 2 0 0 1-2-2V4/)
  assert.match(topBarSource, /aria-label="Open diff viewer"/)
  assert.match(topBarSource, /<DiffViewerIcon className="size-\[17px\]" \/>/)
  assert.match(splitCellSource, /ProjectGitDiffDockProvider/)
  assert.match(splitCellSource, /ProjectGitDiffDockLayout/)
  assert.match(splitCellSource, /browserShellTabExtrasStore\.subscribe/)
  assert.match(splitCellSource, /browserShellTabExtrasStore\.getExtras\(leaf\.tabId\)/)
  assert.match(splitCellSource, /enabled=\{diffDockEnabled\}/)
  assert.match(splitCellSource, /projectPath=\{attachedProjectPath\}/)
  assert.match(cellTopBarSource, /useOptionalProjectGitDiffDock/)
  assert.match(cellTopBarSource, /const diffProjectPath = diffDock\?\.projectPath \?\? null/)
  assert.match(cellTopBarSource, /frame\.openUrlInSplit\(buildRadiusCoreProjectGitDiffPageUrl/)
  assert.doesNotMatch(cellTopBarSource, /addTab\(buildRadiusCoreProjectGitDiffPageUrl/)
  assert.doesNotMatch(cellTopBarSource, /diffDock\.toggle\(\)/)
  assert.match(cellContentSource, /isRadiusCoreSurfaceUrl/)
  assert.match(cellContentSource, /function rendererPreviewDecisionForUrl\(rawUrl: string \| undefined\): \{/)
  assert.match(
    cellContentSource,
    /url\.protocol === 'radius:'/,
    'internal Radius pages should not briefly paint stale cached previews during split remounts',
  )
  assert.doesNotMatch(cellContentSource, /url\.protocol === 'browser-shell:'/, 'retired internal-page schemes must not remain active')
  assert.match(cellContentSource, /cellUrl=\{cellUrl\}/)
  assert.match(cellContentSource, /getCachedPreviewForWebContents\(webContents\.id, webContents\.url \|\| cellUrl\)/)
  assert.doesNotMatch(cellContentSource, /parseRadiusCoreExtensionSurfaceUrl/)
  assert.match(frameContextSource, /openUrlInSplit: \(url: string\) => Promise<number \| null>/)
  assert.match(runtimeSource, /const splitTabWithUrl = rendererTabContentRuntimeService\.splitTabWithUrl/)
  assert.match(splitServiceSource, /function splitTabUrl\(rawValue: string\)/)
  assert.match(splitServiceSource, /workspaceModel\.splitWithNewTab\(anchor\.id, url, \{[\s\S]*direction,[\s\S]*activeTab: 'created'/)
  assert.doesNotMatch(runtimeSource, /data-contentview-layout-transition/)
  assert.doesNotMatch(runtimeSource, /flushSync\(\(\) => setTabSlots\(layout\)\)/)
  assert.doesNotMatch(
    runtimeSource,
    /const splitTabWithUrl = React\.useCallback\([\s\S]*getWebContentsNamespace\(\)\.splitTabs/,
    'URL split should preserve renderer cell ids instead of accepting native-generated split cell ids',
  )
  assert.match(
    tabsContextSource,
    /tabsFrameActionRef\.current = \{[\s\S]*splitTabWithUrl: runtime\.splitTabWithUrl[\s\S]*\}/,
    'frame action proxy must expose the backing splitTabWithUrl implementation, not just the proxy method',
  )
  assert.match(cellTopBarSource, /onToggleDiffPanel=\{diffDock\?\.canOpen && tab \? handleToggleDiffPanel : undefined\}/)
  assert.doesNotMatch(cellTopBarSource, /browser-shell:project-git-diff-toggle/)
  assert.doesNotMatch(cellTopBarSource, /project-git-diff-close/)
  assert.doesNotMatch(cellTopBarSource, /frame\.diffPanelOpen/)
  assert.doesNotMatch(frameContextSource, /diffPanelOpen: boolean/)
  assert.match(drawerSource, /aria-label="Project diff drawer"/)
  assert.match(diffDockSource, /browser-shell:project-git-diff-toggle/)
  assert.match(diffDockSource, /shouldAcceptProjectGitDiffToggle/)
  assert.match(diffDockStateSource, /detail\?\.browserTabId !== context\.browserTabId/)
  assert.match(diffDockStateSource, /requestedProjectPath === attachedProjectPath/)
  assert.match(diffDockSource, /\{ dockState, widthPx \} = useProjectGitDiffDockEntry\(storeKey, DEFAULT_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX\)/)
  assert.match(diffDockSource, /updateProjectGitDiffDockEntry\(storeKey, DEFAULT_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX, updater\)/)
  assert.match(diffDockSource, /const setWidthPx = React\.useCallback/)
  assert.match(diffDockSource, /aria-label="Resize diff viewer"/)
  assert.doesNotMatch(chatSurfaceSource, /ProjectGitDiffDrawer/)
  assert.doesNotMatch(chatSurfaceSource, /rightDockOpen:\s*diffDrawer\.open && Boolean\(diffDrawer\.projectPath\)/)
  assert.match(chatSurfaceSource, /const reviewDiffTarget = React\.useMemo\(\(\) => resolveChatReviewDiffTarget/)
  assert.match(chatSurfaceSource, /const diffUrl = buildRadiusCoreProjectGitDiffPageUrl\(\{[\s\S]*initialFilePath: context\.selectedFilePath,[\s\S]*turnId,[\s\S]*turnFiles: context\.files,[\s\S]*\}\)/)
  assert.match(chatSurfaceSource, /handleOpenLink\(\{ kind: 'internal-split', url: diffUrl \}\)/)
  assert.match(chatSidePanelSource, /ProjectGitDiffDockProvider/)
  assert.match(chatSidePanelSource, /ProjectGitDiffDockLayout/)
  assert.match(chatSidePanelSource, /activeConversation\.browserTabId/)
  assert.match(chatSidePanelSource, /projectPath=\{targetContext\.diffProjectPath\}/)
  assert.match(chatSidePanelSource, /const sideChatSurfaceId = activeConversation\?\.browserViewContext/)
  assert.match(chatSidePanelSource, /<ChatSurface[\s\S]*surfaceId=\{sideChatSurfaceId\}/)
  assert.match(drawerSource, /ProjectGitDiffPanel/)
  assert.match(drawerSource, /className="flex h-full w-full/)
  assert.doesNotMatch(appSource, /ProjectGitDiffPanel/)
  assert.doesNotMatch(appSource, /diffPanelOpen=\{diffPanel\.open\}/)
  assert.doesNotMatch(appSource, /chromeHidden/)
  assert.doesNotMatch(appSource, /const diffPanelVisible = diffPanel\.open && diffPanel\.readyToShow/)
  assert.doesNotMatch(appSource, /onInitialContentReady/)
})

test('chat URL cells promote route ids into the active conversation surface', () => {
  const splitSurfaceSource = readBrowserShellSource('src/renderer/features/shell/components/chat-split-surface.tsx')
  const chatHostSource = readBrowserShellSource('src/renderer/features/chat/host/browser-shell-chat-host.tsx')
  const conversationServiceSource = readBrowserShellSource(
    'src/renderer/features/chat/host/renderer-chat-conversation-service.ts',
  )
  const setActiveConversationBody =
    chatHostSource.match(/const setActiveConversation = React\.useCallback\([\s\S]*?\n\s{2}const removeConversation =/)?.[0] ?? ''

  assert.match(splitSurfaceSource, /getConversationHistoryForScope/)
  assert.match(splitSurfaceSource, /getConversationsForScope/)
  assert.match(splitSurfaceSource, /openConversationFromHistory\(resolvedScopeId,\s*browserTabId,\s*chatId\)/)
  assert.match(splitSurfaceSource, /setActiveConversation\(browserTabId,\s*chatId\)/)
  assert.match(splitSurfaceSource, /surfaceId=\{`chat-page:\$\{browserTabId\}`\}/)
  assert.match(splitSurfaceSource, /Chat not found/)
  assert.doesNotMatch(splitSurfaceSource, /createConversationWithId\(request\)/)
  assert.match(conversationServiceSource, /export function chatPageSurfaceBinding/)
  assert.match(chatHostSource, /browserShellTabExtrasStore\.updateExtras\([\s\S]*activeConversationId/)
  assert.doesNotMatch(setActiveConversationBody, /activeConversationIdByBrowserViewId/)
})

test('newtab URL helper still identifies stateful newtab routes', () => {
  assert.equal(isNewtabUrl('radius://chat/'), true)
  assert.equal(isNewtabUrl('radius://chat/?projectAttached=1#ready'), true)
  assert.equal(isNewtabUrl('radius://newtab/'), true)
  assert.equal(isNewtabUrl('radius://newtab'), true)
  assert.equal(isNewtabUrl('radius://newtab/?projectAttached=1#ready'), true)
  assert.equal(isNewtabUrl('radius://newtab/start-chat?prompt=hello'), false)
  assert.equal(isNewtabUrl('radius://chat/?id=abc'), false)
  assert.equal(isNewtabUrl('https://example.com'), false)
})

test('docked chat panel is positioned in the visible right pane', () => {
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')

  assert.match(stylesSource, /\.two-pane-right\s*\{[^}]*position:\s*absolute;/s)
})

test('tab switches restore saved chat panel state without replaying open animation', () => {
  const appSource = readBrowserShellSource('src/renderer/app/App.tsx')
  const layoutSource = readBrowserShellSource('src/renderer/features/shell/components/two-pane-layout.tsx')

  assert.match(appSource, /openStateKey=\{chatPanel\.activeBrowserViewId\}/)
  assert.doesNotMatch(appSource, /diffPanel/)
  const chatHostStateSource = readBrowserShellSource('src/renderer/features/chat/host/browser-shell-chat-host-state.ts')
  const tabsContextSource = readBrowserShellSource('src/renderer/features/tabs/context/tabs-context.tsx')
  const routingSource = readBrowserShellSource(
    'src/renderer/features/tabs/runtime/renderer-chat-tab-routing-service.ts',
  )
  const browserStateServiceSource = readBrowserShellSource(
    'src/renderer/features/tabs/runtime/renderer-chat-browser-state-service.ts',
  )

  assert.match(chatHostStateSource, /activeBrowserViewContext: BrowserShellBrowserViewContext \| null/)
  assert.match(chatHostStateSource, /activeConversationIdByBrowserViewId: Record<string, string>/)
  assert.match(chatHostStateSource, /modeByBrowserViewId: Record<string, ChatPanelMode>/)
  assert.match(browserStateServiceSource, /function browserViewContextFromTabSlots/)
  assert.match(browserStateServiceSource, /this\.conversations\.syncBrowserTabs/)
  assert.match(browserStateServiceSource, /this\.conversations\.setActiveBrowserViewContext/)
  assert.match(tabsContextSource, /rendererChatTabRoutingService\.openChatPanelForActiveTab/)
  assert.doesNotMatch(tabsContextSource, /useChatTabRouting/)
  assert.doesNotMatch(tabsContextSource, /useActiveTabHostSync/)
  assert.match(routingSource, /this\.conversations\.openDocked\(options\.seedPrompt, activeTabId, browserViewContext\)/)
  assert.match(layoutSource, /openStateKey\?: React\.Key \| null/)
  assert.match(layoutSource, /const previousOpenStateKeyRef = React\.useRef<React\.Key \| null>\(openStateKey\)/)
  assert.match(layoutSource, /const openStateKeyChanged = openStateKey !== previousOpenStateKeyRef\.current/)
  assert.match(
    layoutSource,
    /if \(openStateKeyChanged\) \{[\s\S]*const restoredState = open \? 'open' : 'closed'[\s\S]*setAnimStateSynced\(restoredState\)[\s\S]*return[\s\S]*\}/,
  )
})

test('sidechat opened from a chat page creates a separate browser-view conversation', () => {
  const chatHostSource = readBrowserShellSource('src/renderer/features/chat/host/browser-shell-chat-host.tsx')
  const conversationServiceSource = readBrowserShellSource(
    'src/renderer/features/chat/host/renderer-chat-conversation-service.ts',
  )
  const contextServiceSource = readBrowserShellSource(
    'src/renderer/features/chat/host/renderer-chat-context-service.ts',
  )
  const sidePanelSource = readBrowserShellSource('src/renderer/features/chat/components/chat-side-panel-content.tsx')
  const legacySidePanelSource = readBrowserShellSource('src/renderer/features/chat/components/legacy-chat-side-panel.tsx')
  const chatSurfaceSource = readBrowserShellSource('src/renderer/features/chat/components/chat-surface.tsx')
  const pageAttachmentSource = readBrowserShellSource('src/renderer/features/chat/input/browser-shell-page-attachment.tsx')
  const browserStateServiceSource = readBrowserShellSource(
    'src/renderer/features/tabs/runtime/renderer-chat-browser-state-service.ts',
  )

  assert.match(conversationServiceSource, /function isChatPageContextUrl/)
  assert.match(conversationServiceSource, /export interface ChatSurfaceBinding/)
  assert.match(conversationServiceSource, /export function chatPageSurfaceBinding/)
  assert.match(conversationServiceSource, /export function sideChatSurfaceBinding/)
  assert.match(conversationServiceSource, /readonly openConversationForSurfaceBinding =/)
  assert.match(conversationServiceSource, /createConversationWithIdForBinding\([\s\S]*\{ bindToTab: false \}/)
  assert.match(conversationServiceSource, /const existingViewConversationId =/)
  assert.match(conversationServiceSource, /const triggeringChatConversationId = chatPageConversationIdFromUrl\(triggeringTabUrl\)/)
  assert.match(conversationServiceSource, /const binding = sideChatSurfaceBinding\(/)
  assert.match(conversationServiceSource, /\[targetViewContext\.id\]: binding\.conversationId/)
  assert.match(chatHostSource, /rendererChatConversationService\.openConversationForSurfaceBinding/)
  assert.match(chatHostSource, /rendererChatConversationService\.createConversationForBrowserView/)
  assert.doesNotMatch(chatHostSource, /cloneTabExtras|restoreBrowserTabExtrasStore|restoreBrowserViewOwnerTabState/)
  assert.doesNotMatch(chatHostSource, /triggeredFromChatPage[\s\S]*\? createConversation\(request\)[\s\S]*: openConversationForSurface\(request\)/)
  assert.match(conversationServiceSource, /preferredSideChatOwnerTabId\(/)
  assert.doesNotMatch(conversationServiceSource, /from 'react'/)
  assert.match(contextServiceSource, /if \(browserViewContext && !visibleTabIdSet\.has\(tabId\)\) return undefined/)
  assert.match(sidePanelSource, /showBranchControls=\{false\}/)
  assert.match(sidePanelSource, /surfaceId=\{sideChatSurfaceId\}/)
  assert.match(legacySidePanelSource, /const activeBrowserViewContext = useActiveBrowserViewContext\(\)/)
  assert.match(legacySidePanelSource, /const \{ openChatSplit \} = useTabsFrameActions\(\)/)
  assert.match(legacySidePanelSource, /const freshBrowserViewContext = activeBrowserViewContext[\s\S]*\?\? activeConversation\?\.browserViewContext[\s\S]*\?\? null/)
  assert.match(legacySidePanelSource, /createConversationForBrowserView\([\s\S]*freshBrowserViewContext[\s\S]*'docked'\)/)
  assert.match(legacySidePanelSource, /openChatSplit\(\{[\s\S]*browserTabId: activeConversation\.browserTabId[\s\S]*chatId: activeConversation\.conversation\.id[\s\S]*direction: 'right'/)
  assert.match(legacySidePanelSource, /if \(chatTabId !== null\) close\(\)/)
  assert.doesNotMatch(legacySidePanelSource, /expandToFullscreen/)
  assert.match(chatSurfaceSource, /browserViewContext\?\.visibleBrowserTabIds \?\? \[activeConversation\.browserTabId\]/)
  assert.match(chatSurfaceSource, /const resolvedSurfaceId = surfaceId \?\? \(/)
  assert.match(chatSurfaceSource, /surfaceId=\{resolvedSurfaceId\}/)
  assert.match(chatSurfaceSource, /useDraftInput\(activeConversation, updateConversationInputState, surfaceId\)/)
  assert.match(chatSurfaceSource, /permissions: permissionsFeature/)
  assert.match(chatSurfaceSource, /currentTabPageItems/)
  assert.match(pageAttachmentSource, /pageItems: ChatInputAttachmentItem\[\]/)
  assert.match(pageAttachmentSource, /return Boolean\(url\)/)
  assert.doesNotMatch(pageAttachmentSource, /\^radius:\\\/\\\//)
  assert.match(pageAttachmentSource, /pageAttachmentIdForConversation\(conversationId, displayedSource\.tabId\)/)
  assert.match(browserStateServiceSource, /const focusedSlot = focusedCellId/)
  assert.match(browserStateServiceSource, /const activeSlot = focusedSlot/)
  assert.match(browserStateServiceSource, /focusedBrowserTabId: focusedLeaf\?\.tabId \?\? \(/)
})

test('native shell chat projection cannot mutate tab-page or sidechat bindings', () => {
  const chatHostSource = readBrowserShellSource('src/renderer/features/chat/host/browser-shell-chat-host.tsx')
  const chatShellServiceSource = readBrowserShellSource(
    'src/renderer/features/chat/host/renderer-chat-shell-service.ts',
  )
  const conversationServiceSource = readBrowserShellSource(
    'src/renderer/features/chat/host/renderer-chat-conversation-service.ts',
  )
  const nativeApplicationControllerSource = readBrowserShellSource(
    'src/renderer/features/native-shell/native-browser-shell-application-controller.ts',
  )

  assert.doesNotMatch(chatHostSource, /rendererChatShellService\.(?:bindCommands|releaseCommands)/)
  assert.doesNotMatch(chatHostSource, /getFinderTargetState: actions\.getFinderTargetState/)
  assert.match(chatShellServiceSource, /rendererChatHostStore/)
  assert.match(chatShellServiceSource, /rendererChatConversationService/)
  assert.match(chatShellServiceSource, /activeConversationIdByBrowserViewId/)
  assert.match(chatShellServiceSource, /activeConversationIdByBrowserTabId/)
  assert.doesNotMatch(chatShellServiceSource, /setActiveConversation|openConversationForSurface/)
  assert.match(conversationServiceSource, /class RendererChatConversationService/)
  assert.match(conversationServiceSource, /readonly openDocked/)
  assert.doesNotMatch(conversationServiceSource, /from 'react'/)
  assert.doesNotMatch(
    nativeApplicationControllerSource,
    /useChatHost|useTabFinderTargetStateGetter/,
  )
})

test('docked chat rollback removes snapshot and crossfade machinery', () => {
  const splitCellSource = readBrowserShellSource('src/renderer/features/shell/components/browser-split-cell.tsx')
  const sessionSource = readBrowserShellSource('src/renderer/features/shell/hooks/use-browser-shell-frame-session.ts')
  const frameShellSource = readBrowserShellSource('src/renderer/features/shell/components/browser-shell-frame-shell.tsx')
  const contentViewportSource = readBrowserShellSource('src/renderer/features/contentview/components/content-viewport.tsx')
  const layoutSource = readBrowserShellSource('src/renderer/features/shell/components/two-pane-layout.tsx')
  const surfaceSource = readBrowserShellSource('src/renderer/features/shell/lib/browser-shell-frame-surface.ts')
  const mainSource = readBrowserShellSource('src/main/index.ts')
  const preloadSource = readBrowserShellSource('src/preload/lib/browser-shell.ts')
  const globalSource = readBrowserShellSource('src/renderer/global.d.ts')
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')

  for (const source of [
    splitCellSource,
    sessionSource,
    frameShellSource,
    contentViewportSource,
    layoutSource,
    surfaceSource,
    mainSource,
    preloadSource,
    globalSource,
    stylesSource,
  ]) {
    assert.doesNotMatch(source, /useChatPanelOpeningSnapshot/)
    assert.doesNotMatch(source, /ContentResizeSnapshot/)
    assert.doesNotMatch(source, /ChatTransition/)
    assert.doesNotMatch(source, /chat-transition/)
    assert.doesNotMatch(source, /content-resize-snapshot/)
    assert.doesNotMatch(source, /captureWindowRegion/)
    assert.doesNotMatch(source, /WindowRegionCapture/)
    assert.doesNotMatch(source, /data-content-resize-snapshot/)
  }

  assert.doesNotMatch(sessionSource, /snapshotApi/)
  assert.doesNotMatch(splitCellSource, /buildChatPanelSnapshotSource/)
  assert.doesNotMatch(splitCellSource, /data-browser-pane-snapshot-root/)
  assert.doesNotMatch(frameShellSource, /data-resize-snapshot/)
  assert.doesNotMatch(contentViewportSource, /useBodyChatPanelOpen/)
  assert.doesNotMatch(contentViewportSource, /data-chat-fullscreen-hidden/)
  assert.doesNotMatch(contentViewportSource, /clipPath/)
  assert.match(layoutSource, /const showVisualInset = !isFullscreen && \(animState === 'open' \|\| animState === 'opening'\)/)
  assert.doesNotMatch(layoutSource, /data-right-space-reserved/)
  assert.doesNotMatch(layoutSource, /setAnimStateSynced\('settling'\)/)
  assert.doesNotMatch(preloadSource, /captureWebContents/)
  assert.doesNotMatch(globalSource, /captureWebContents/)
})

test('docked chat panel inherits desktop side-pane inset spacing', () => {
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')

  assert.match(stylesSource, /\.two-pane-container\s*\{[^}]*border-radius:\s*8px;/s)
  assert.match(stylesSource, /\.two-pane-left-inset\s*\{[^}]*--browser-pane-corner-radius:\s*4px;/s)
  assert.match(stylesSource, /\.two-pane-left-inset\s*\{[^}]*border-radius:\s*4px;/s)
  assert.match(stylesSource, /\.two-pane-left-inset\s*>\s*div\s*\{[^}]*border-radius:\s*4px;/s)
  assert.match(stylesSource, /\.two-pane-right\s*\{[^}]*padding:\s*var\(--two-pane-gap\);/s)
  assert.match(stylesSource, /\.two-pane-right\s*\{[^}]*padding-left:\s*0;/s)
  assert.match(stylesSource, /\.two-pane-right\s*\{[^}]*padding-right:\s*2px;/s)
  assert.match(stylesSource, /\.two-pane-right\s*>\s*div\s*\{[^}]*border-radius:\s*8px;/s)
})

test('docked chat panel closes on unmodified Escape', () => {
  const panelSource = readBrowserShellSource('src/renderer/features/chat/components/legacy-chat-side-panel.tsx')
  const mainShortcutsSource = readBrowserShellSource('src/main/lib/browser-shortcuts.ts')
  const preloadSource = readBrowserShellSource('src/preload/lib/browser-shell.ts')

  assert.match(panelSource, /WEBSITE_KEYBINDING_EVENT/)
  assert.match(panelSource, /useBrowserShortcut\('chat\.close-side-panel', close\)/)
  assert.match(panelSource, /setChatPanelEscapeShortcutActive\(true\)/)
  assert.match(panelSource, /setChatPanelEscapeShortcutActive\(false\)/)
  assert.match(panelSource, /window\.addEventListener\('keydown', handleKeyDown\)/)
  assert.match(panelSource, /window\.addEventListener\(WEBSITE_KEYBINDING_EVENT, handleWebsiteKeybinding\)/)
  assert.match(panelSource, /event\.key !== 'Escape'/)
  assert.match(panelSource, /event\.defaultPrevented/)
  // Page-originated Esc is decided by the helper: it must be an unmodified
  // Esc, not default-prevented, and the conversation must not have a live
  // turn (an agent's synthetic keypress must never close its own chat).
  assert.match(panelSource, /shouldCloseChatPanelForWebsiteKeybinding\(\{[\s\S]*accelerator: detail\.accelerator,[\s\S]*defaultPrevented: Boolean\(detail\.defaultPrevented\),[\s\S]*conversationTurnActive: hasActiveChatTurn\(activeConversationIdRef\.current\),/)
  assert.match(panelSource, /const closeForEscape = \(defaultPrevented: boolean\) => \{[\s\S]*if \(defaultPrevented\) return[\s\S]*close\(\)/)
  assert.match(panelSource, /event\.preventDefault\(\)[\s\S]*closeForEscape\(false\)/)
  assert.match(panelSource, /if \(!shouldClose\) return[\s\S]*closeForEscape\(false\)/)
  assert.match(panelSource, /window\.removeEventListener\('keydown', handleKeyDown\)/)
  assert.match(panelSource, /window\.removeEventListener\(WEBSITE_KEYBINDING_EVENT, handleWebsiteKeybinding\)/)
  assert.match(mainShortcutsSource, /CHAT_PANEL_ESCAPE_ACCELERATOR = 'Esc'/)
  assert.match(mainShortcutsSource, /globalShortcut\.register\(CHAT_PANEL_ESCAPE_ACCELERATOR[\s\S]*dispatchBrowserShortcut\('chat\.close-side-panel'\)/)
  assert.match(mainShortcutsSource, /export function setChatPanelEscapeShortcutActive\(active: boolean\)/)
  assert.match(preloadSource, /setChatPanelEscapeShortcutActive: \(active: boolean\) => \{[\s\S]*BROWSER_CHAT_ESCAPE_SHORTCUT_SET_CHANNEL/)
})

test('docked chat panel header controls match desktop side-chat top row', () => {
  const panelSource = readBrowserShellSource('src/renderer/features/chat/components/legacy-chat-side-panel.tsx')
  const actionButtonSource = readBrowserShellSource('src/renderer/features/chat/components/header-action-button.tsx')

  assert.match(panelSource, /handleExpandChatClick/)
  assert.match(panelSource, /SquarePen/)
  assert.match(panelSource, /title="New chat"/)
  assert.match(panelSource, /onClick=\{handleNewChatClick\}/)
  assert.match(panelSource, /stopBrowserShellChatSession/)
  assert.match(panelSource, /showStoppedNotice: false/)
  assert.match(panelSource, /setIsNewChatFading\(true\)/)
  assert.match(panelSource, /window\.setTimeout\(\(\) => \{[\s\S]*createConversationForBrowserView\(\{/)
  assert.match(panelSource, /fadeOutContent=\{isNewChatFading\}/)
  assert.match(panelSource, /onClick=\{\(\) => \{ void handleExpandChatClick\(\) \}\}/)
  assert.doesNotMatch(panelSource, /openChatInNewTab/)
  assert.doesNotMatch(panelSource, /openFullscreenChatTab/)
  assert.match(panelSource, /className="w-full shrink-0 border-b transition-all duration-200 ease-in-out"/)
  assert.match(panelSource, /borderColor:\s*'var\(--pane-bg-solid,\s*var\(--window-c-bg-base,\s*#fff\)\)'/)
  assert.match(panelSource, /className="flex h-\[37px\] items-center gap-1 pl-2 pr-1"/)
  assert.doesNotMatch(panelSource, /className="flex h-\[38px\] items-center gap-1 pl-2 pr-1 border-b"/)
  assert.match(actionButtonSource, /className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md/)
  assert.doesNotMatch(actionButtonSource, /h-9 w-9/)
  assert.doesNotMatch(actionButtonSource, /rounded-\[9px\]/)
})

test('legacy Chat keeps its renderer fade while native Chat delegates transition ownership to AppKit', () => {
  const panelSource = readBrowserShellSource('src/renderer/features/chat/components/chat-side-panel.tsx')
  const legacyPanelSource = readBrowserShellSource('src/renderer/features/chat/components/legacy-chat-side-panel.tsx')
  const panelContentSource = readBrowserShellSource('src/renderer/features/chat/components/chat-side-panel-content.tsx')
  const panelHelperSource = readBrowserShellSource('src/renderer/features/chat/components/chat-side-panel.helpers.ts')
  const surfaceSource = readBrowserShellSource('src/renderer/features/chat/components/chat-surface.tsx')
  const layoutSource = readBrowserShellSource('src/renderer/features/chat/components/chat-surface-layout.tsx')
  const sessionHookSource = readBrowserShellSource('src/renderer/features/chat/host/hooks/use-browser-shell-chat-session.ts')
  const sessionControlSource = readBrowserShellSource(
    'src/renderer/features/chat/host/browser-shell-chat-session-control.ts',
  )
  const nativeChatSource = readBrowserShellSource(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeChatPanel.swift',
  )
  const nativeControllerSource = readBrowserShellSource(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift',
  )

  assert.match(panelSource, /if \(nativeChrome\) return <ChatSidePanelContent fadeOutContent=\{false\} \/>/)
  assert.match(panelSource, /React\.lazy\(async \(\) =>/)
  assert.match(panelSource, /import\('\.\/legacy-chat-side-panel'\)/)
  assert.doesNotMatch(panelSource, /useBrowserShortcut|newChatTimerRef|HeaderActionButton/)
  assert.match(legacyPanelSource, /export function LegacyChatSidePanel\(\)/)
  assert.match(legacyPanelSource, /resolveChatSidePanelTargetContext/)
  assert.match(panelContentSource, /<ChatSurface/)
  assert.match(panelHelperSource, /project\?\.rootPath \?\? workspaceProject\?\.cwdPath \?\? targetTabExtras\?\.projectPath/)
  assert.match(panelHelperSource, /diffProjectPath: projectPath \?\? null/)
  assert.match(surfaceSource, /fadeOutContent\?: boolean/)
  assert.match(surfaceSource, /fadeOutContent=\{controller\.fadeOutContent\}/)
  assert.match(surfaceSource, /suppressAgentRunCopyButton=\{Boolean\(activePlanReply\) \|\| fadeOutContent\}/)
  assert.match(layoutSource, /CHAT_SURFACE_CONTENT_FADE_DURATION_MS/)
  assert.match(layoutSource, /opacity:\s*fadeOutContent \? 0 : 1/)
  assert.match(layoutSource, /pointerEvents:\s*fadeOutContent \? 'none' : undefined/)
  assert.match(sessionHookSource, /export \{ stopBrowserShellChatSession \} from '\.\.\/browser-shell-chat-session-control'/)
  assert.match(sessionControlSource, /export function stopBrowserShellChatSession/)
  assert.match(sessionControlSource, /showStoppedNotice\?: boolean/)
  assert.match(sessionControlSource, /options\.showStoppedNotice !== false/)
  assert.match(sessionControlSource, /browserShellRadiusTurnStore\.markActiveTurnStopped/)
  assert.match(sessionControlSource, /BrowserShellStreamingSessionService\.stop/)
  assert.match(nativeChatSource, /newConversationTransitionDuration: TimeInterval = 0\.52/)
  assert.match(nativeChatSource, /final class RadiusNativeChatPanelTransitionView/)
  assert.match(nativeControllerSource, /chatPanelTransitionView\.obscure/)
  assert.match(nativeControllerSource, /chatPanelTransition\.shouldReveal/)
})

test('browser-shell empty chat uses the shared desktop empty state', () => {
  const chatSurfaceSource = readBrowserShellSource('src/renderer/features/chat/components/chat-surface.tsx')
  const rendererSources = readRendererSources()

  assert.doesNotMatch(
    chatSurfaceSource,
    /Ask the Radius agent a question\. Conversations are saved locally to\s+this profile\./,
  )
  assert.doesNotMatch(chatSurfaceSource, /renderEmptyState=\{/)
  assert.doesNotMatch(chatSurfaceSource, /CapabilityPillsEmptyState/)
  assert.doesNotMatch(rendererSources.join('\n'), /function CapabilityPillsEmptyState/)
  assert.doesNotMatch(rendererSources.join('\n'), /Reference code/)
})

test('browser-shell transcript uses shared desktop-parity agent rendering', () => {
  const rendererSource = readBrowserShellSource('src/renderer/features/chat/components/agent-item-renderer.tsx')

  assert.match(rendererSource, /SharedAgentItemRenderer/)
  assert.doesNotMatch(rendererSource, /const markdownComponents\s*=/)
  assert.doesNotMatch(rendererSource, /function ToolItemView/)
})

test('browser-shell sticky user-message scrim follows the shared chat theme', () => {
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')

  assert.match(
    stylesSource,
    /--chat-canvas-scrim:\s*color-mix\(in srgb,\s*var\(--pane-bg-solid\)\s*88%,\s*transparent\);/,
  )
  assert.match(
    stylesSource,
    /--chat-canvas-scrim:\s*color-mix\(in srgb,\s*var\(--pane-bg-solid\)\s*84%,\s*transparent\);/,
  )
  assert.doesNotMatch(stylesSource, /--chat-canvas-scrim:\s*rgba\(252,\s*252,\s*251,\s*0\.9\);/)
  assert.doesNotMatch(stylesSource, /--chat-canvas-scrim:\s*rgba\(15,\s*15,\s*15,\s*0\.86\);/)
})

test('fullscreen chat hides the floating generating tab above follow-up input', () => {
  const layoutSource = readBrowserShellSource('src/renderer/features/chat/components/chat-surface-layout.tsx')
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')

  assert.match(layoutSource, /data-browser-shell-chat-presentation=\{presentation\}/)
  assert.match(
    stylesSource,
    /\[data-browser-shell-chat-presentation='fullscreen'\]\s+\.generating-indicator\s*\{[^}]*display:\s*none;/s,
  )
})
