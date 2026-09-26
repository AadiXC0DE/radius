import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  dispatchNativeBrowserShellIntent,
  type NativeBrowserShellCommandActions,
  type NativeBrowserShellIntentEffects,
} from '../../src/renderer/features/native-shell/native-browser-shell-intents.ts'
import {
  NativeBrowserShellMainRendererGeometryController,
  NativeBrowserShellViewportGeometryController,
} from '../../src/shared/native-shell/viewport-geometry-controller.ts'
import {
  resolveNativeSinglePaneLayoutInput,
} from '../../src/renderer/features/native-shell/native-single-pane-layout-store.ts'
import {
  nativeBrowserShellClearableTabIds,
  selectNativeBrowserShellState,
  type NativeBrowserShellSnapshotInput,
} from '../../src/renderer/features/native-shell/native-browser-shell-state.ts'
import { parseNativeBrowserShellIntent } from '../../src/shared/native-shell/intents.ts'
import { sanitizeNativeBrowserShellState } from '../../src/shared/native-shell/sanitize.ts'
import {
  NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
  type NativeBrowserShellIntent,
} from '../../src/shared/native-shell/contracts.ts'

const repoRoot = resolve(import.meta.dirname, '../..')

function source(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

test('tab renaming stays in the native row and never creates a sheet', () => {
  const inlineRename = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeInlineTabTitle.swift',
  )
  const controller = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift',
  )
  assert.match(inlineRename, /NSTextFieldDelegate/)
  assert.match(inlineRename, /radius\.rename-tab\.field/)
  assert.match(inlineRename, /hasMarkedText\(\)/)
  assert.match(inlineRename, /NSEvent\.removeMonitor/)
  assert.doesNotMatch(inlineRename, /NSAlert|beginSheetModal|NSPanel/)
  assert.doesNotMatch(controller, /presentRenameSheet\(\.tab/)
  assert.match(controller, /inlineTitle\(forTabId: tabId\)/)
})

test('chat activity survives the native snapshot and sanitization independently of rasterized favicons', () => {
  const { input } = nativeShellTestState()
  for (const status of ['streaming', 'done', undefined] as const) {
    const state = sanitizeNativeBrowserShellState(selectNativeBrowserShellState({
      ...input,
      tabs: input.tabs.map((tab, index) => index === 1 ? { ...tab, faviconStatus: status } : tab),
    }))
    assert.equal(state.tabs[1]?.faviconStatus, status)
    assert.deepEqual(state.tabs[1]?.favicons, ['data:image/png;base64,two'])
    assert.equal(state.tabs[1]?.loading, false, 'agent activity is not document loading')
    assert.equal(state.tabs[0]?.faviconStatus, undefined, 'do not animate unrelated tabs')
  }
  assert.equal(sanitizeNativeBrowserShellState({
    tabs: [{ tabId: 1, faviconStatus: 'anything-else' }],
  }).tabs[0]?.faviconStatus, undefined)
})

test('native browser shell state rejects invalid tab identities and caps untrusted strings', () => {
  const state = sanitizeNativeBrowserShellState({
    shellId: 's'.repeat(300),
    profileName: 'p'.repeat(200),
    accentColor: '#123456-with-extra-data',
    sidebarCollapsed: true,
    activeTabId: -4,
    sidebarWidth: 9_999,
    sidebarMinimumWidth: 212,
    contentFullscreenWebContentsId: 42,
    browserContentHidden: false,
    tabs: [
      { tabId: -1, title: 'invalid' },
      {
        tabId: 42,
        title: 't'.repeat(1_200),
        url: 'https://example.com',
        active: true,
        pinned: false,
        loading: true,
        audible: true,
        muted: false,
        favicons: ['https://example.com/favicon.ico'],
      },
    ],
    tabGroups: [{
      id: 'group-1',
      name: 'Research',
      tabIds: [42, -1],
      collapsed: true,
      pinned: false,
    }],
    splitLayout: {
      slots: [{
        id: 'slot-1',
        root: {
          kind: 'split',
          id: 'split-1',
          axis: 'horizontal',
          children: [
            { kind: 'leaf', id: 'cell-1', tabId: 42 },
            { kind: 'leaf', id: '', tabId: -2 },
          ],
        },
      }],
      activeSlotId: 'slot-1',
      focusedCellId: 'cell-1',
    },
  })

  assert.equal(state.protocolVersion, NATIVE_BROWSER_SHELL_PROTOCOL_VERSION)
  assert.equal(state.revision, 0)
  assert.equal(state.shellId.length, 256)
  assert.equal(state.profileName.length, 160)
  assert.equal(state.accentColor.length, 16)
  assert.equal(state.sidebarCollapsed, true)
  assert.equal(state.activeTabId, null)
  assert.equal(state.sidebarWidth, 600)
  assert.equal(state.sidebarMinimumWidth, 212)
  assert.equal(state.contentFullscreen, true)
  assert.equal(state.nativeSplitControlEnabled, false)
  assert.deepEqual(state.chatPanel, {
    mode: 'closed',
    surfaceId: null,
    browserViewId: null,
    conversationId: null,
  })
  assert.deepEqual(state.singlePaneLayout, {
    layoutRevision: 0,
    enabled: false,
    targetWebContentsId: null,
    bookmarksVisible: false,
    extensionToolbarVisible: false,
    extensionActions: [],
    terminalActionVisible: false,
    terminalActionEnabled: false,
    diffActionVisible: false,
    diffActionEnabled: false,
    pwaInstallActionVisible: false,
    pwaInstallActionEnabled: false,
    pwaInstallAppName: null,
    chatActionVisible: false,
    bookmarkActionVisible: false,
    bookmarkActionEnabled: false,
    bookmarkActionBookmarked: false,
    permissionPromptHost: null,
    permissionPromptId: null,
    permissionPromptKind: null,
    siteMenuVisible: false,
    siteActionEnabled: false,
    siteActionMenuOpen: false,
    siteActionPrivateBrowsing: false,
  })
  assert.equal(state.projectsCollapsed, false)
  assert.deepEqual(state.tabSections, [])
  assert.equal(state.tabs.length, 1)
  assert.equal(state.tabs[0]?.tabId, 42)
  assert.equal(state.tabs[0]?.title.length, 1_000)
  assert.equal(state.tabs[0]?.audible, true)
  assert.equal(state.tabs[0]?.canGoBack, false)
  assert.equal(state.tabs[0]?.canGoForward, false)
  assert.deepEqual(state.tabs[0]?.favicons, ['https://example.com/favicon.ico'])
  assert.deepEqual(state.tabGroups[0]?.tabIds, [42])
  assert.equal(state.splitLayout.slots[0]?.root.kind, 'split')
})

test('native browser windows route around the compatibility shell and preserve browser services', () => {
  const removedReactAdapter = resolve(
    repoRoot,
    'src/renderer/features/native-shell/native-browser-shell.tsx',
  )
  const adapter = ''
  const applicationController = source(
    'src/renderer/features/native-shell/native-browser-shell-application-controller.ts',
  )
  const applicationBootstrap = source(
    'src/renderer/features/native-shell/native-browser-shell-application-bootstrap.ts',
  )
  const rendererBootstrap = source(
    'src/renderer/features/native-shell/native-browser-shell-renderer-bootstrap.ts',
  )
  const modeStore = source(
    'src/renderer/features/native-shell/native-browser-shell-mode.ts',
  )
  const dispatcher = source('src/renderer/features/native-shell/native-browser-shell-intents.ts')
  const session = source(
    'src/renderer/features/native-shell/native-browser-shell-session.ts',
  )
  const splitMenuService = source(
    'src/renderer/features/native-shell/native-browser-shell-split-menu-service.ts',
  )
  const tabSearchService = source(
    'src/renderer/features/native-shell/native-browser-shell-tab-search-service.ts',
  )
  const profileMenuService = source(
    'src/renderer/features/native-shell/native-browser-shell-profile-menu-service.ts',
  )
  const hoverCardService = source(
    'src/renderer/features/native-shell/native-browser-shell-hover-card-service.ts',
  )
  const tabsSource = source(
    'src/renderer/features/native-shell/native-browser-shell-tabs-source.ts',
  )
  const tabsBridge = source(
    'src/renderer/features/native-shell/native-browser-shell-tabs-bridge.ts',
  )
  const singlePaneLayoutStore = source(
    'src/renderer/features/native-shell/native-single-pane-layout-store.ts',
  )
  const nativePaneSurfaceService = source(
    'src/renderer/features/native-shell/renderer-native-pane-surface-service.ts',
  )
  const nativeWebContentsKeybindingService = source(
    'src/renderer/lib/shortcuts/renderer-native-web-contents-keybinding-service.ts',
  )
  const pageZoomIndicatorService = source(
    'src/renderer/features/navigation/services/renderer-page-zoom-indicator-service.ts',
  )
  const pageZoomCommandService = source(
    'src/renderer/features/navigation/services/renderer-page-zoom-command-service.ts',
  )
  const nativePageZoomShortcutService = source(
    'src/renderer/features/navigation/services/renderer-native-page-zoom-shortcut-service.ts',
  )
  const browserShortcutProvider = source(
    'src/renderer/lib/shortcuts/browser-shortcuts-provider.tsx',
  )
  const browserShortcutTransport = source(
    'src/renderer/lib/shortcuts/renderer-browser-shortcut-transport.ts',
  )
  const applicationShortcutService = source(
    'src/renderer/lib/shortcuts/renderer-application-shortcut-service.ts',
  )
  const nativeBrowserShortcutService = source(
    'src/renderer/lib/shortcuts/renderer-native-browser-shortcut-service.ts',
  )
  const keybindingsState = source(
    'src/renderer/lib/shortcuts/keybindings-state.ts',
  )
  const projectGitDiffDockStore = source(
    'src/renderer/features/project-git/diff/lib/project-git-diff-dock-store.ts',
  )
  const settingsPreferencesStore = source(
    'src/renderer/features/settings/state/settings-preferences-store.ts',
  )
  const sidebarPresentationStore = source(
    'src/renderer/features/native-shell/renderer-sidebar-presentation-store.ts',
  )
  const chatShellService = source(
    'src/renderer/features/chat/host/renderer-chat-shell-service.ts',
  )
  const chatConversationService = source(
    'src/renderer/features/chat/host/renderer-chat-conversation-service.ts',
  )
  const chatHostStore = source(
    'src/renderer/features/chat/host/renderer-chat-host-store.ts',
  )
  const tabProductService = source(
    'src/renderer/features/tabs/runtime/renderer-tab-product-service.ts',
  )
  const chatHost = source(
    'src/renderer/features/chat/host/browser-shell-chat-host.tsx',
  )
  const profilesStore = source(
    'src/renderer/features/profiles/state/renderer-profiles-store.ts',
  )
  const appearanceStore = source(
    'src/renderer/shared/appearance/renderer-appearance-store.ts',
  )
  const projectService = source(
    'src/renderer/features/native-shell/native-browser-shell-project-service.ts',
  )
  const contextMenuService = source(
    'src/renderer/features/native-shell/native-browser-shell-context-menu-service.ts',
  )
  const worktreeDialogs = source(
    'src/renderer/features/tabs/hooks/use-worktree-dialogs.tsx',
  )
  const projectWorkspaceService = source(
    'src/renderer/features/tabs/runtime/project-workspace-service.ts',
  )
  const projectCommandService = source(
    'src/renderer/features/tabs/runtime/renderer-project-command-service.ts',
  )
  const selector = source('src/renderer/features/native-shell/native-browser-shell-state.ts')
  const mainHost = source('src/main/features/native-shell/native-browser-shell.ts')
  const findInPageMain = source('src/main/features/find-in-page/find-in-page.ts')
  const findInPageService = source(
    'src/renderer/features/find-in-page/renderer-find-in-page-service.ts',
  )
  const downloadsPresentationService = source(
    'src/renderer/features/downloads/renderer-downloads-presentation-service.ts',
  )
  const downloadsHook = source(
    'src/renderer/features/downloads/hooks/useDownloadsHistory.ts',
  )
  const passwordSavePromptService = source(
    'src/renderer/features/passwords/renderer-password-save-prompt-service.ts',
  )
  const chooserDialogService = source(
    'src/renderer/features/permissions/renderer-chooser-dialog-service.ts',
  )
  const chooserDialogHook = source(
    'src/renderer/features/permissions/use-chooser-dialogs.ts',
  )
  const mainPasswordSavePrompt = source(
    'src/main/features/passwords/password-save-prompt.ts',
  )
  const browserFrameShell = source(
    'src/renderer/features/shell/components/browser-shell-frame-shell.tsx',
  )
  const browserFrame = source(
    'src/renderer/features/shell/components/browser-frame.tsx',
  )
  const mainProfileIpc = source(
    'src/main/features/profiles/ipc/register-profile-ipc.ts',
  )
  const mainProfileCommand = source(
    'src/main/features/profiles/profile-menu-command.ts',
  )
  const mainTabSearch = source('src/main/features/tabs/tab-search.ts')
  const mainContextMenu = source('src/main/features/tabs/tab-context-menu.ts')
  const mainBookmarks = source('src/main/features/bookmarks/bookmarks.ts')
  const mainSiteMenu = source('src/main/features/site-menu/site-menu.ts')
  const mainPermissions = source('src/main/features/permissions/permissions.ts')
  const mainChoosers = source('src/main/features/permissions/choosers.ts')
  const contextMenuModel = source('src/main/features/tabs/tab-context-menu-model.ts')
  const nativeBridge = source(
    'src/main/features/native-shell/native-browser-shell-bridge.ts',
  )
  const nativeProfileMenu = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeProfileMenu.swift',
  )
  const nativeTabSearch = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeTabSearchMenu.swift',
  )
  const nativeContextMenu = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeContextMenu.swift',
  )
  const nativeRenameSheet = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeRenameSheet.swift',
  )
  const nativeBookmarkPopover = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBookmarkPopover.swift',
  )
  const nativeSiteMenu = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeSiteMenu.swift',
  )
  const nativePermissionPopover = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativePermissionPopover.swift',
  )
  const nativeDownloadsControl = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeDownloadsControl.swift',
  )
  const nativeDownloadsPopover = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeDownloadsPopover.swift',
  )
  const mainDownloadsPopoverRouter = source(
    'src/main/features/downloads/native-downloads-popover-router.ts',
  )
  const nativeFindInPage = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeFindInPage.swift',
  )
  const nativePasswordSavePrompt = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativePasswordSavePrompt.swift',
  )
  const nativeChooserDialog = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeChooserDialog.swift',
  )
  const nativeAddonBridge = source(
    'native/macos-native-browser-shell/src/native_browser_shell_bridge.mm',
  )
  const nativeController = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift',
  )
  const app = source('src/renderer/app/App.tsx')
  const rendererRoot = source('src/renderer/app/renderer-root.tsx')
  const nativeBrowserHostApp = source('src/renderer/app/native-browser-host-app.tsx')
  const browserRendererBaseProviders = source(
    'src/renderer/app/browser-renderer-base-providers.tsx',
  )
  const browserRendererProviders = source('src/renderer/app/browser-renderer-providers.tsx')
  const browserWindowFramePresentation = source(
    'src/renderer/app/browser-window-frame-presentation.ts',
  )
  const twoPaneLayout = source(
    'src/renderer/features/shell/components/two-pane-layout.tsx',
  )
  const viewportGeometryController = source(
    'src/shared/native-shell/viewport-geometry-controller.ts',
  )
  const nativeChatPanel = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeChatPanel.swift',
  )
  const nativeSidechatSurfaceHook = source(
    'src/renderer/features/chat/host/use-native-sidechat-content-surface.ts',
  )
  const nativeSidechatSurfaceService = source(
    'src/renderer/features/chat/host/renderer-native-sidechat-surface-service.ts',
  )
  const legacySidebarEntryPoints = source(
    'src/renderer/app/legacy-sidebar-entry-points.tsx',
  )
  const rendererMain = source('src/renderer/main.tsx')
  const authSessionStore = source(
    'src/renderer/features/auth/renderer-auth-session-store.ts',
  )
  const tabsContext = source('src/renderer/features/tabs/context/tabs-context.tsx')
  const contentViewRuntime = source(
    'src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
  )
  const browserCellContent = source(
    'src/renderer/features/shell/components/browser-cell-content.tsx',
  )
  const browserTopBar = source(
    'src/renderer/features/shell/components/browser-top-bar.tsx',
  )
  const browserSplitCell = source(
    'src/renderer/features/shell/components/browser-split-cell.tsx',
  )
  const tabContentRuntimeService = source(
    'src/renderer/features/tabs/runtime/renderer-tab-content-runtime-service.ts',
  )
  const contentFetchService = source(
    'src/renderer/features/content-fetch/renderer-content-fetch-service.ts',
  )
  const tabCloseService = source(
    'src/renderer/features/tabs/runtime/renderer-tab-close-service.ts',
  )
  const recentlyClosedService = source(
    'src/renderer/features/tabs/runtime/renderer-recently-closed-service.ts',
  )
  const tabSessionRestoreService = source(
    'src/renderer/features/tabs/runtime/renderer-tab-session-restore-service.ts',
  )
  const tabSessionPersistenceService = source(
    'src/renderer/features/tabs/runtime/renderer-tab-session-persistence-service.ts',
  )
  const tabAutomationService = source(
    'src/renderer/features/tabs/runtime/renderer-tab-automation-service.ts',
  )
  const internalPageCommandSubscriptionService = source(
    'src/renderer/features/tabs/runtime/renderer-internal-page-command-subscription-service.ts',
  )
  const newtabCommandService = source(
    'src/renderer/features/tabs/runtime/renderer-newtab-command-service.ts',
  )
  const newtabFocusService = source(
    'src/renderer/features/tabs/runtime/renderer-newtab-focus-service.ts',
  )
  const nativeTabLayoutReconciliationService = source(
    'src/renderer/features/tabs/runtime/renderer-native-tab-layout-reconciliation-service.ts',
  )
  const nativeTabMutationAckService = source(
    'src/renderer/features/tabs/runtime/renderer-native-tab-mutation-ack-service.ts',
  )
  const terminalShortcutService = source(
    'src/renderer/features/tabs/runtime/renderer-terminal-shortcut-service.ts',
  )
  const savedProjectGroupSyncService = source(
    'src/renderer/features/tabs/runtime/renderer-saved-project-group-sync-service.ts',
  )
  const tabSessionRestoreHelpers = source(
    'src/renderer/features/tabs/runtime/tab-session-restore-helpers.ts',
  )
  const tabSplitService = source(
    'src/renderer/features/tabs/runtime/renderer-tab-split-service.ts',
  )
  const tabTearOutService = source(
    'src/renderer/features/tabs/runtime/renderer-tab-tear-out-service.ts',
  )
  const tabTearOutAdoptionService = source(
    'src/renderer/features/tabs/runtime/renderer-tab-tear-out-adoption-service.ts',
  )
  const sidebarTabDragService = source(
    'src/renderer/features/tabs/runtime/renderer-sidebar-tab-drag-service.ts',
  )
  const tabManager = source('src/renderer/features/tabs/runtime/tab-manager.ts')
  const workspaceModel = source(
    'src/renderer/features/tabs/workspace/tab-workspace-model.ts',
  )
  const addressBar = source('src/renderer/features/navigation/components/address-bar.tsx')
  const permissionPrompts = source(
    'src/renderer/features/permissions/use-permission-prompts.ts',
  )
  const permissionPromptSession = source(
    'src/renderer/features/permissions/renderer-permission-prompt-session.ts',
  )
  const permissionPromptService = source(
    'src/renderer/features/permissions/renderer-permission-prompt-service.ts',
  )
  const nativeChrome = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeNavigationChrome.swift',
  )
  const preload = source('src/preload/lib/browser-shell.ts')

  assert.equal(existsSync(removedReactAdapter), false)
  assert.doesNotMatch(adapter, /selectNativeBrowserShellState/)
  assert.match(applicationController, /selectNativeBrowserShellState/)
  assert.doesNotMatch(adapter, /getWindowNativeBrowserShellApplicationBootstrap/)
  assert.doesNotMatch(adapter, /dispatchNativeBrowserShellIntent/)
  assert.match(applicationController, /dispatchNativeBrowserShellIntent/)
  assert.doesNotMatch(adapter, /rendererNativeBrowserShellTabsBridgeStore/)
  assert.equal((adapter.match(/useSyncExternalStore/g) ?? []).length, 0)
  assert.doesNotMatch(applicationBootstrap, /from 'react'/)
  assert.match(applicationBootstrap, /rendererNativeBrowserShellTabsBridgeStore/)
  assert.match(applicationBootstrap, /rendererNativeBrowserShellModeStore/)
  assert.match(applicationBootstrap, /class NativeBrowserShellApplicationBootstrap/)
  assert.doesNotMatch(rendererBootstrap, /from 'react'/)
  assert.match(rendererBootstrap, /class NativeBrowserShellRendererBootstrap/)
  assert.match(rendererBootstrap, /getWindowContext/)
  assert.match(rendererBootstrap, /rendererNativeBrowserShellModeStore/)
  assert.match(rendererMain, /initializeWindowNativeBrowserShellRenderer/)
  assert.match(rendererMain, /initializeWindowRendererAuthSession\(\)/)
  assert.match(
    rendererMain,
    /allowLegacyReactFallback: window\.browserShell\.isTestBridgeEnabled/,
  )
  assert.match(rendererMain, /@renderer\/app\/renderer-root/)
  assert.doesNotMatch(rendererMain, /@renderer\/app\/App/)
  assert.match(rendererRoot, /import\('\.\/native-browser-host-app'\)/)
  assert.match(rendererRoot, /import\('\.\/App'\)/)
  assert.match(rendererRoot, /nativeShellMode\.mode === 'native'/)
  assert.match(nativeBrowserHostApp, /data-native-browser-content-host=""/)
  assert.match(nativeBrowserHostApp, /data-native-sidebar-mode="native"/)
  assert.match(nativeBrowserHostApp, /<NativeBrowserRuntimeHost>/)
  assert.match(nativeBrowserHostApp, /useBrowserShellBenchmarkBridge\(runtime, \{/)
  assert.match(nativeBrowserHostApp, /enabled: window\.browserShell\.isTestBridgeEnabled/)
  assert.doesNotMatch(nativeBrowserHostApp, /TabsContextProvider/)
  assert.doesNotMatch(nativeBrowserHostApp, /BrowserRendererBaseProviders/)
  assert.doesNotMatch(nativeBrowserHostApp, /BrowserRendererProviders/)
  assert.doesNotMatch(nativeBrowserHostApp, /import \{ AuthGate \}/)
  assert.match(nativeBrowserHostApp, /import\('\.\/AuthGate'\)/)
  assert.match(nativeBrowserHostApp, /rendererAuthSessionStore/)
  assert.match(authSessionStore, /class RendererAuthSessionStore/)
  assert.match(authSessionStore, /initialEventRevision === this\.eventRevision/)
  assert.doesNotMatch(
    nativeBrowserHostApp,
    /ProfilesProvider|AppearanceProvider|BrowserShortcutsProvider|Toaster/,
  )
  assert.doesNotMatch(
    browserRendererBaseProviders,
    /BrowserShellChatHostProvider|ChatConversationsProvider|ChatPanelProvider/,
  )
  assert.match(browserRendererBaseProviders, /ProfilesProvider/)
  assert.match(browserRendererBaseProviders, /AppearanceProvider/)
  assert.match(browserRendererBaseProviders, /BrowserShortcutsProvider/)
  assert.match(browserRendererBaseProviders, /Toaster/)
  assert.match(browserRendererProviders, /BrowserShellChatHostProvider/)
  assert.doesNotMatch(nativeBrowserHostApp, /ChatSidePanel/)
  assert.doesNotMatch(nativeSidechatSurfaceHook, /rendererNativeSidechatSurfaceService\.update/)
  assert.match(nativeSidechatSurfaceHook, /rendererNativeSidechatSurfaceService\.getSnapshot/)
  assert.match(nativeSidechatSurfaceService, /detached: true/)
  assert.match(nativeSidechatSurfaceService, /attachNativeBrowserShellContentSurface/)
  assert.match(nativeSidechatSurfaceService, /surfaceId: `sidechat:/)
  assert.match(nativeSidechatSurfaceService, /render-process-gone/)
  assert.match(nativeSidechatSurfaceService, /rendererChatShellService/)
  assert.match(nativeSidechatSurfaceService, /rendererNativeBrowserShellModeStore/)
  assert.doesNotMatch(nativeBrowserHostApp, /BrowserFrame|TwoPaneLayout|TabsSidebar|TabsBar/)
  assert.doesNotMatch(app, /native-browser-content-host|nativeChrome|useNativeBrowserShell/)
  assert.match(app, /<TwoPaneLayout/)
  assert.doesNotMatch(twoPaneLayout, /useNativeBrowserShell|nativeViewportHosting/)
  assert.match(nativeChatPanel, /radius\.native-chat-panel\.width/)
  assert.match(nativeChatPanel, /final class RadiusNativeChatPanelResizeHandle/)
  assert.match(nativeChatPanel, /setAccessibilityRole\(\.splitter\)/)
  assert.match(nativeChatPanel, /setAccessibilityIdentifier\("radius\.chat-panel\.resize"\)/)
  assert.match(nativeChatPanel, /radius\.chat-panel\.new-chat/)
  assert.match(nativeChatPanel, /radius\.chat-panel\.expand/)
  assert.match(nativeChatPanel, /radius\.chat-panel\.close/)
  assert.match(nativeChatPanel, /accessibilityPerformIncrement/)
  assert.match(nativeChatPanel, /accessibilityPerformDecrement/)
  assert.match(viewportGeometryController, /geometry\.mainRendererFrame/)
  assert.doesNotMatch(modeStore, /from 'react'/)
  assert.match(modeStore, /class RendererNativeBrowserShellModeStore/)
  assert.doesNotMatch(adapter, /useTabs\(/)
  assert.doesNotMatch(adapter, /useTabFinderTargetStateGetter|chatPanelMode/)
  assert.doesNotMatch(adapter, /useTabHoverCard/)
  assert.doesNotMatch(adapter, /sidebarCollapsed|onToggleSidebar/)
  assert.doesNotMatch(adapter, /useCurrentProfile|useProfiles\(|useAppearance\(/)
  assert.doesNotMatch(adapter, /rendererProfilesStore/)
  assert.doesNotMatch(adapter, /rendererAppearanceStore/)
  assert.match(applicationController, /rendererProfilesStore/)
  assert.match(applicationController, /rendererAppearanceStore/)
  assert.doesNotMatch(profilesStore, /from 'react'/)
  assert.doesNotMatch(appearanceStore, /from 'react'/)
  assert.doesNotMatch(projectService, /NativeBrowserShellTabsAdapterSnapshot/)
  assert.match(projectService, /runExclusive/)
  assert.match(projectService, /ProjectWorkspaceCommandResult/)
  assert.match(worktreeDialogs, /useSyncExternalStore/)
  assert.doesNotMatch(worktreeDialogs, /rendererProjectCommandService\.bind/)
  assert.doesNotMatch(worktreeDialogs, /worktrees\.create/)
  assert.doesNotMatch(projectWorkspaceService, /from 'react'/)
  assert.match(projectWorkspaceService, /Promise<ProjectWorkspaceCommandResult/)
  assert.match(projectWorkspaceService, /await this\.getContext\(\)\.onWorktreeDeleted/)
  assert.match(projectWorkspaceService, /await this\.host\.rename/)
  assert.match(projectWorkspaceService, /await currentContext\.commitNativeWorktreeRename/)
  assert.doesNotMatch(projectCommandService, /from 'react'/)
  assert.match(projectCommandService, /class RendererProjectCommandService/)
  assert.match(projectCommandService, /RendererProjectTabAttachmentService/)
  assert.match(projectCommandService, /RendererProjectWorkspaceService/)
  assert.match(projectCommandService, /resolveProjectGroupPlacement/)
  assert.match(projectCommandService, /preserveActiveStreamingChat/)
  assert.match(applicationController, /rendererProjectCommandService/)
  assert.doesNotMatch(tabProductService, /from 'react'/)
  assert.match(tabProductService, /prepareProjectTab/)
  assert.match(tabProductService, /renameChatTab/)
  assert.doesNotMatch(contentViewRuntime, /rendererTabProductService\.bindRuntime/)
  assert.match(chatHost, /rendererTabProductService\.bindChat/)
  assert.match(tabsContext, /rendererTabProductService\.setTabTitleOverride/)
  assert.doesNotMatch(contentViewRuntime, /rendererProjectCommandService\.bind/)
  assert.doesNotMatch(tabsContext, /commitNativeAttachment:/)
  assert.doesNotMatch(tabsContext, /browserShell\.worktrees\.rename/)
  assert.doesNotMatch(tabsContext, /resolveProjectGroupPlacement/)
  assert.doesNotMatch(tabsContext, /buildAttachedWorkspaceNewtabUrl/)
  assert.match(tabsSource, /class NativeBrowserShellTabsSource/)
  assert.match(tabsSource, /does not own or mutate tab state/)
  assert.doesNotMatch(tabsSource, /from 'react'/)
  assert.doesNotMatch(tabsSource, /tabs-context/)
  assert.doesNotMatch(tabsBridge, /from 'react'/)
  assert.match(tabsBridge, /class NativeBrowserShellTabsBridgeStore/)
  assert.doesNotMatch(contentViewRuntime, /rendererNativeBrowserShellTabsBridgeStore\.(?:publish|clear)/)
  assert.match(contentViewRuntime, /rendererTabContentRuntimeService\.update/)
  assert.match(contentViewRuntime, /rendererTabContentRuntimeService\.release/)
  assert.doesNotMatch(contentViewRuntime, /onCurrentWindowTabMutationAck\(/)
  assert.match(contentViewRuntime, /nativeTabMutationAck: \{[\s\S]*?onAck: adoptNativeTabMutationAck/)
  assert.doesNotMatch(nativeTabMutationAckService, /from 'react'/)
  assert.match(nativeTabMutationAckService, /class RendererNativeTabMutationAckService/)
  assert.match(nativeTabMutationAckService, /onCurrentWindowTabMutationAck\(listener\)/)
  assert.match(tabContentRuntimeService, /this\.nativeTabMutationAck\.bind\(owner/)
  assert.doesNotMatch(contentViewRuntime, /projectCommandBinding|tabProductRuntimeBinding/)
  assert.doesNotMatch(contentViewRuntime, /createProjectTab:/)
  assert.match(tabContentRuntimeService, /binding\.source\.getSnapshot\(\)/)
  assert.match(tabContentRuntimeService, /binding\.tabManager\.open\(rawValue/)
  assert.match(tabContentRuntimeService, /setNativeTabTitleOverride/)
  assert.match(tabContentRuntimeService, /goBack: \(options\) => this\.goBack/)
  assert.match(tabContentRuntimeService, /goForward: \(options\) => this\.goForward/)
  assert.match(tabContentRuntimeService, /reload: \(options\) => this\.reload/)
  assert.match(tabContentRuntimeService, /setTabMuted: \(tabId, muted\) => this\.setTabMuted/)
  assert.match(tabContentRuntimeService, /stopTabMediaCapture: \(options\) => this\.stopTabMediaCapture/)
  assert.match(tabContentRuntimeService, /workspaceModel\.addTabToGroup/)
  assert.match(tabContentRuntimeService, /workspaceModel\.reorderGroup/)
  assert.match(tabContentRuntimeService, /workspaceModel\.setGroupPinned/)
  assert.match(tabContentRuntimeService, /workspaceModel\.setTabPinned/)
  assert.match(tabContentRuntimeService, /this\.tabClose\.closeTabs\(tabIds/)
  assert.match(tabContentRuntimeService, /this\.tabClose\.closeOtherTabs\(tabId\)/)
  assert.match(tabContentRuntimeService, /this\.tabClose\.deleteTabGroup\(groupId\)/)
  assert.match(tabContentRuntimeService, /this\.recentlyClosed\.bind\(owner/)
  assert.match(tabContentRuntimeService, /this\.recentlyClosed\.restoreEntry\(target\)/)
  assert.match(tabContentRuntimeService, /this\.recentlyClosed\.restoreLatestEntry\(\)/)
  assert.doesNotMatch(tabCloseService, /from 'react'/)
  assert.match(tabCloseService, /class RendererTabCloseService/)
  assert.match(tabCloseService, /binding\.workspaceModel\.closeActiveTab/)
  assert.match(tabCloseService, /binding\.workspaceModel\.closeTabs\(liveClosingTabIds/)
  assert.match(tabCloseService, /binding\.workspaceModel\.adoptCommittedClose/)
  assert.match(tabCloseService, /binding\.workspaceModel\.publishCoherent\(\)/)
  assert.match(tabCloseService, /binding\.subscribeNativeActiveClose/)
  assert.match(tabCloseService, /readonly deleteTabGroup = async/)
  assert.match(tabCloseService, /expectedLayoutRevision: options\.expectedLayoutRevision/)
  assert.match(tabCloseService, /options\.expectedLayoutRevision === undefined/)
  assert.match(tabCloseService, /expectedRevision: binding\.getNativeRevision\(\)/)
  assert.match(tabCloseService, /binding\.recordRecentlyClosed/)
  assert.doesNotMatch(recentlyClosedService, /from 'react'/)
  assert.match(recentlyClosedService, /class RendererRecentlyClosedService/)
  assert.match(recentlyClosedService, /readonly prepareTab =/)
  assert.match(recentlyClosedService, /readonly prepareGroup =/)
  assert.match(recentlyClosedService, /readonly restoreEntry = async/)
  assert.match(recentlyClosedService, /current\.restoreTabSessionSnapshot/)
  assert.match(recentlyClosedService, /binding\.subscribeRestoreRequested/)
  assert.doesNotMatch(tabSessionRestoreService, /from 'react'/)
  assert.doesNotMatch(tabSessionRestoreHelpers, /from 'react'/)
  assert.match(tabSessionRestoreService, /class RendererTabSessionRestoreService/)
  assert.match(tabSessionRestoreService, /readonly adoptPrecreated =/)
  assert.match(tabSessionRestoreService, /readonly bootstrapEmptyWindow =/)
  assert.match(tabSessionRestoreService, /label: 'renderer\.startup\.restore-reconcile'/)
  assert.match(tabSessionRestoreService, /expectedRevision: nativeSnapshot\.revision/)
  assert.match(tabSessionRestoreService, /binding\.restoreNativeSession\(snapshot/)
  assert.match(tabSessionRestoreService, /workspaceModel\.restoreCommittedSnapshot/)
  assert.match(tabSessionRestoreService, /workspaceModel\.publishCoherent\(\)/)
  assert.match(tabContentRuntimeService, /this\.tabSessionRestore\.bind\(owner/)
  assert.match(tabContentRuntimeService, /this\.tabSessionRestore\.adoptPrecreated\(\.\.\.args\)/)
  assert.match(tabContentRuntimeService, /this\.tabSessionRestore\.bootstrapEmptyWindow\(\.\.\.args\)/)
  assert.match(tabContentRuntimeService, /this\.tabSessionRestore\.restore\(snapshot\)/)
  assert.doesNotMatch(tabSplitService, /from 'react'/)
  assert.match(tabSplitService, /class RendererTabSplitService/)
  assert.match(tabSplitService, /binding\.workspaceModel\.splitTabs\(anchorTabId, \[tabId\]/)
  assert.match(tabSplitService, /binding\.workspaceModel\.splitWithNewTab\(/)
  assert.match(tabSplitService, /binding\.workspaceModel\.unsplitTab\(tabId/)
  assert.match(tabSplitService, /binding\.workspaceModel\.moveSplitTab\(tabId, direction/)
  assert.match(tabSplitService, /readonly splitTabWithUrl = async/)
  assert.match(tabSplitService, /readonly focusSplitCell = async/)
  assert.match(tabSplitService, /readonly closeSplitCell = async/)
  assert.match(tabSplitService, /readonly setSplitSizes =/)
  assert.match(tabSplitService, /expectedRevision: before\.nativeRevision/)
  assert.match(tabContentRuntimeService, /this\.tabSplit\.bind\(owner/)
  assert.match(tabContentRuntimeService, /this\.tabSplit\.splitTabWithTab\(\.\.\.args\)/)
  assert.match(tabContentRuntimeService, /this\.tabSplit\.splitTabWithNewTab\(\.\.\.args\)/)
  assert.doesNotMatch(tabTearOutService, /from 'react'/)
  assert.match(tabTearOutService, /class RendererTabTearOutService/)
  assert.match(tabTearOutService, /binding\.browserShell\.commitTabTearOut\(\{/)
  assert.match(tabTearOutService, /binding\.tabManager\.removeWithoutDestroy\(handle\)/)
  assert.match(tabTearOutService, /binding\.workspaceModel\.foldWorkspaceChange\(\{/)
  assert.match(tabContentRuntimeService, /this\.tabTearOut\.bind\(owner/)
  assert.match(tabContentRuntimeService, /this\.tabTearOut\.commitTabTearOut\(\.\.\.args\)/)
  assert.doesNotMatch(tabTearOutAdoptionService, /from 'react'/)
  assert.match(tabTearOutAdoptionService, /class RendererTabTearOutAdoptionService/)
  assert.match(tabTearOutAdoptionService, /binding\.nativeWindow\.transferTabsIntoCurrentWindow\(/)
  assert.doesNotMatch(tabTearOutAdoptionService, /binding\.nativeWindow\.applyTabTransaction\(/)
  assert.doesNotMatch(tabTearOutAdoptionService, /binding\.nativeWindow\.moveTabGroupToCurrentWindow\(/)
  assert.match(tabTearOutAdoptionService, /binding\.workspaceModel\.foldNativeCommit\(/)
  assert.match(tabTearOutAdoptionService, /binding\.browserShell\.markTabTearOutTargetAdopted\(/)
  assert.match(tabContentRuntimeService, /this\.tabTearOutAdoption\.bind\(owner/)
  assert.doesNotMatch(tabContentRuntimeService, /consumePendingTearOutAdoption/)
  assert.doesNotMatch(tabTearOutAdoptionService, /presentTargetProjection/)
  assert.match(
    contentViewRuntime,
    /const commitTabTearOut = rendererTabContentRuntimeService\.commitTabTearOut/,
  )
  assert.doesNotMatch(sidebarTabDragService, /from 'react'/)
  assert.match(sidebarTabDragService, /class RendererSidebarTabDragService/)
  assert.match(sidebarTabDragService, /binding\.workspaceModel\.moveTabsToSlot\(/)
  assert.match(sidebarTabDragService, /transactionSnapshotGate\.complete\(/)
  assert.match(tabContentRuntimeService, /this\.sidebarDrag\.bind\(owner/)
  assert.match(tabContentRuntimeService, /this\.sidebarDrag\.moveTabToSidebarSlot\(\.\.\.args\)/)
  assert.match(
    contentViewRuntime,
    /const moveTabToSidebarSlot = rendererTabContentRuntimeService\.moveTabToSidebarSlot/,
  )
  assert.match(
    contentViewRuntime,
    /rendererTabContentRuntimeService\.quarantineSidebarDragSnapshot\(snapshot\)/,
  )
  assert.doesNotMatch(contentViewRuntime, /SidebarNativeTransactionSnapshotGate/)
  assert.doesNotMatch(contentViewRuntime, /nextSidebarTabTransactionOperationId/)
  assert.match(
    contentViewRuntime,
    /const splitTabWithTab = rendererTabContentRuntimeService\.splitTabWithTab/,
  )
  assert.match(
    contentViewRuntime,
    /const splitTabWithNewTab = rendererTabContentRuntimeService\.splitTabWithNewTab/,
  )
  assert.match(
    contentViewRuntime,
    /const separateTabFromSplit = rendererTabContentRuntimeService\.separateTabFromSplit/,
  )
  assert.match(
    contentViewRuntime,
    /const moveSplitTab = rendererTabContentRuntimeService\.moveSplitTab/,
  )
  assert.match(
    contentViewRuntime,
    /const splitTabWithUrl = rendererTabContentRuntimeService\.splitTabWithUrl/,
  )
  assert.match(
    contentViewRuntime,
    /const focusSplitCell = rendererTabContentRuntimeService\.focusSplitCell/,
  )
  assert.match(
    contentViewRuntime,
    /const closeSplitCell = rendererTabContentRuntimeService\.closeSplitCell/,
  )
  assert.match(
    contentViewRuntime,
    /nativeBrowserShellTabsSourceValue:[\s\S]*?focusSplitCell,\s+closeSplitCell,\s+splitTabWithTab,\s+splitTabWithNewTab,\s+splitTabWithUrl,/,
  )
  assert.match(
    tabContentRuntimeService,
    /splitTabWithUrl: \(\.\.\.args\) => this\.currentBinding\(owner\)[\s\S]*?this\.tabSplit\.splitTabWithUrl\(\.\.\.args\)/,
  )
  assert.match(
    contentViewRuntime,
    /const setSplitSizes = rendererTabContentRuntimeService\.setSplitSizes/,
  )
  assert.doesNotMatch(contentViewRuntime, /const splitTabWithUrl = React\.useCallback/)
  assert.doesNotMatch(contentViewRuntime, /const focusSplitCell = React\.useCallback/)
  assert.doesNotMatch(contentViewRuntime, /const closeSplitCell = React\.useCallback/)
  assert.doesNotMatch(contentViewRuntime, /const setSplitSizes = React\.useCallback/)
  assert.doesNotMatch(contentViewRuntime, /const restoreTabSessionSnapshot = React\.useCallback/)
  assert.match(contentViewRuntime, /rendererTabContentRuntimeService\.adoptStartupTabSession\(/)
  assert.match(contentViewRuntime, /rendererTabContentRuntimeService\.bootstrapEmptyTabSession\(\{/)
  assert.match(contentViewRuntime, /rendererTabCloseService\.closeTabs\(tabIds/)
  assert.match(contentViewRuntime, /rendererTabCloseService\.closeActiveTab/)
  assert.match(contentViewRuntime, /rendererTabCloseService\.deleteTabGroup/)
  assert.doesNotMatch(contentViewRuntime, /const closingTabIdsRef = React\.useRef/)
  assert.doesNotMatch(contentViewRuntime, /const adoptMainNativeCloseCommit/)
  assert.doesNotMatch(contentViewRuntime, /const recentlyClosedTabRequestForHandle = React\.useCallback/)
  assert.doesNotMatch(contentViewRuntime, /findBrowserShellRecentlyClosedEntry/)
  assert.doesNotMatch(contentViewRuntime, /newestBrowserShellRecentlyClosedEntry/)
  assert.match(tabContentRuntimeService, /binding\.workspaceModel\.commitProjectAttachment/)
  assert.match(tabContentRuntimeService, /binding\.workspaceModel\.commitGroupRename/)
  assert.match(workspaceModel, /splits: orderTabSlotsByTabIds\(this\.pending\.splits, committedOrderedTabIds\)/)
  assert.doesNotMatch(contentViewRuntime, /committed\.committedOrderedTabIds/)
  assert.doesNotMatch(tabsContext, /rendererNativeBrowserShellTabsBridgeStore/)
  assert.doesNotMatch(tabsContext, /NativeBrowserShellTabsSourceProvider/)
  assert.doesNotMatch(singlePaneLayoutStore, /from 'react'/)
  assert.doesNotMatch(singlePaneLayoutStore, /querySelector|MutationObserver|ResizeObserver/)
  assert.doesNotMatch(nativePaneSurfaceService, /from 'react'/)
  assert.doesNotMatch(nativeWebContentsKeybindingService, /from 'react'/)
  assert.match(nativeWebContentsKeybindingService, /updateTargets/)
  assert.match(nativeWebContentsKeybindingService, /browser-shell:keybinding-event/)
  assert.doesNotMatch(pageZoomIndicatorService, /from 'react'/)
  assert.doesNotMatch(pageZoomCommandService, /from 'react'/)
  assert.doesNotMatch(nativePageZoomShortcutService, /from 'react'/)
  assert.doesNotMatch(browserShortcutTransport, /from 'react'/)
  assert.doesNotMatch(applicationShortcutService, /from 'react'/)
  assert.doesNotMatch(nativeBrowserShortcutService, /from 'react'/)
  assert.doesNotMatch(keybindingsState, /from 'react'/)
  assert.match(rendererBootstrap, /ensureWindowRendererBrowserShortcutTransport/)
  assert.match(rendererBootstrap, /ensureWindowRendererApplicationShortcutService/)
  assert.match(applicationBootstrap, /rendererNativeBrowserShortcutService/)
  assert.doesNotMatch(browserShortcutProvider, /onBrowserShortcut/)
  assert.doesNotMatch(browserShortcutProvider, /WEBSITE_KEYBINDING_EVENT/)
  assert.match(browserShortcutProvider, /Temporary React registration adapter/)
  assert.doesNotMatch(app, /theme\.toggle|profiles\.switch-/)
  assert.match(tabsContext, /rendererPageZoomCommandService\.execute\(runtime\.activeWebContents, command\)/)
  assert.doesNotMatch(tabsContext, /applyPageZoom\(|pageZoomIndicatorSequenceRef/)
  assert.doesNotMatch(projectGitDiffDockStore, /from 'react'/)
  assert.doesNotMatch(settingsPreferencesStore, /from 'react'/)
  assert.match(applicationController, /rendererNativePaneSurfaceService/)
  assert.match(applicationController, /rendererNativeWebContentsKeybindingService/)
  assert.match(applicationController, /nativeWebContentsKeybindings\?\.updateTargets/)
  assert.match(applicationController, /nativeWebContentsKeybindings\?\.release/)
  assert.match(applicationController, /this\.environment\.paneSurfaces\.getPresentation/)
  assert.match(nativePaneSurfaceService, /derivePageAddressBarDisplayMetadata/)
  assert.match(nativePaneSurfaceService, /deriveChatAddressBarDisplayMetadata/)
  assert.match(nativePaneSurfaceService, /rendererPageZoomIndicatorService/)
  assert.doesNotMatch(sidebarPresentationStore, /from 'react'/)
  assert.doesNotMatch(chatShellService, /from 'react'/)
  assert.doesNotMatch(chatConversationService, /from 'react'/)
  assert.doesNotMatch(chatHostStore, /from 'react'/)
  assert.match(chatHostStore, /rendererProjectTabBindingService/)
  assert.match(chatHostStore, /persistChatConversationsState/)
  assert.match(chatHostStore, /buildChatConversationIndexEntries/)
  assert.doesNotMatch(chatHost, /rendererProjectTabBindingService\.subscribe/)
  assert.doesNotMatch(chatHost, /persistChatConversationsState/)
  assert.doesNotMatch(chatHost, /buildChatConversationIndexEntries/)
  assert.match(chatHost, /rendererChatHostStore\.setState/)
  assert.match(chatHost, /rendererChatConversationService\.openDocked/)
  assert.match(chatHost, /rendererChatConversationService\.openFullscreen/)
  assert.doesNotMatch(chatHost, /rendererChatShellService\.(?:bindCommands|releaseCommands|update)/)
  assert.match(chatShellService, /rendererChatHostStore/)
  assert.match(chatShellService, /rendererChatConversationService/)
  assert.match(chatConversationService, /class RendererChatConversationService/)
  assert.match(chatConversationService, /readonly openDocked/)
  assert.match(chatConversationService, /readonly openFullscreen/)
  assert.match(chatConversationService, /readonly close/)
  assert.match(rendererMain, /initializeWindowRendererChatHost/)
  assert.match(applicationController, /nativeSinglePaneLayoutStore/)
  assert.match(applicationController, /rendererNativePaneSurfaceService/)
  assert.match(applicationController, /rendererSidebarPresentationStore/)
  assert.match(applicationController, /rendererChatShellService/)
  assert.match(applicationController, /TabHoverCardPresenter/)
  assert.match(app, /rendererSidebarPresentationStore\.subscribe/)
  assert.match(contentViewRuntime, /getOrCreateNativeBrowserShellTabsSource/)
  assert.match(contentViewRuntime, /getRendererTabWorkspaceModel\(\)/)
  assert.match(contentViewRuntime, /getRendererTabManager\(\{/)
  assert.doesNotMatch(contentViewRuntime, /nativeBrowserShellTabsSource\.publish/)
  assert.match(tabsSource, /private readonly commandPort/)
  assert.match(tabsSource, /release\(owner: object\)/)
  assert.match(tabManager, /export function getRendererTabManager/)
  assert.match(tabManager, /setNativeTransactionAcceptedHandler/)
  assert.match(workspaceModel, /export function getRendererTabWorkspaceModel/)
  assert.match(workspaceModel, /label: 'workspace\.commit-group-rename'/)
  assert.match(workspaceModel, /await this\.native\.applyTransactionAsync/)
  assert.doesNotMatch(tabsContext, /new NativeBrowserShellTabsSource/)
  assert.doesNotMatch(tabsContext, /publish\(tabsContextValue\)/)
  assert.match(contentViewRuntime, /source: nativeBrowserShellTabsSource/)
  assert.match(contentViewRuntime, /contentFetch: true/)
  assert.match(contentViewRuntime, /tabSessionPersistence:/)
  assert.match(contentViewRuntime, /compatibilityTabPresentation/)
  assert.doesNotMatch(tabsContext, /useContentFetchWiring/)
  assert.doesNotMatch(contentFetchService, /from 'react'/)
  assert.match(tabContentRuntimeService, /rendererContentFetchService/)
  assert.doesNotMatch(contentViewRuntime, /agentTabOwnershipVersion/)
  assert.doesNotMatch(contentViewRuntime, /saveCurrentTabSessionSnapshot/)
  assert.doesNotMatch(contentViewRuntime, /onFlushTabSession/)
  assert.doesNotMatch(tabSessionPersistenceService, /from 'react'/)
  assert.match(tabContentRuntimeService, /rendererTabSessionPersistenceService/)
  assert.match(contentViewRuntime, /automation:/)
  assert.doesNotMatch(contentViewRuntime, /automation\.onRequest/)
  assert.doesNotMatch(contentViewRuntime, /new TabAutomationAdapter/)
  assert.doesNotMatch(tabAutomationService, /from 'react'/)
  assert.match(tabContentRuntimeService, /rendererTabAutomationService/)
  assert.doesNotMatch(contentViewRuntime, /ensureNewtabCommandSubscriptionsRef/)
  assert.doesNotMatch(contentViewRuntime, /newtabCommands\.subscribe/)
  assert.doesNotMatch(internalPageCommandSubscriptionService, /from 'react'/)
  assert.match(
    tabContentRuntimeService,
    /rendererInternalPageCommandSubscriptionService/,
  )
  assert.match(contentViewRuntime, /newtabCommands:/)
  assert.doesNotMatch(
    contentViewRuntime,
    /newtabCommandStateRef|defaultBrowserStatusCacheRef|readyNewtabIdsRef|consumePendingAuthCompletedForNux/,
  )
  assert.doesNotMatch(newtabCommandService, /from 'react'/)
  assert.match(tabContentRuntimeService, /rendererNewtabCommandService/)
  assert.doesNotMatch(
    contentViewRuntime,
    /handledNewTabFocusOperationIdsRef|blankTabAddressBarFocusRequestIdRef|blankTabOmniboxActivationRequestIdRef|onNewTabAddressBarFocusRequested/,
  )
  assert.doesNotMatch(newtabFocusService, /from 'react'/)
  assert.match(newtabFocusService, /acceptNewTabFocusOperation/)
  assert.match(tabContentRuntimeService, /rendererNewtabFocusService/)
  assert.doesNotMatch(contentViewRuntime, /onCurrentWindowLayoutChanged\(/)
  assert.doesNotMatch(contentViewRuntime, /acceptedNativeLayoutRevisionRef/)
  assert.doesNotMatch(nativeTabLayoutReconciliationService, /from 'react'/)
  assert.match(nativeTabLayoutReconciliationService, /evaluateNativeTabLayoutEvent/)
  assert.match(tabContentRuntimeService, /rendererNativeTabLayoutReconciliationService/)
  assert.doesNotMatch(contentViewRuntime, /terminalShortcutFocusTabId/)
  assert.doesNotMatch(contentViewRuntime, /TERMINAL_INTERRUPT_COMMAND_EVENT/)
  assert.doesNotMatch(terminalShortcutService, /from 'react'/)
  assert.match(tabContentRuntimeService, /rendererTerminalShortcutService/)
  assert.doesNotMatch(contentViewRuntime, /savedProjectGroupSyncSignaturesRef/)
  assert.doesNotMatch(contentViewRuntime, /ensureSavedTabGroup\(request\)\.then/)
  assert.doesNotMatch(savedProjectGroupSyncService, /from 'react'/)
  assert.match(tabContentRuntimeService, /rendererSavedProjectGroupSyncService/)
  assert.doesNotMatch(tabsContext, /nativeBrowserShellTabsProductPort/)
  assert.doesNotMatch(tabsBridge, /product:/)
  assert.doesNotMatch(adapter, /NativeBrowserShellViewportGeometryController/)
  assert.doesNotMatch(adapter, /querySelectorAll<ContentViewElement>/)
  assert.match(mainHost, /NativeBrowserShellViewportGeometryController/)
  assert.match(mainHost, /NativeBrowserShellMainRendererGeometryController/)
  assert.match(mainHost, /setBrowserTabViewports/)
  assert.match(mainHost, /focusBrowserTabViewport/)
  assert.doesNotMatch(mainHost, /fromContentViewHandleId/)
  assert.doesNotMatch(mainHost, /setContentViewViewportRectOverride/)
  assert.match(mainHost, /setMainWebContentsViewBoundsOverride/)
  assert.match(mainHost, /getNativeBrowserShellViewportRect/)
  assert.match(findInPageMain, /getNativeBrowserShellViewportRect/)
  assert.match(findInPageMain, /if \(viewportRect === null\) return false/)
  assert.match(findInPageMain, /RADIUS_SWIFT_FIND_IN_PAGE !== '0'/)
  assert.match(findInPageMain, /RADIUS_NATIVE_FIND_IN_PAGE_FALLBACK !== '0'/)
  assert.match(findInPageMain, /nativeShellBridge\.showFindInPage/)
  assert.match(findInPageMain, /activePresenters/)
  assert.match(nativeBridge, /showNativeBrowserShellFindInPage/)
  assert.match(nativeBridge, /updateNativeBrowserShellFindInPage/)
  assert.match(nativeBridge, /hideNativeBrowserShellFindInPage/)
  assert.match(nativeController, /RadiusNativeFindInPageSession/)
  assert.match(nativeFindInPage, /final class RadiusNativeFindInPageSession/)
  assert.match(nativeFindInPage, /radius\.find-in-page\.swift/)
  assert.match(nativeAddonBridge, /ShowNativeBrowserShellFindInPage/)
  assert.match(nativeAddonBridge, /UpdateNativeBrowserShellFindInPage/)
  assert.match(nativeAddonBridge, /HideNativeBrowserShellFindInPage/)
  assert.doesNotMatch(findInPageService, /from 'react'/)
  assert.match(findInPageService, /class RendererFindInPageService/)
  assert.match(findInPageService, /targetWebContentsId:/)
  assert.match(applicationController, /rendererFindInPageService/)
  assert.match(applicationController, /this\.environment\.findInPage\.updateTarget/)
  assert.doesNotMatch(downloadsPresentationService, /from 'react'/)
  assert.match(downloadsPresentationService, /class RendererDownloadsPresentationService/)
  assert.match(downloadsHook, /useSyncExternalStore/)
  assert.doesNotMatch(downloadsHook, /useState/)
  assert.match(applicationController, /rendererDownloadsPresentationService/)
  assert.match(applicationController, /downloadsPresentation:/)
  assert.match(applicationController, /onNativeViewAll/)
  assert.match(applicationController, /CHROME_DOWNLOADS_URL/)
  assert.match(nativeController, /RadiusNativeDownloadsControlView/)
  assert.match(nativeController, /openDownloads\(\)/)
  assert.match(nativeDownloadsControl, /radius\.native-shell\.downloads/)
  assert.match(nativeController, /RadiusNativeDownloadsPopoverSession/)
  assert.match(nativeDownloadsPopover, /final class RadiusNativeDownloadsPopoverSession/)
  assert.match(nativeDownloadsPopover, /radius\.downloads\.swift/)
  assert.match(nativeBridge, /showNativeBrowserShellDownloadsPopover/)
  assert.match(nativeAddonBridge, /ShowNativeBrowserShellDownloadsPopover/)
  assert.match(mainDownloadsPopoverRouter, /kind: 'swift'/)
  assert.match(mainDownloadsPopoverRouter, /RADIUS_NATIVE_DOWNLOADS_FALLBACK/)
  assert.doesNotMatch(passwordSavePromptService, /from 'react'/)
  assert.match(passwordSavePromptService, /class RendererPasswordSavePromptService/)
  assert.match(applicationController, /rendererPasswordSavePromptService/)
  assert.match(mainPasswordSavePrompt, /RADIUS_SWIFT_PASSWORD_SAVE_PROMPT/)
  assert.match(mainPasswordSavePrompt, /getNativeBrowserShellIdForWebContents/)
  assert.match(nativeBridge, /showNativeBrowserShellPasswordSavePrompt/)
  assert.match(nativeAddonBridge, /ShowNativeBrowserShellPasswordSavePrompt/)
  assert.match(nativeController, /RadiusNativePasswordSavePromptSession/)
  assert.match(nativePasswordSavePrompt, /radius\.password-save-prompt\.swift/)
  assert.match(browserFrameShell, /<PasswordSavePromptOverlay \/>/)
  assert.doesNotMatch(chooserDialogService, /from 'react'/)
  assert.match(chooserDialogService, /class RendererChooserDialogService/)
  assert.match(applicationController, /rendererChooserDialogService/)
  assert.match(applicationController, /this\.environment\.chooserDialogs\.updateTargets/)
  assert.match(chooserDialogHook, /Compatibility adapter for explicit DOM-hosted\/page-popup layouts/)
  assert.match(browserSplitCell, /<LegacyChooserDialogHost/)
  assert.match(mainChoosers, /RADIUS_SWIFT_CHOOSER_DIALOG/)
  assert.match(mainChoosers, /RADIUS_NATIVE_CHOOSER_FALLBACK/)
  assert.match(mainChoosers, /getNativeBrowserShellIdForWebContents/)
  assert.match(mainChoosers, /nativeShellBridge\.showChooserDialog/)
  assert.match(nativeBridge, /showNativeBrowserShellChooserDialog/)
  assert.match(nativeBridge, /updateNativeBrowserShellChooserDialog/)
  assert.match(nativeBridge, /hideNativeBrowserShellChooserDialog/)
  assert.match(nativeAddonBridge, /ShowNativeBrowserShellChooserDialog/)
  assert.match(nativeAddonBridge, /UpdateNativeBrowserShellChooserDialog/)
  assert.match(nativeAddonBridge, /HideNativeBrowserShellChooserDialog/)
  assert.match(nativeController, /RadiusNativeChooserDialogSession/)
  assert.match(nativeChooserDialog, /final class RadiusNativeChooserDialogSession/)
  assert.match(nativeChooserDialog, /radius\.chooser-dialog\.swift/)
  assert.doesNotMatch(browserFrameShell, /nativeViewportHosting/)
  assert.match(browserFrame, /function BrowserFrameCompatibilityHost/)
  assert.match(browserFrame, /return <BrowserFrameCompatibilityHost \{\.\.\.props\} \/>/)
  assert.doesNotMatch(browserFrame, /NativeBrowserFrameHost|nativeViewportHosting/)
  assert.match(
    browserFrameShell,
    /<BrowserSplitLayout node=\{splitTree\.activeSlot\.root\} \/>/,
    'the split tree belongs only to the compatibility frame shell',
  )
  assert.doesNotMatch(browserSplitCell, /nativeViewportHosting/)
  assert.doesNotMatch(browserSplitCell, /NativeBrowserSplitCellHost/)
  assert.doesNotMatch(browserSplitCell, /NativeBrowserSplitCellGate/)
  assert.doesNotMatch(browserSplitCell, /NativeHostedWebContentsBridge/)
  assert.doesNotMatch(browserSplitCell, /rendererNativePaneSurfaceService/)
  assert.doesNotMatch(browserSplitCell, /CellTopBarServices/)
  assert.doesNotMatch(browserSplitCell, /data-native-renderer-surface=/)
  assert.doesNotMatch(browserSplitCell, /data-native-viewport-host=/)
  assert.doesNotMatch(browserCellContent, /nativeViewportHosting/)
  assert.doesNotMatch(browserFrame, /nativeLeadingNavigationControls|nativeSplitControlEnabled/)
  assert.doesNotMatch(
    browserTopBar,
    /nativeSinglePaneLayoutStore|nativeSplitPaneToolbarStore|nativeTopBarPresentationOwned/,
  )
  assert.doesNotMatch(adapter, /legacySidebarWidth/)
  assert.match(applicationController, /legacySidebarWidth/)
  assert.doesNotMatch(applicationController, /subscribeSidebarLayoutReservation/)
  assert.doesNotMatch(applicationController, /sidebarLayoutReservationListeners/)
  assert.doesNotMatch(app, /<NativeBrowserShellControllerHost/)
  assert.doesNotMatch(app, /NativeBrowserShellLayoutSpacer/)
  assert.match(applicationController, /setSidebarWidth/)
  assert.match(applicationController, /closeTabs\(clearableTabIds,/)
  assert.match(applicationController, /expectedRevision: sourceNativeRevision/)
  assert.doesNotMatch(adapter, /for \(const tabId of clearableTabIds\)/)
  assert.doesNotMatch(selector, /addingProject|canClearTabs/)
  assert.doesNotMatch(adapter, /prefers-reduced-motion|matchMedia/)
  assert.match(applicationController, /NativeBrowserShellSplitMenuService/)
  assert.doesNotMatch(adapter, /showSplitWithTabMenu/)
  assert.match(applicationController, /NativeBrowserShellTabSearchService/)
  assert.doesNotMatch(adapter, /showTabSearchPopover/)
  assert.match(splitMenuService, /showSplitWithTabMenu/)
  assert.match(splitMenuService, /coordinateSpace: 'view'/)
  assert.doesNotMatch(splitMenuService, /presentationTarget/)
  assert.match(tabSearchService, /showTabSearchPopover/)
  assert.match(tabSearchService, /applyTabSearchPopoverResponse/)
  assert.match(tabSearchService, /presentationTarget: 'native-shell-tab-search-control'/)
  assert.match(mainTabSearch, /getNativeBrowserShellIdForWebContents/)
  assert.match(mainTabSearch, /nativeShellBridge\.showTabSearch/)
  assert.match(mainTabSearch, /nativeShellBridge\.hideTabSearch/)
  assert.match(mainTabSearch, /RADIUS_SWIFT_TAB_SEARCH/)
  assert.match(mainTabSearch, /legacyBridge\.showTabSearchPopover/)
  assert.match(nativeBridge, /showNativeBrowserShellTabSearch/)
  assert.match(nativeBridge, /hideNativeBrowserShellTabSearch/)
  assert.match(nativeController, /sourceView: tabSearchButton/)
  assert.match(nativeTabSearch, /menu\.popUp/)
  assert.match(nativeTabSearch, /RadiusNativeTabSearchPresentation/)
  assert.match(nativeTabSearch, /radius\.tab-search\.search-field/)
  assert.match(nativeAddonBridge, /ShowNativeBrowserShellTabSearch/)
  assert.match(nativeAddonBridge, /HideNativeBrowserShellTabSearch/)
  assert.match(mainBookmarks, /RADIUS_SWIFT_BOOKMARK_POPOVER !== '0'/)
  assert.match(mainBookmarks, /nativeShellBridge\.showBookmarkPopover/)
  assert.match(mainBookmarks, /nativeShellBridge\.hideBookmarkPopover/)
  assert.match(nativeBridge, /showNativeBrowserShellBookmarkPopover/)
  assert.match(nativeBridge, /hideNativeBrowserShellBookmarkPopover/)
  assert.match(nativeController, /sourceView: sourceControl/)
  assert.match(nativeController, /splitPaneBookmarkControlViews/)
  assert.match(nativeBookmarkPopover, /final class RadiusNativeBookmarkPopoverSession/)
  assert.match(nativeBookmarkPopover, /radius\.bookmark-popover\.swift/)
  assert.match(nativeAddonBridge, /ShowNativeBrowserShellBookmarkPopover/)
  assert.match(nativeAddonBridge, /HideNativeBrowserShellBookmarkPopover/)
  assert.match(
    nativeAddonBridge,
    /sizeof\(descriptors\)\s*\/\s*sizeof\(descriptors\[0\]\)/,
  )
  assert.doesNotMatch(nativeAddonBridge, /napi_define_properties\(env, exports, \d+, descriptors\)/)
  assert.match(mainSiteMenu, /RADIUS_SWIFT_SITE_MENU !== '0'/)
  assert.match(mainSiteMenu, /nativeShellBridge\.showSiteMenu/)
  assert.match(mainSiteMenu, /normalizedRequest\.sourceTabId !== undefined/)
  assert.match(mainSiteMenu, /bridge\.showSiteMenu/)
  assert.match(nativeBridge, /showNativeBrowserShellSiteMenu/)
  assert.match(nativeController, /splitPaneSiteControlViews/)
  assert.match(nativeController, /sourceView: sourceControl/)
  assert.match(nativeChrome, /accessibilityScope\.map \{ "radius\.toolbar\.site-settings\./)
  assert.match(nativeSiteMenu, /final class RadiusNativeSiteMenuSession/)
  assert.match(nativeSiteMenu, /radius\.site-menu\.copy-link/)
  assert.match(nativeAddonBridge, /ShowNativeBrowserShellSiteMenu/)
  assert.match(mainPermissions, /RADIUS_SWIFT_PERMISSION_POPOVER !== '0'/)
  assert.match(mainPermissions, /nativeShellBridge\.showPermissionPopover/)
  assert.match(mainPermissions, /nativeShellBridge\.hidePermissionPopover/)
  assert.match(mainPermissions, /bridge\.showPermissionPopover/)
  assert.match(nativeBridge, /showNativeBrowserShellPermissionPopover/)
  assert.match(nativeBridge, /hideNativeBrowserShellPermissionPopover/)
  assert.match(nativeController, /sourcePromptId/)
  assert.match(nativeController, /sourceView: sourceControl/)
  assert.doesNotMatch(permissionPromptSession, /from 'react'/)
  assert.match(permissionPromptSession, /class RendererPermissionPromptSession/)
  assert.match(permissionPromptSession, /sourcePromptId: pending\.id/)
  assert.doesNotMatch(permissionPromptService, /from 'react'/)
  assert.match(permissionPromptService, /class RendererPermissionPromptService/)
  assert.match(applicationController, /rendererPermissionPromptService/)
  assert.match(
    applicationController,
    /this\.environment\.permissionPromptSessions\.updateTargets/,
  )
  assert.match(permissionPrompts, /Compatibility adapter for explicit DOM-hosted\/page-popup layouts/)
  assert.match(browserSplitCell, /usePermissionPrompts\(\s*webContents as/)
  assert.match(
    browserSplitCell,
    /useBookmarkState\(\s*webContents as/,
  )
  assert.match(applicationController, /this\.environment\.bookmarks\.updateTargets/)
  assert.match(applicationController, /this\.environment\.bookmarks\.getSnapshotForTab/)
  assert.match(nativePermissionPopover, /final class RadiusNativePermissionPopoverSession/)
  assert.match(nativePermissionPopover, /radius\.permission-popover\.not-now/)
  assert.match(nativeAddonBridge, /ShowNativeBrowserShellPermissionPopover/)
  assert.match(nativeAddonBridge, /HideNativeBrowserShellPermissionPopover/)
  assert.match(contextMenuService, /presentationTarget: 'native-shell-tab'/)
  assert.match(contextMenuService, /presentationTarget: 'native-shell-group'/)
  assert.match(contextMenuService, /nativeAnchorPoint: intent\.point/)
  assert.match(mainContextMenu, /buildTabContextMenuModel/)
  assert.match(mainContextMenu, /nativeShellBridge\.showContextMenu/)
  assert.match(mainContextMenu, /RADIUS_SWIFT_TAB_CONTEXT_MENU/)
  assert.match(mainContextMenu, /if \(response\.handledInNative\) return response/)
  assert.match(contextMenuModel, /radius\.context-menu\.action/)
  assert.match(nativeBridge, /showNativeBrowserShellContextMenu/)
  assert.match(nativeController, /contextMenuSourceView\(forTabId:/)
  assert.match(nativeContextMenu, /menu\.popUp/)
  assert.match(nativeContextMenu, /RadiusNativeContextMenuPresentation/)
  assert.match(nativeContextMenu, /RadiusNativeContextMenuCommandRouting/)
  assert.match(nativeContextMenu, /handledInNative/)
  assert.match(contextMenuService, /!result\.handledInNative/)
  assert.match(nativeRenameSheet, /radius\.rename-tab/)
  assert.match(nativeRenameSheet, /radius\.rename-group/)
  assert.match(nativeRenameSheet, /beginSheetModal/)
  assert.match(nativeController, /presentRenameTab\(tabId:/)
  assert.match(nativeController, /presentRenameGroup\(groupId:/)
  assert.match(nativeAddonBridge, /ShowNativeBrowserShellContextMenu/)
  assert.match(applicationController, /NativeBrowserShellProfileMenuService/)
  assert.doesNotMatch(adapter, /showProfileSwitcherMenu/)
  assert.match(profileMenuService, /showProfileSwitcherMenu/)
  assert.match(profileMenuService, /presentationTarget: 'native-shell-profile-control'/)
  assert.match(mainProfileIpc, /getNativeBrowserShellIdForWebContents/)
  assert.match(mainProfileIpc, /nativeShellBridge\.showProfileMenu\(shellId/)
  assert.match(mainProfileIpc, /RADIUS_SWIFT_PROFILE_MENU/)
  assert.match(mainProfileIpc, /dispatchNativeProfileMenuResponse/)
  assert.match(mainProfileCommand, /commands\.openProfileWindow\(response\.profileId\)/)
  assert.match(mainProfileCommand, /await commands\.openPrivateWindow\(\)/)
  assert.match(mainProfileCommand, /commands\.openSettings\(/)
  assert.doesNotMatch(profileMenuService, /openProfileWindow|openPrivateWindow|openSettings/)
  assert.match(nativeBridge, /showNativeBrowserShellProfileMenu/)
  assert.match(nativeController, /sourceView: profileButton/)
  assert.match(nativeProfileMenu, /menu\.popUp/)
  assert.match(nativeProfileMenu, /RadiusNativeProfileMenuAction/)
  assert.match(applicationController, /NativeBrowserShellHoverCardService/)
  assert.doesNotMatch(adapter, /getBrowserTabChromeTitle|buildTabHoverCardPreviewItems/)
  assert.doesNotMatch(adapter, /requestShowAtRect/)
  assert.match(hoverCardService, /never owns or mutates committed tab/)
  assert.match(hoverCardService, /buildTabHoverCardPreviewItems/)
  assert.match(hoverCardService, /presentationTarget: 'native-shell-sidebar'/)
  assert.doesNotMatch(hoverCardService, /from 'react'/)
  assert.doesNotMatch(hoverCardService, /hooks\/use-tab-hover-card/)
  assert.match(hoverCardService, /runtime\/tab-hover-card-controller/)
  assert.match(selector, /tabGroups: input\.tabGroupSections\.map/)
  assert.match(selector, /splitLayout: \{/)
  assert.match(applicationController, /getWindowNativeBrowserShellSessionController/)
  assert.match(applicationController, /rendererTabPreviewStore/)
  assert.match(applicationController, /getBinding\(\)\.tabsSource\.getSnapshot\(\)/)
  assert.match(applicationController, /this\.session\.update\(sessionBinding\)/)
  assert.doesNotMatch(applicationController, /new NativeBrowserShellSession/)
  assert.match(session, /class NativeBrowserShellSessionController/)
  assert.match(session, /this\.session\.publishState\(\)/)
  assert.doesNotMatch(applicationController, /acknowledgeNativeBrowserShellCommand/)
  assert.match(session, /handledIntentIds\.seen\.has\(intent\.commandId\)/)
  assert.match(session, /intent\.sourceRevision > latestState\.revision/)
  assert.match(session, /intent\.sourceNativeRevision > latestState\.nativeRevision/)
  assert.match(
    session,
    /intent\.sourceNativeLayoutRevision > latestState\.nativeLayoutRevision/,
  )
  assert.match(session, /sourceNativeRevision: intent\.sourceNativeRevision/)
  assert.match(session, /acknowledgeCommand/)
  assert.match(dispatcher, /actions\.moveTabToSidebarSlot/)
  assert.match(dispatcher, /expectedRevision: intent\.sourceNativeRevision/)
  assert.doesNotMatch(dispatcher, /useTabs/)
  assert.doesNotMatch(dispatcher, /window\.webContents/)
  assert.doesNotMatch(app, /rendererNativeBrowserShellModeStore\.configure/)
  assert.doesNotMatch(app, /getWindowNativeBrowserShellApplicationBootstrap/)
  assert.doesNotMatch(app, /getPwaWindowContext/)
  assert.doesNotMatch(app, /onWindowFullscreenChanged/)
  assert.doesNotMatch(app, /getWindowFullscreenState/)
  assert.doesNotMatch(app, /setTrafficLightsVisible/)
  assert.match(browserWindowFramePresentation, /rendererWindowContextStore/)
  assert.match(app, /rendererWindowFullscreenStore/)
  assert.match(app, /React\.lazy\(async \(\) =>/)
  assert.match(app, /import\('@renderer\/features\/tabs\/components\/tabs-sidebar'\)/)
  assert.match(app, /import\('@renderer\/features\/tabs\/components\/tabs-bar'\)/)
  assert.match(app, /import\('\.\/legacy-sidebar-entry-points'\)/)
  assert.doesNotMatch(app, /import \{ TabsBar \} from/)
  assert.doesNotMatch(app, /function SidebarOverlayEntryPointsInner/)
  assert.doesNotMatch(app, /useFocusModeTabsOverlayGate/)
  assert.match(legacySidebarEntryPoints, /function SidebarOverlayEntryPointsInner/)
  assert.match(legacySidebarEntryPoints, /useFocusModeTabsOverlayGate/)
  assert.match(app, /<React\.Suspense fallback=\{null\}>/)
  assert.match(rendererMain, /VITE_RADIUS_NATIVE_SPLIT_CONTROL/)
  assert.match(app, /data-native-sidebar-mode="react"/)
  assert.match(app, /data-native-sidebar-reason="compatibility-root"/)
  assert.match(rendererRoot, /nativeShellMode\.mode === 'native'/)
  assert.match(app, /<BrowserFrame/)
  assert.doesNotMatch(app, /handleNativeShellUnavailable/)
  assert.match(preload, /showNativeBrowserShell/)
  assert.match(preload, /onNativeBrowserShellIntent/)
  assert.doesNotMatch(preload, /onNativeBrowserShellGeometry/)
  assert.match(preload, /getNativeBrowserShellViewportDiagnosticsForTest/)
  assert.doesNotMatch(addressBar, /nativeSplitControlEnabled|data-native-split-control-anchor/)
  assert.match(nativeChrome, /RadiusNativeSplitControlView/)
  assert.match(nativeController, /RadiusNativeSplitPaneFocusView/)
  assert.match(nativeController, /RadiusNativeSplitPaneGeometryEngine\.layout/)
})

function nativeShellTestTab(
  tabId: number,
  overrides: Partial<NativeBrowserShellSnapshotInput['tabs'][number]> = {},
): NativeBrowserShellSnapshotInput['tabs'][number] {
  return {
    tabId,
    openerTabId: -1,
    webContentsId: tabId,
    browserTabId: tabId,
    browserOpenerTabId: -1,
    browserWindowId: 1,
    url: `https://example.com/${tabId}`,
    title: `Tab ${tabId}`,
    active: false,
    pinned: false,
    highlighted: false,
    groupId: -1,
    frozen: false,
    discarded: false,
    needsAttention: false,
    autoDiscardable: true,
    audible: false,
    muted: false,
    mediaCapture: {
      capturingAudio: false,
      capturingVideo: false,
      capturingTab: false,
      capturingWindow: false,
      capturingDisplay: false,
      beingMirrored: false,
      beingCaptured: false,
    },
    loading: false,
    loadProgress: 1,
    canGoBack: false,
    canGoForward: false,
    devToolsOpened: false,
    favicons: [],
    ...overrides,
  }
}

function nativeShellTestState() {
  const tabs = [
    nativeShellTestTab(1, { pinned: true }),
    nativeShellTestTab(2, { displayTitle: 'Project chat', favicons: ['favicon:2'] }),
    nativeShellTestTab(3),
  ]
  const group: NativeBrowserShellSnapshotInput['tabGroupSections'][number] = {
    id: 'group-1',
    name: 'Worktree',
    tabIds: [2],
    collapsed: false,
    createdAt: 1,
    pinned: true,
    kind: 'project-chat',
    managed: true,
    projectId: 'project-1',
    workspaceKind: 'worktree',
  }
  const input: NativeBrowserShellSnapshotInput = {
    activeTabId: 2,
    accentColor: '#123456',
    legacyCollapsedSectionIds: new Set(['pinned-tab-groups', 'project:%2Frepo']),
    dark: true,
    profileName: 'Test',
    projectsById: {
      'project-1': {
        id: 'project-1',
        kind: 'worktree',
        label: 'Worktree',
        rootPath: '/repo/worktree',
        sourceProjectPath: '/repo',
      },
    },
    resolveFavicon: (favicon) => favicon === 'favicon:2' ? 'data:image/png;base64,two' : undefined,
    shellId: 'shell-1',
    sidebarCollapsed: false,
    legacySidebarWidth: 240,
    sidebarMinimumWidth: 212,
    contentFullscreenWebContentsId: null,
    browserContentHidden: false,
    chatPanel: {
      mode: 'closed',
      surfaceId: null,
      browserViewId: null,
      conversationId: null,
    },
    nativeSplitControlEnabled: true,
    addressBarPresentation: {
      tabId: 2,
      url: 'https://example.com/project',
      displayTitle: null,
      displaySubtitle: null,
      displayPathLabel: 'Project chat',
      displayPathLabelTrailingSlash: false,
      loading: false,
      loadProgress: 1,
      zoomPercent: null,
      zoomSequence: null,
      zoomCommand: null,
      zoomOccurredAtMs: null,
    },
    singlePaneLayout: {
      layoutRevision: 3,
      enabled: false,
      targetWebContentsId: null,
      bookmarksVisible: false,
    extensionToolbarVisible: false,
      extensionActions: [],
      terminalActionVisible: false,
      terminalActionEnabled: false,
      diffActionVisible: false,
      diffActionEnabled: false,
      pwaInstallActionVisible: false,
      pwaInstallActionEnabled: false,
      pwaInstallAppName: null,
      chatActionVisible: false,
      bookmarkActionVisible: false,
      bookmarkActionEnabled: false,
      bookmarkActionBookmarked: false,
      siteMenuVisible: false,
    },
    splitPaneToolbars: [{
      presentationRevision: 2,
      cellId: 'cell-2',
      tabId: 2,
      bookmarksVisible: false,
      viewportHostingEligible: true,
      addressBarPresentation: {
        tabId: 2,
        url: 'https://example.com/project',
        displayTitle: null,
        displaySubtitle: null,
        displayPathLabel: 'Project chat',
        displayPathLabelTrailingSlash: false,
        loading: false,
        loadProgress: 1,
        zoomPercent: null,
        zoomSequence: null,
        zoomCommand: null,
        zoomOccurredAtMs: null,
      },
      extensionToolbarVisible: false,
      extensionActions: [],
      terminalActionVisible: false,
      terminalActionEnabled: false,
      diffActionVisible: false,
      diffActionEnabled: false,
      pwaInstallActionVisible: false,
      pwaInstallActionEnabled: false,
      pwaInstallAppName: null,
      chatActionVisible: true,
      chatActionEnabled: true,
      bookmarkActionVisible: true,
      bookmarkActionEnabled: true,
      bookmarkActionBookmarked: false,
      permissionPromptHost: null,
      permissionPromptId: null,
      permissionPromptKind: null,
      siteMenuVisible: true,
      siteActionEnabled: true,
      siteActionMenuOpen: false,
      siteActionPrivateBrowsing: false,
      splitActionVisible: true,
      splitActionEnabled: true,
      closeSplitVisible: true,
      closeSplitEnabled: true,
    }],
    splitLayout: {
      slots: [{
        id: 'slot-2-3',
        root: {
          kind: 'split',
          id: 'split-2-3',
          axis: 'horizontal',
          children: [
            { kind: 'leaf', id: 'cell-2', tabId: 2 },
            { kind: 'leaf', id: 'cell-3', tabId: 3 },
          ],
          sizes: [0.4, 0.6],
        },
      }],
      activeSlotId: 'slot-2-3',
      focusedCellId: 'cell-2',
    },
    tabGroupSections: [group],
    tabs,
    workspaceRevision: 17,
    nativeRevision: 13,
    nativeLayoutRevision: 5,
  }
  return { group, input, state: selectNativeBrowserShellState(input), tabs }
}

test('sidebar new-tab search, extensions, and bookmark library retain identity and do not require a page toolbar', async () => {
  const { state: before, tabs } = nativeShellTestState()
  const calls: string[] = []
  const state = { ...before, singlePaneLayout: { ...before.singlePaneLayout,
    enabled: true, targetWebContentsId: 2, bookmarksVisible: false }, splitPaneToolbars: [] }
  const actions = { tabs, addTab: async (url: string) => { calls.push(url); return 9 } } as unknown as NativeBrowserShellCommandActions
  const effects = { openNewTabSearch: async () => { calls.push('search'); return true },
    executeBookmarkBarCommand: async () => { calls.push('bookmarks'); return true } } as unknown as NativeBrowserShellIntentEffects
  const dispatch = (action: string, fields = {}) => dispatchNativeBrowserShellIntent({ actions, effects, state,
    intent: { protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION, shellId: state.shellId,
      commandId: action, sourceRevision: state.revision, sourceNativeRevision: state.nativeRevision,
      sourceNativeLayoutRevision: state.nativeLayoutRevision, action, ...fields } as NativeBrowserShellIntent })
  assert.equal((await dispatch('new-tab')).status, 'accepted')
  assert.deepEqual(calls, ['search'])
  assert.equal((await dispatch('open-extensions', { tabId: 2 })).status, 'accepted')
  assert.equal((await dispatch('open-extensions', { tabId: 3 })).status, 'rejected')
  assert.equal((await dispatch('bookmark-bar-command', { tabId: 2, cellId: null, bookmarkId: null, command: 'manage-bookmarks' })).status, 'accepted')
  assert.equal((await dispatch('bookmark-bar-command', { tabId: 2, cellId: null, bookmarkId: null, command: 'delete' })).status, 'rejected')
  assert.deepEqual(calls, ['search', 'chrome://extensions', 'bookmarks'])
})

test('native sanitizer preserves inactive split-pane site, permission, PWA, terminal, Diff, and Chat semantics', () => {
  const { input } = nativeShellTestState()
  const focusedToolbar = input.splitPaneToolbars[0]!
  const state = sanitizeNativeBrowserShellState({
    ...input,
    splitPaneToolbars: [
      focusedToolbar,
      {
        ...focusedToolbar,
        cellId: 'cell-3',
        tabId: 3,
        addressBarPresentation: {
          ...focusedToolbar.addressBarPresentation,
          tabId: 3,
          url: 'https://inactive.example.test/',
        },
        permissionPromptHost: 'inactive.example.test',
        permissionPromptId: 'permission-inactive',
        permissionPromptKind: 'camera',
        siteMenuVisible: true,
        siteActionEnabled: true,
        siteActionMenuOpen: true,
        siteActionPrivateBrowsing: true,
        pwaInstallActionVisible: true,
        pwaInstallActionEnabled: true,
        pwaInstallAppName: 'Inactive App',
        terminalActionVisible: true,
        terminalActionEnabled: true,
        diffActionVisible: true,
        diffActionEnabled: true,
      },
    ],
  })
  const inactiveToolbar = state.splitPaneToolbars.find((toolbar) => toolbar.cellId === 'cell-3')

  assert.equal(inactiveToolbar?.permissionPromptHost, 'inactive.example.test')
  assert.equal(inactiveToolbar?.permissionPromptId, 'permission-inactive')
  assert.equal(inactiveToolbar?.permissionPromptKind, 'camera')
  assert.equal(inactiveToolbar?.siteMenuVisible, true)
  assert.equal(inactiveToolbar?.siteActionEnabled, true)
  assert.equal(inactiveToolbar?.siteActionMenuOpen, false)
  assert.equal(inactiveToolbar?.siteActionPrivateBrowsing, true)
  assert.equal(inactiveToolbar?.pwaInstallActionVisible, true)
  assert.equal(inactiveToolbar?.pwaInstallActionEnabled, true)
  assert.equal(inactiveToolbar?.pwaInstallAppName, 'Inactive App')
  assert.equal(inactiveToolbar?.terminalActionVisible, true)
  assert.equal(inactiveToolbar?.terminalActionEnabled, true)
  assert.equal(inactiveToolbar?.diffActionVisible, true)
  assert.equal(inactiveToolbar?.diffActionEnabled, true)
  assert.equal(inactiveToolbar?.chatActionVisible, true)
  assert.equal(inactiveToolbar?.chatActionEnabled, true)
})

test('native sidebar snapshot selector is deterministic and preserves ownership boundaries', () => {
  const { input, state, tabs } = nativeShellTestState()

  assert.equal(state.revision, 17)
  assert.equal(state.nativeRevision, 13)
  assert.equal(state.nativeLayoutRevision, 5)
  assert.equal(state.activeTabId, 2)
  assert.equal(state.projectsCollapsed, true)
  assert.equal(state.nativeSplitControlEnabled, true)
  assert.deepEqual(state.singlePaneLayout, input.singlePaneLayout)
  assert.deepEqual(state.splitPaneToolbars, input.splitPaneToolbars)
  assert.deepEqual(state.addressBarPresentation, input.addressBarPresentation)
  assert.equal(state.tabs[1]?.title, 'Project chat')
  assert.deepEqual(state.tabs[1]?.favicons, ['data:image/png;base64,two'])
  assert.equal(state.tabGroups[0]?.managed, true)
  assert.equal(state.tabSections[0]?.id, 'project:%2Frepo')
  assert.equal(state.tabSections[0]?.collapsed, true)
  assert.deepEqual(state.splitLayout.slots[0]?.root, {
    kind: 'split',
    id: 'split-2-3',
    axis: 'horizontal',
    children: [
      { kind: 'leaf', id: 'cell-2', tabId: 2 },
      { kind: 'leaf', id: 'cell-3', tabId: 3 },
    ],
    sizes: [0.4, 0.6],
  })
  assert.deepEqual(nativeBrowserShellClearableTabIds(tabs, input.tabGroupSections), [3])
})

test('native sanitizer accepts only complete page-zoom events', () => {
  const { input } = nativeShellTestState()
  const complete = sanitizeNativeBrowserShellState({
    ...input,
    addressBarPresentation: {
      ...input.addressBarPresentation,
      zoomPercent: 125,
      zoomSequence: 9,
      zoomCommand: 'in',
      zoomOccurredAtMs: 1_788_552_000_000,
    },
  })
  assert.deepEqual(
    {
      zoomPercent: complete.addressBarPresentation.zoomPercent,
      zoomSequence: complete.addressBarPresentation.zoomSequence,
      zoomCommand: complete.addressBarPresentation.zoomCommand,
      zoomOccurredAtMs: complete.addressBarPresentation.zoomOccurredAtMs,
    },
    {
      zoomPercent: 125,
      zoomSequence: 9,
      zoomCommand: 'in',
      zoomOccurredAtMs: 1_788_552_000_000,
    },
  )

  const partial = sanitizeNativeBrowserShellState({
    ...input,
    addressBarPresentation: {
      ...input.addressBarPresentation,
      zoomPercent: 125,
      zoomSequence: 10,
      zoomCommand: 'in',
      zoomOccurredAtMs: Number.NaN,
    },
  })
  assert.deepEqual(
    {
      zoomPercent: partial.addressBarPresentation.zoomPercent,
      zoomSequence: partial.addressBarPresentation.zoomSequence,
      zoomCommand: partial.addressBarPresentation.zoomCommand,
      zoomOccurredAtMs: partial.addressBarPresentation.zoomOccurredAtMs,
    },
    {
      zoomPercent: null,
      zoomSequence: null,
      zoomCommand: null,
      zoomOccurredAtMs: null,
    },
  )
})

test('native sidebar snapshot preserves semantic toolbar occupancy without renderer coordinates', () => {
  const { input } = nativeShellTestState()
  const state = selectNativeBrowserShellState({
    ...input,
    legacySidebarWidth: 240,
    singlePaneLayout: {
      layoutRevision: 4,
      enabled: true,
      targetWebContentsId: 2,
      bookmarksVisible: false,
      extensionToolbarVisible: true,
      terminalActionVisible: true,
      terminalActionEnabled: true,
      diffActionVisible: true,
      diffActionEnabled: true,
      pwaInstallActionVisible: true,
      pwaInstallActionEnabled: true,
      pwaInstallAppName: 'Radius Test App',
      chatActionVisible: true,
      bookmarkActionVisible: false,
      bookmarkActionEnabled: false,
      bookmarkActionBookmarked: false,
      permissionPromptHost: null,
      permissionPromptId: null,
      permissionPromptKind: null,
      siteMenuVisible: true,
      siteActionEnabled: false,
      siteActionMenuOpen: false,
      siteActionPrivateBrowsing: false,
    },
  })

  assert.deepEqual(state.singlePaneLayout, {
    layoutRevision: 4,
    enabled: true,
    targetWebContentsId: 2,
    bookmarksVisible: false,
    extensionToolbarVisible: true,
      extensionActions: [],
      terminalActionVisible: true,
      terminalActionEnabled: true,
      diffActionVisible: true,
      diffActionEnabled: true,
      pwaInstallActionVisible: true,
      pwaInstallActionEnabled: true,
      pwaInstallAppName: 'Radius Test App',
      chatActionVisible: true,
    bookmarkActionVisible: false,
    bookmarkActionEnabled: false,
    bookmarkActionBookmarked: false,
    permissionPromptHost: null,
    permissionPromptId: null,
    permissionPromptKind: null,
    siteMenuVisible: true,
    siteActionEnabled: false,
    siteActionMenuOpen: false,
    siteActionPrivateBrowsing: false,
  })
  assert.deepEqual(
    selectNativeBrowserShellState({ ...input, sidebarCollapsed: true }).singlePaneLayout,
    input.singlePaneLayout,
  )
})

test('single-pane native geometry remains active beside docked Chat and yields to fullscreen Chat', () => {
  const singlePane = [{
    id: 'slot-1',
    root: { kind: 'leaf' as const, id: 'cell-1', tabId: 2 },
    leaves: [{ kind: 'leaf' as const, id: 'cell-1', tabId: 2 }],
    active: true,
    split: false,
  }]
  const ready = {
    ready: true,
    bookmarksVisible: true,
    diffDockOpen: false,
    extensionToolbarVisible: true,
    extensionActions: [],
    terminalActionVisible: true,
    terminalActionEnabled: true,
    diffActionVisible: true,
    diffActionEnabled: true,
    pwaInstallActionVisible: true,
    pwaInstallActionEnabled: true,
    pwaInstallAppName: 'Radius Test App',
    chatActionVisible: true,
    bookmarkActionVisible: false,
    bookmarkActionEnabled: false,
    bookmarkActionBookmarked: false,
    permissionPromptHost: null,
    permissionPromptId: null,
    permissionPromptKind: null,
    siteMenuVisible: true,
    siteActionEnabled: false,
    siteActionMenuOpen: false,
    siteActionPrivateBrowsing: false,
  }
  assert.deepEqual(resolveNativeSinglePaneLayoutInput({
    activeTabId: 2,
    presentation: ready,
    tabSlots: singlePane,
  }), {
    enabled: true,
    targetWebContentsId: 2,
    bookmarksVisible: true,
    extensionToolbarVisible: true,
    extensionActions: [],
    terminalActionVisible: true,
    terminalActionEnabled: true,
    diffActionVisible: true,
    diffActionEnabled: true,
    pwaInstallActionVisible: true,
    pwaInstallActionEnabled: true,
    pwaInstallAppName: 'Radius Test App',
    chatActionVisible: true,
    bookmarkActionVisible: false,
    bookmarkActionEnabled: false,
    bookmarkActionBookmarked: false,
    permissionPromptHost: null,
    permissionPromptId: null,
    permissionPromptKind: null,
    siteMenuVisible: true,
    siteActionEnabled: false,
    siteActionMenuOpen: false,
    siteActionPrivateBrowsing: false,
  })
  const diffDock = resolveNativeSinglePaneLayoutInput({
    activeTabId: 2,
    presentation: { ...ready, diffDockOpen: true },
    tabSlots: singlePane,
  })
  assert.equal(diffDock.enabled, false)
  assert.equal(diffDock.chatActionVisible, true)
  const split = resolveNativeSinglePaneLayoutInput({
    activeTabId: 2,
    presentation: ready,
    tabSlots: [{
      id: 'slot-split',
      root: {
        kind: 'split' as const,
        id: 'split-1',
        axis: 'horizontal' as const,
        children: [
          { kind: 'leaf' as const, id: 'cell-1', tabId: 2 },
          { kind: 'leaf' as const, id: 'cell-2', tabId: 3 },
        ],
      },
      leaves: [
        { kind: 'leaf' as const, id: 'cell-1', tabId: 2 },
        { kind: 'leaf' as const, id: 'cell-2', tabId: 3 },
      ],
      active: true,
      split: true,
    }],
  })
  assert.equal(split.enabled, false)
  assert.equal(split.siteMenuVisible, true)
})

test('native geometry controller fences stale layouts and releases a replaced viewport target', () => {
  const batches: Array<Array<{
    webContentsHandleId: number
    bounds: Record<string, number>
    visible: boolean
  }>> = []
  const controller = new NativeBrowserShellViewportGeometryController({
    setBrowserTabViewports: (viewports) => {
      batches.push(viewports.map((viewport) => ({ ...viewport })))
      return true
    },
  })
  const { state: baseState } = nativeShellTestState()
  const state = {
    ...baseState,
    singlePaneLayout: {
      layoutRevision: 8,
      enabled: true,
      targetWebContentsId: 2,
      bookmarksVisible: false,
      extensionToolbarVisible: false,
      terminalActionVisible: false,
      terminalActionEnabled: false,
      diffActionVisible: false,
      chatActionVisible: true,
      siteMenuVisible: true,
    },
  }
  const geometry = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    shellId: state.shellId,
    layoutRevision: 8,
    nativeLayoutRevision: state.nativeLayoutRevision,
    sequence: 11,
    enabled: true,
    targetWebContentsId: 2,
    windowContentBounds: { x: 0, y: 0, width: 1200, height: 800 },
    mainRendererFrame: { x: 240, y: 0, width: 960, height: 800 },
    sidebarFrame: { x: 0, y: 0, width: 240, height: 800 },
    browserCardFrame: { x: 246, y: 6, width: 948, height: 788 },
    chatPanelFrame: null,
    chatResizeHandleFrame: null,
    toolbarFrame: { x: 246, y: 6, width: 948, height: 38 },
    addressBarFrame: { x: 252, y: 9, width: 936, height: 31 },
    bookmarksFrame: null,
    viewportRect: { x: 246, y: 44, width: 948, height: 750 },
    splitViewports: [],
    viewportVisibilityAuthoritative: true,
    managedViewportTargetWebContentsIds: [2],
    visibleViewportTargetWebContentsIds: [2],
  } as const

  assert.equal(controller.receive(geometry, state), 'applied')
  assert.deepEqual(batches.at(-1), [{
    webContentsHandleId: 2,
    bounds: geometry.viewportRect,
    visible: true,
    cornerRadii: [0, 0, 10, 10],
  }])
  assert.equal(controller.receive(geometry, state), 'ignored')

  const fullPage = { ...geometry, sequence: 12, toolbarFrame: null, viewportRect: geometry.browserCardFrame }
  assert.equal(controller.receive(fullPage, state), 'applied')
  assert.deepEqual(batches.at(-1), [{
    webContentsHandleId: 2, bounds: geometry.browserCardFrame,
    visible: true, cornerRadii: [10, 10, 10, 10],
  }])

  const nextState = {
    ...state,
    singlePaneLayout: {
      ...state.singlePaneLayout,
      layoutRevision: 9,
      targetWebContentsId: 3,
    },
  }
  assert.equal(controller.reconcile(nextState), 'pending')
  assert.deepEqual(batches.at(-1), [])
})

test('native geometry controller stacks auxiliary content after browser tab viewports', () => {
  const batches: Array<Array<{
    webContentsHandleId: number
    bounds: Record<string, number>
    visible: boolean
  }>> = []
  const controller = new NativeBrowserShellViewportGeometryController({
    setBrowserTabViewports: (viewports) => {
      batches.push(viewports.map((viewport) => ({ ...viewport })))
      return true
    },
  })
  const { state: baseState } = nativeShellTestState()
  const state = {
    ...baseState,
    singlePaneLayout: {
      ...baseState.singlePaneLayout,
      enabled: true,
      targetWebContentsId: 2,
    },
  }
  controller.setAuxiliaryViewports([{
    webContentsHandleId: 99,
    bounds: { x: 780, y: 37, width: 420, height: 763 },
    visible: true,
  }])
  assert.equal(controller.receive({
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    shellId: state.shellId,
    layoutRevision: state.singlePaneLayout.layoutRevision,
    nativeLayoutRevision: state.nativeLayoutRevision,
    sequence: 1,
    enabled: true,
    targetWebContentsId: 2,
    windowContentBounds: { x: 0, y: 0, width: 1200, height: 800 },
    mainRendererFrame: { x: 780, y: 37, width: 420, height: 763 },
    sidebarFrame: { x: 0, y: 0, width: 240, height: 800 },
    browserCardFrame: { x: 246, y: 6, width: 528, height: 788 },
    chatPanelFrame: { x: 774, y: 0, width: 426, height: 800 },
    chatResizeHandleFrame: { x: 768, y: 0, width: 6, height: 800 },
    toolbarFrame: { x: 246, y: 6, width: 528, height: 38 },
    addressBarFrame: { x: 252, y: 9, width: 516, height: 31 },
    bookmarksFrame: null,
    viewportRect: { x: 246, y: 44, width: 528, height: 750 },
    splitViewports: [],
    viewportVisibilityAuthoritative: true,
    managedViewportTargetWebContentsIds: [2],
    visibleViewportTargetWebContentsIds: [2],
  }, state), 'applied')
  assert.deepEqual(batches.at(-1)?.map((viewport) => viewport.webContentsHandleId), [2, 99])
  assert.deepEqual(batches.at(-1)?.at(-1), {
    webContentsHandleId: 99,
    bounds: { x: 780, y: 37, width: 420, height: 763 },
    visible: true,
  })
})

test('native geometry cleanup tolerates a holder destroyed after its last applied frame', () => {
  let destroyed = false
  const controller = new NativeBrowserShellViewportGeometryController({
    setBrowserTabViewports: () => {
      if (destroyed) throw new Error('Object has been destroyed')
      return true
    },
  })
  const { state: baseState } = nativeShellTestState()
  const state = {
    ...baseState,
    singlePaneLayout: {
      ...baseState.singlePaneLayout,
      layoutRevision: 8,
      enabled: true,
      targetWebContentsId: 2,
    },
  }
  assert.equal(controller.receive({
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    shellId: state.shellId,
    layoutRevision: 8,
    nativeLayoutRevision: state.nativeLayoutRevision,
    sequence: 12,
    enabled: true,
    targetWebContentsId: 2,
    windowContentBounds: { x: 0, y: 0, width: 1200, height: 800 },
    mainRendererFrame: { x: 240, y: 0, width: 960, height: 800 },
    sidebarFrame: { x: 0, y: 0, width: 240, height: 800 },
    browserCardFrame: { x: 246, y: 6, width: 948, height: 788 },
    chatPanelFrame: null,
    chatResizeHandleFrame: null,
    toolbarFrame: { x: 246, y: 6, width: 948, height: 38 },
    addressBarFrame: { x: 252, y: 9, width: 936, height: 31 },
    omniboxActivationFrame: null,
    splitControlFrame: null,
    tearOutTargetLayout: null,
    bookmarksFrame: null,
    viewportRect: { x: 246, y: 44, width: 948, height: 750 },
    splitViewports: [],
    viewportVisibilityAuthoritative: true,
    managedViewportTargetWebContentsIds: [2],
    visibleViewportTargetWebContentsIds: [2],
  }, state), 'applied')
  destroyed = true
  assert.doesNotThrow(() => controller.release())
})

test('native geometry controller applies a complete split viewport set with focus last', () => {
  const batches: Array<Array<{
    webContentsHandleId: number
    bounds: Record<string, number>
    visible: boolean
  }>> = []
  const controller = new NativeBrowserShellViewportGeometryController({
    setBrowserTabViewports: (viewports) => {
      batches.push(viewports.map((viewport) => ({ ...viewport })))
      return true
    },
  })
  const { state } = nativeShellTestState()
  const splitViewports = [
    {
      cellId: 'cell-2',
      tabId: 2,
      targetWebContentsId: 2,
      viewportRect: { x: 264, y: 54, width: 455, height: 730 },
    },
    {
      cellId: 'cell-3',
      tabId: 3,
      targetWebContentsId: 3,
      viewportRect: { x: 735, y: 54, width: 455, height: 730 },
    },
  ]
  const geometry = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    shellId: state.shellId,
    layoutRevision: state.singlePaneLayout.layoutRevision,
    nativeLayoutRevision: state.nativeLayoutRevision,
    sequence: 21,
    enabled: false,
    targetWebContentsId: null,
    windowContentBounds: { x: 0, y: 0, width: 1200, height: 800 },
    mainRendererFrame: { x: 248, y: 0, width: 952, height: 800 },
    sidebarFrame: { x: 0, y: 0, width: 248, height: 800 },
    browserCardFrame: { x: 254, y: 6, width: 940, height: 788 },
    chatPanelFrame: null,
    chatResizeHandleFrame: null,
    toolbarFrame: null,
    addressBarFrame: null,
    omniboxActivationFrame: null,
    splitControlFrame: null,
    tearOutTargetLayout: null,
    bookmarksFrame: null,
    viewportRect: null,
    splitViewports,
    viewportVisibilityAuthoritative: true,
    managedViewportTargetWebContentsIds: [2, 3],
    visibleViewportTargetWebContentsIds: [2, 3],
  } as const

  assert.equal(controller.receive(geometry, state), 'applied')
  assert.deepEqual(batches.at(-1), [
    {
      webContentsHandleId: 3,
      bounds: splitViewports[1]!.viewportRect,
      visible: true,
      cornerRadii: [0, 0, 9, 9],
    },
    {
      webContentsHandleId: 2,
      bounds: splitViewports[0]!.viewportRect,
      visible: true,
      cornerRadii: [0, 0, 9, 9],
    },
  ])

  const staleState = { ...state, nativeLayoutRevision: state.nativeLayoutRevision + 1 }
  const accepted = batches.at(-1)
  const count = batches.length
  assert.equal(controller.reconcile(staleState), 'pending')
  assert.deepEqual(batches.at(-1), accepted)
  assert.equal(batches.length, count, 'waiting for the next layout does not detach its surviving panes')
})

test('native geometry controller retries one atomic split viewport batch when the host rejects it', () => {
  const readyReceipts: unknown[] = []
  const batches: Array<Array<{
    webContentsHandleId: number
    bounds: Record<string, number>
    visible: boolean
  }>> = []
  let rejectBatch = true
  const controller = new NativeBrowserShellViewportGeometryController({
    setBrowserTabViewports: (viewports) => {
      batches.push(viewports.map((viewport) => ({ ...viewport })))
      return !rejectBatch
    },
  }, (receipt) => { readyReceipts.push(receipt) })
  const { state } = nativeShellTestState()
  const geometry = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    shellId: state.shellId,
    layoutRevision: state.singlePaneLayout.layoutRevision,
    nativeLayoutRevision: state.nativeLayoutRevision,
    sequence: 22,
    enabled: false,
    targetWebContentsId: null,
    windowContentBounds: { x: 0, y: 0, width: 1200, height: 800 },
    mainRendererFrame: { x: 248, y: 0, width: 952, height: 800 },
    sidebarFrame: { x: 0, y: 0, width: 248, height: 800 },
    browserCardFrame: { x: 254, y: 6, width: 940, height: 788 },
    chatPanelFrame: null,
    chatResizeHandleFrame: null,
    toolbarFrame: null,
    addressBarFrame: null,
    omniboxActivationFrame: null,
    splitControlFrame: null,
    tearOutTargetLayout: null,
    bookmarksFrame: null,
    viewportRect: null,
    splitViewports: [
      {
        cellId: 'cell-2',
        tabId: 2,
        targetWebContentsId: 2,
        viewportRect: { x: 264, y: 54, width: 455, height: 730 },
      },
      {
        cellId: 'cell-3',
        tabId: 3,
        targetWebContentsId: 3,
        viewportRect: { x: 735, y: 54, width: 455, height: 730 },
      },
    ],
    viewportVisibilityAuthoritative: true,
    managedViewportTargetWebContentsIds: [2, 3],
    visibleViewportTargetWebContentsIds: [2, 3],
  } as const

  assert.equal(controller.receive(geometry, state), 'pending')
  assert.deepEqual(readyReceipts, [], 'rejected native binding is not focus readiness')
  assert.equal(batches.length, 1)
  assert.deepEqual(batches[0]?.map((viewport) => viewport.webContentsHandleId), [3, 2])

  rejectBatch = false
  assert.equal(controller.reconcile(state), 'applied')
  assert.equal(batches.length, 2)
  assert.deepEqual(batches[1], batches[0])
  assert.deepEqual(readyReceipts, [{
    shellId: state.shellId,
    nativeLayoutRevision: state.nativeLayoutRevision,
    activeTabId: state.activeTabId,
    focusedCellId: state.splitLayout.focusedCellId,
    visibleWebContentsIds: [3, 2],
  }])
  controller.reconcile(state)
  controller.receive({ ...geometry, sequence: 23 }, state)
  assert.equal(readyReceipts.length, 1, 'unchanged binding / resize does not resend focus readiness')
  controller.release()
  controller.reconcile(state)
  assert.equal(readyReceipts.length, 2, 'reattachment publishes new readiness')
  controller.reconcile({ ...state, nativeLayoutRevision: state.nativeLayoutRevision + 1 })
  assert.equal(readyReceipts.length, 2, 'stale geometry cannot publish readiness')
})

test('native viewport visibility follows AppKit identity and survives hidden and fullscreen modes', () => {
  const batches: Array<Array<{
    webContentsHandleId: number
    bounds: Record<string, number>
    visible: boolean
  }>> = []
  const controller = new NativeBrowserShellViewportGeometryController({
    setBrowserTabViewports: (viewports) => {
      batches.push(viewports.map((viewport) => ({ ...viewport })))
      return true
    },
  })
  const { state: baseState } = nativeShellTestState()
  const hiddenState = {
    ...baseState,
    browserContentHidden: true,
  }
  const splitViewports = [
    {
      cellId: 'cell-2',
      tabId: 2,
      targetWebContentsId: 2,
      viewportRect: { x: 264, y: 54, width: 455, height: 730 },
    },
    {
      cellId: 'cell-3',
      tabId: 3,
      targetWebContentsId: 3,
      viewportRect: { x: 735, y: 54, width: 455, height: 730 },
    },
  ]
  const hiddenGeometry = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    shellId: hiddenState.shellId,
    layoutRevision: hiddenState.singlePaneLayout.layoutRevision,
    nativeLayoutRevision: hiddenState.nativeLayoutRevision,
    sequence: 31,
    enabled: false,
    targetWebContentsId: null,
    windowContentBounds: { x: 0, y: 0, width: 1200, height: 800 },
    mainRendererFrame: { x: 248, y: 0, width: 952, height: 800 },
    sidebarFrame: { x: 0, y: 0, width: 248, height: 800 },
    browserCardFrame: { x: 254, y: 6, width: 940, height: 788 },
    chatPanelFrame: null,
    chatResizeHandleFrame: null,
    toolbarFrame: null,
    addressBarFrame: null,
    omniboxActivationFrame: null,
    splitControlFrame: null,
    tearOutTargetLayout: null,
    bookmarksFrame: null,
    viewportRect: null,
    splitViewports,
    viewportVisibilityAuthoritative: true,
    managedViewportTargetWebContentsIds: [2, 3],
    visibleViewportTargetWebContentsIds: [],
  } as const

  assert.equal(controller.receive(hiddenGeometry, hiddenState), 'applied')
  assert.deepEqual(batches.at(-1)?.map(({ webContentsHandleId, visible }) => ({
    webContentsHandleId,
    visible,
  })), [
    { webContentsHandleId: 3, visible: false },
    { webContentsHandleId: 2, visible: false },
  ])

  const fullscreenState = {
    ...hiddenState,
    contentFullscreen: true,
    contentFullscreenWebContentsId: 3,
  }
  const fullscreenGeometry = {
    ...hiddenGeometry,
    sequence: 32,
    enabled: true,
    targetWebContentsId: 3,
    sidebarFrame: null,
    browserCardFrame: hiddenGeometry.windowContentBounds,
    viewportRect: hiddenGeometry.windowContentBounds,
    splitViewports: [],
    managedViewportTargetWebContentsIds: [2, 3],
    visibleViewportTargetWebContentsIds: [3],
  } as const
  assert.equal(controller.receive(fullscreenGeometry, fullscreenState), 'applied')
  assert.deepEqual(batches.at(-1), [
    {
      webContentsHandleId: 2,
      bounds: splitViewports[0]!.viewportRect,
      visible: false,
      cornerRadii: [0, 0, 0, 0],
    },
    {
      webContentsHandleId: 3,
      bounds: hiddenGeometry.windowContentBounds,
      visible: true,
      cornerRadii: [0, 0, 0, 0],
    },
  ])

  controller.release()
  assert.deepEqual(batches.at(-1), [])
})

test('native main renderer geometry reserves AppKit sidebar space without a DOM spacer', () => {
  const calls: Array<Record<string, number> | null> = []
  const controller = new NativeBrowserShellMainRendererGeometryController({
    setMainWebContentsViewBoundsOverride: (rect) => {
      calls.push(rect)
      return true
    },
  })
  const { state: baseState } = nativeShellTestState()
  const state = {
    ...baseState,
    sidebarCollapsed: false,
    sidebarWidth: 220,
    sidebarMinimumWidth: 180,
  }
  assert.equal(controller.applyState(state, {
    x: 0,
    y: 0,
    width: 1200,
    height: 800,
  }), 'applied')
  assert.deepEqual(calls.at(-1), { x: 220, y: 0, width: 980, height: 800 })

  const geometry = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    shellId: state.shellId,
    layoutRevision: 8,
    nativeLayoutRevision: state.nativeLayoutRevision,
    sequence: 11,
    enabled: false,
    targetWebContentsId: null,
    windowContentBounds: { x: 0, y: 0, width: 1200, height: 800 },
    mainRendererFrame: { x: 248, y: 0, width: 952, height: 800 },
    sidebarFrame: { x: 0, y: 0, width: 248, height: 800 },
    browserCardFrame: { x: 254, y: 6, width: 946, height: 788 },
    chatPanelFrame: null,
    chatResizeHandleFrame: null,
    toolbarFrame: null,
    addressBarFrame: null,
    omniboxActivationFrame: null,
    bookmarksFrame: null,
    viewportRect: null,
    splitViewports: [],
    viewportVisibilityAuthoritative: false,
    managedViewportTargetWebContentsIds: [],
    visibleViewportTargetWebContentsIds: [],
  } as const
  assert.equal(controller.receive(geometry, state), 'applied')
  assert.deepEqual(calls.at(-1), { x: 248, y: 0, width: 952, height: 800 })
  assert.equal(controller.receive(geometry, state), 'ignored')
  assert.equal(controller.release(), 'released')
  assert.equal(calls.at(-1), null)
})

test('native main renderer follows the AppKit-owned docked Chat frame', () => {
  const calls: Array<Record<string, number> | null> = []
  let rejectAuthoritativeGeometry = false
  const controller = new NativeBrowserShellMainRendererGeometryController({
    setMainWebContentsViewBoundsOverride: (rect) => {
      calls.push(rect)
      return !rejectAuthoritativeGeometry
    },
  })
  const { state: baseState } = nativeShellTestState()
  const state = {
    ...baseState,
    sidebarWidth: 248,
    chatPanel: {
      mode: 'docked' as const,
      surfaceId: 'sidechat:browser-view-2',
      browserViewId: 'browser-view-2',
      conversationId: 'conversation-2',
    },
  }

  assert.equal(controller.applyState(state, {
    x: 0,
    y: 0,
    width: 1200,
    height: 800,
  }), 'applied')
  assert.deepEqual(calls.at(-1), { x: 780, y: 0, width: 420, height: 800 })

  const geometry = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    shellId: state.shellId,
    layoutRevision: state.singlePaneLayout.layoutRevision,
    nativeLayoutRevision: state.nativeLayoutRevision,
    sequence: 12,
    enabled: false,
    targetWebContentsId: null,
    windowContentBounds: { x: 0, y: 0, width: 1200, height: 800 },
    mainRendererFrame: { x: 700, y: 0, width: 500, height: 800 },
    sidebarFrame: { x: 0, y: 0, width: 248, height: 800 },
    browserCardFrame: { x: 254, y: 6, width: 434, height: 788 },
    chatPanelFrame: { x: 700, y: 0, width: 500, height: 800 },
    chatResizeHandleFrame: { x: 693, y: 0, width: 14, height: 800 },
    toolbarFrame: null,
    addressBarFrame: null,
    omniboxActivationFrame: null,
    splitControlFrame: null,
    tearOutTargetLayout: null,
    bookmarksFrame: null,
    viewportRect: null,
    splitViewports: [],
    viewportVisibilityAuthoritative: false,
    managedViewportTargetWebContentsIds: [],
    visibleViewportTargetWebContentsIds: [],
  } as const
  rejectAuthoritativeGeometry = true
  assert.equal(controller.receive(geometry, state), 'pending')
  assert.deepEqual(calls.at(-1), { x: 700, y: 0, width: 500, height: 800 })
  rejectAuthoritativeGeometry = false
  assert.equal(controller.reconcile(state), 'applied')
  assert.deepEqual(calls.at(-1), { x: 700, y: 0, width: 500, height: 800 })
  assert.equal(controller.reconcile(state), 'ignored')
  assert.equal(controller.reapplyLatest(state), 'applied')
  assert.deepEqual(calls.at(-1), { x: 700, y: 0, width: 500, height: 800 })
})

test('native sidebar dispatcher routes semantic commands without owning tab state', async () => {
  const { state, tabs, group } = nativeShellTestState()
  const calls: string[] = []
  const sidebarMoves: unknown[][] = []
  const activationOptions: unknown[] = []
  const actions = {
    tabs,
    tabGroups: [group],
    tabSlots: [{
      slotId: 'slot-2-3',
      root: state.splitLayout.slots[0]!.root,
      leaves: [
        { kind: 'leaf', id: 'cell-2', tabId: 2 },
        { kind: 'leaf', id: 'cell-3', tabId: 3 },
      ],
      active: true,
      split: true,
    }],
    setActiveTab: async (tabId: number, options?: unknown) => {
      calls.push(`activate:${tabId}`)
      activationOptions.push(options)
      return true
    },
    focusSplitCell: (cellId: string) => calls.push(`focus:${cellId}`),
    reorderTabGroup: (groupId: string, index: number) => {
      calls.push(`reorder-group:${groupId}:${index}`)
    },
    moveTabToSidebarSlot: async (...args: unknown[]) => {
      calls.push('move-tabs-to-slot')
      sidebarMoves.push(args)
      return { acceptedRevision: 14, acceptedLayoutRevision: 6 }
    },
    setTabPinned: () => calls.push('legacy-set-tab-pinned'),
    ungroupTab: () => calls.push('legacy-ungroup-tab'),
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    addProject: async () => {
      calls.push('add-project')
      return { status: 'completed', value: undefined }
    },
    clearTabs: () => {
      calls.push('clear-tabs')
      return null
    },
    createWorktreeInSection: async () => {
      calls.push('new-worktree')
      return { status: 'completed', value: undefined }
    },
    focusAddress: (tabId) => calls.push(`focus-address:${tabId}`),
    hoverTab: () => calls.push('hover'),
    leaveTab: () => calls.push('leave'),
    openGroupContextMenu: () => calls.push('group-menu'),
    openBookmarkEditor: async (intent) => {
      calls.push(`bookmark:${intent.tabId}:${intent.anchorRect.x}`)
      return true
    },
    openChatPanel: (intent) => {
      calls.push(`open-chat:${intent.tabId}`)
      return true
    },
    toggleTerminal: () => true,
    openProfileMenu: () => calls.push('profile-menu'),
    openSplitMenu: () => calls.push('split-menu'),
    applySplitMenuCommand: async () => true,
    openTabContextMenu: () => calls.push('tab-menu'),
    openTabSearch: () => calls.push('tab-search'),
    tabTearOut: async (intent) => {
      calls.push(`tear-out:${intent.phase}:${intent.tabId}:${intent.sequence}`)
      return { status: 'accepted', message: null }
    },
    updateSidebarLayoutReservation: (width: number) => calls.push(`resize:${width}`),
    setSidebarCollapsed: (collapsed) => calls.push(`sidebar-collapsed:${collapsed}`),
  } satisfies NativeBrowserShellIntentEffects
  const envelope = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: 'command-1',
    sourceRevision: state.revision,
    sourceNativeRevision: state.nativeRevision,
    sourceNativeLayoutRevision: state.nativeLayoutRevision,
    shellId: state.shellId,
  } as const

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state,
    intent: { ...envelope, action: 'focus-split-cell', tabId: 2, cellId: 'cell-2' },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(calls, ['activate:2', 'focus:cell-2'])
  assert.deepEqual(activationOptions, [{ focusedCellId: 'cell-2', forceFocus: true }])
  await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state,
    intent: { ...envelope, commandId: 'activate-again', action: 'activate-tab', tabId: 2 },
  })
  assert.deepEqual(activationOptions.at(-1), { forceFocus: true })
  calls.pop()

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state,
    intent: {
      ...envelope,
      commandId: 'command-2',
      action: 'reorder-group',
      groupId: 'group-1',
      index: 2,
      targetPinned: false,
      targetSectionIndex: 1,
    },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(calls, [
    'activate:2',
    'focus:cell-2',
    'reorder-group:group-1:2',
  ])

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state,
    intent: {
      ...envelope,
      commandId: 'command-3',
      action: 'reorder-tab',
      tabId: 2,
      tabIds: [2],
      targetTabId: 1,
      targetGroupId: null,
      targetGroupTabIndex: null,
      targetPinned: true,
      targetPinnedIndex: 0,
      targetPosition: 'after',
      index: 1,
    },
  }), {
    status: 'accepted',
    acceptedRevision: 14,
    acceptedLayoutRevision: 6,
    message: null,
  })
  assert.deepEqual(
    calls,
    ['activate:2', 'focus:cell-2', 'reorder-group:group-1:2', 'move-tabs-to-slot'],
    'AppKit reorder emits one semantic workspace command without legacy per-tab mutations',
  )
  assert.deepEqual(sidebarMoves, [[
    [2],
    1,
    null,
    {
      anchorPosition: 'after',
      anchorTabId: 1,
      expectedRevision: state.nativeRevision,
      targetPinned: true,
      targetPinnedIndex: 0,
    },
  ]])

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state,
    intent: {
      ...envelope,
      commandId: 'command-tear-out',
      action: 'tab-tear-out',
      operationId: 'tear-out-1',
      tabId: 2,
      sequence: 0,
      phase: 'begin',
      pointer: { x: 420, y: 180 },
      tabRect: { x: 20, y: 96, width: 210, height: 34 },
    },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.equal(calls.at(-1), 'tear-out:begin:2:0')

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state,
    intent: { ...envelope, commandId: 'command-4', action: 'activate-tab', tabId: 99 },
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The requested tab no longer exists.',
  })
})

test('native split resize previews transiently and commits through one revision-fenced transaction', async () => {
  const { state, tabs } = nativeShellTestState()
  const previews: Array<{ phase: string; sizes: number[] }> = []
  const rejectedSessions: string[] = []
  const commits: Array<{ splitId: string; sizes: readonly number[] }> = []
  const actions = {
    tabs,
    tabGroups: [],
    tabSlots: [],
    setSplitSizes: (splitId: string, sizes: readonly number[]) => {
      commits.push({ splitId, sizes })
      return {
        nativeResult: {
          acceptedRevision: 14,
          acceptedLayoutRevision: 6,
        },
      }
    },
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    previewSplitResize: (
      resizeIntent: Extract<NativeBrowserShellIntent, { action: 'resize-split' }>,
    ) => {
      previews.push({ phase: resizeIntent.phase, sizes: [...resizeIntent.sizes] })
      return true
    },
    rejectSplitResize: (sessionId: string) => rejectedSessions.push(sessionId),
  } as unknown as NativeBrowserShellIntentEffects
  const envelope = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    sourceRevision: state.revision,
    sourceNativeRevision: state.nativeRevision,
    sourceNativeLayoutRevision: state.nativeLayoutRevision,
    shellId: state.shellId,
  } as const

  for (const [sequence, phase, sizes] of [
    [0, 'begin', [0.4, 0.6]],
    [1, 'update', [0.55, 0.45]],
  ] as const) {
    assert.deepEqual(await dispatchNativeBrowserShellIntent({
      actions,
      effects,
      state,
      intent: {
        ...envelope,
        commandId: `split-${phase}`,
        action: 'resize-split',
        sessionId: 'resize-session-1',
        sequence,
        phase,
        splitId: 'split-2-3',
        beforeIndex: 0,
        sizes: [...sizes],
      },
    }), {
      status: 'accepted',
      acceptedRevision: null,
      acceptedLayoutRevision: null,
      message: null,
    })
  }
  assert.deepEqual(commits, [])

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state,
    intent: {
      ...envelope,
      commandId: 'split-commit',
      action: 'resize-split',
      sessionId: 'resize-session-1',
      sequence: 2,
      phase: 'commit',
      splitId: 'split-2-3',
      beforeIndex: 0,
      sizes: [0.55, 0.45],
    },
  }), {
    status: 'accepted',
    acceptedRevision: 14,
    acceptedLayoutRevision: 6,
    message: null,
  })
  assert.deepEqual(commits, [{ splitId: 'split-2-3', sizes: [0.55, 0.45] }])
  assert.deepEqual(previews.map(({ phase }) => phase), ['begin', 'update', 'commit'])
  assert.deepEqual(rejectedSessions, [])

  const staleResult = await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state,
    intent: {
      ...envelope,
      commandId: 'split-stale',
      sourceNativeLayoutRevision: state.nativeLayoutRevision - 1,
      action: 'resize-split',
      sessionId: 'resize-session-stale',
      sequence: 0,
      phase: 'begin',
      splitId: 'split-2-3',
      beforeIndex: 0,
      sizes: [0.4, 0.6],
    },
  })
  assert.equal(staleResult.status, 'rejected')
  assert.deepEqual(rejectedSessions, ['resize-session-stale'])
  assert.equal(commits.length, 1)
})

test('native project intents await structured completion and surface failures', async () => {
  const { state, tabs } = nativeShellTestState()
  const actions = {
    tabs,
    tabGroups: [],
    tabSlots: [],
  } as unknown as NativeBrowserShellCommandActions
  let result: Awaited<ReturnType<NativeBrowserShellIntentEffects['addProject']>> = {
    status: 'cancelled',
  }
  const effects = {
    addProject: async () => result,
    clearTabs: () => null,
    createWorktreeInSection: async () => ({ status: 'completed', value: undefined }),
    focusAddress: () => {},
    hoverTab: () => {},
    leaveTab: () => {},
    openGroupContextMenu: () => {},
    openBookmarkEditor: async () => true,
    openChatPanel: () => true,
    toggleTerminal: () => true,
    openProfileMenu: () => {},
    openSplitMenu: () => {},
    applySplitMenuCommand: async () => true,
    openTabContextMenu: () => {},
    openTabSearch: () => {},
    tabTearOut: async () => ({ status: 'accepted', message: null }),
    updateSidebarLayoutReservation: () => {},
    setSidebarCollapsed: () => {},
  } satisfies NativeBrowserShellIntentEffects
  const intent = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: 'project-command',
    sourceRevision: state.revision,
    sourceNativeRevision: state.nativeRevision,
    sourceNativeLayoutRevision: state.nativeLayoutRevision,
    shellId: state.shellId,
    action: 'add-project',
  } as const

  assert.equal((await dispatchNativeBrowserShellIntent({ actions, effects, intent, state })).status, 'accepted')

  result = { status: 'rejected', message: 'Project creation failed.' }
  assert.deepEqual(await dispatchNativeBrowserShellIntent({ actions, effects, intent, state }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'Project creation failed.',
  })

  result = {
    status: 'completed',
    value: undefined,
    warning: 'The project exists, but its tab could not be attached.',
  }
  assert.deepEqual(await dispatchNativeBrowserShellIntent({ actions, effects, intent, state }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The project exists, but its tab could not be attached.',
  })
})

test('native group rename waits for the committed Electron revision', async () => {
  const { state, tabs, group } = nativeShellTestState()
  let resolveRename!: (result: ProjectWorkspaceCommandResult<unknown>) => void
  const pendingRename = new Promise<ProjectWorkspaceCommandResult<unknown>>((resolve) => {
    resolveRename = resolve
  })
  const actions = {
    tabs,
    tabGroups: [group],
    tabSlots: [],
    renameTabGroup: async () => await pendingRename,
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    addProject: async () => ({ status: 'completed', value: undefined }),
    clearTabs: () => null,
    createWorktreeInSection: async () => ({ status: 'completed', value: undefined }),
    focusAddress: () => {},
    hoverTab: () => {},
    leaveTab: () => {},
    openGroupContextMenu: () => {},
    openBookmarkEditor: async () => true,
    openChatPanel: () => true,
    toggleTerminal: () => true,
    openProfileMenu: () => {},
    openSplitMenu: () => {},
    applySplitMenuCommand: async () => true,
    openTabContextMenu: () => {},
    openTabSearch: () => {},
    tabTearOut: async () => ({ status: 'accepted', message: null }),
    updateSidebarLayoutReservation: () => {},
    setSidebarCollapsed: () => {},
  } satisfies NativeBrowserShellIntentEffects
  const dispatch = dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state,
    intent: {
      protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
      commandId: 'rename-command',
      sourceRevision: state.revision,
      sourceNativeRevision: state.nativeRevision,
      sourceNativeLayoutRevision: state.nativeLayoutRevision,
      shellId: state.shellId,
      action: 'group-command',
      command: 'rename-group',
      groupId: group.id,
      value: 'Renamed Worktree',
    },
  })
  let settled = false
  void dispatch.finally(() => { settled = true })
  await Promise.resolve()
  assert.equal(settled, false)

  resolveRename({
    status: 'completed',
    value: { acceptedRevision: 21, acceptedLayoutRevision: 8 },
  })
  assert.deepEqual(await dispatch, {
    status: 'accepted',
    acceptedRevision: 21,
    acceptedLayoutRevision: 8,
    message: null,
  })
})

test('native unpin preserves pinned-group semantics', async () => {
  const base = nativeShellTestState()
  const tabs = base.tabs.map((tab) => tab.tabId === 2 ? { ...tab, pinned: true } : tab)
  const group = { ...base.group, managed: false, tabIds: [2] }
  const calls: string[] = []
  const actions = {
    tabs,
    tabGroups: [group],
    tabSlots: [],
    ungroupTab: (tabId: number) => { calls.push(`ungroup:${tabId}`) },
    setTabPinned: (tabId: number, pinned: boolean) => {
      calls.push(`pin:${tabId}:${pinned}`)
    },
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    addProject: async () => ({ status: 'completed', value: undefined }),
    clearTabs: () => null,
    createWorktreeInSection: async () => ({ status: 'completed', value: undefined }),
    focusAddress: () => {},
    hoverTab: () => {},
    leaveTab: () => {},
    openGroupContextMenu: () => {},
    openBookmarkEditor: async () => true,
    openChatPanel: () => true,
    toggleTerminal: () => true,
    openProfileMenu: () => {},
    openSplitMenu: () => {},
    applySplitMenuCommand: async () => true,
    openTabContextMenu: () => {},
    openTabSearch: () => {},
    tabTearOut: async () => ({ status: 'accepted', message: null }),
    updateSidebarLayoutReservation: () => {},
    setSidebarCollapsed: () => {},
  } satisfies NativeBrowserShellIntentEffects

  const result = await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: { ...base.state, tabs, tabGroups: [group] },
    intent: {
      protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
      commandId: 'unpin-command',
      sourceRevision: base.state.revision,
      sourceNativeRevision: base.state.nativeRevision,
      sourceNativeLayoutRevision: base.state.nativeLayoutRevision,
      shellId: base.state.shellId,
      action: 'tab-command',
      command: 'unpin',
      tabId: 2,
    },
  })

  assert.equal(result.status, 'accepted')
  assert.deepEqual(calls, ['ungroup:2', 'pin:2:false'])
})

test('native clear-tabs acknowledgement waits for one revision-fenced batch', async () => {
  const { state, tabs } = nativeShellTestState()
  let resolveClearTabs: ((result: {
    acceptedRevision: number
    acceptedLayoutRevision: number
  } | null) => void) | null = null
  const calls: number[] = []
  const clearTabsResult = new Promise<{
    acceptedRevision: number
    acceptedLayoutRevision: number
  } | null>((resolve) => {
    resolveClearTabs = resolve
  })
  const actions = {
    tabs,
    tabGroups: [],
    tabSlots: [],
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    addProject: async () => ({ status: 'completed', value: undefined }),
    clearTabs: (sourceNativeRevision: number) => {
      calls.push(sourceNativeRevision)
      return clearTabsResult
    },
    createWorktreeInSection: async () => ({ status: 'completed', value: undefined }),
    focusAddress: () => {},
    hoverTab: () => {},
    leaveTab: () => {},
    openGroupContextMenu: () => {},
    openBookmarkEditor: async () => true,
    openChatPanel: () => true,
    toggleTerminal: () => true,
    openProfileMenu: () => {},
    openSplitMenu: () => {},
    applySplitMenuCommand: async () => true,
    openTabContextMenu: () => {},
    openTabSearch: () => {},
    tabTearOut: async () => ({ status: 'accepted', message: null }),
    updateSidebarLayoutReservation: () => {},
    setSidebarCollapsed: () => {},
  } satisfies NativeBrowserShellIntentEffects
  let settled = false
  const result = dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state,
    intent: {
      protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
      commandId: 'clear-tabs-command',
      sourceRevision: state.revision,
      sourceNativeRevision: state.nativeRevision,
      sourceNativeLayoutRevision: state.nativeLayoutRevision,
      shellId: state.shellId,
      action: 'clear-tabs',
    },
  }).then((outcome) => {
    settled = true
    return outcome
  })

  await Promise.resolve()
  assert.equal(settled, false)
  assert.deepEqual(calls, [state.nativeRevision])
  resolveClearTabs?.({
    acceptedRevision: state.nativeRevision + 1,
    acceptedLayoutRevision: state.nativeLayoutRevision,
  })
  assert.deepEqual(await result, {
    status: 'accepted',
    acceptedRevision: state.nativeRevision + 1,
    acceptedLayoutRevision: state.nativeLayoutRevision,
    message: null,
  })
})

test('native navigation chrome routes active-tab commands through renderer services', async () => {
  const { state, tabs } = nativeShellTestState()
  const calls: string[] = []
  const actions = {
    tabs,
    tabGroups: [],
    tabSlots: [],
    goBack: ({ tabId }: { tabId?: number | null } = {}) => calls.push(`back:${tabId}`),
    goForward: ({ tabId }: { tabId?: number | null } = {}) => calls.push(`forward:${tabId}`),
    reload: ({ tabId }: { tabId?: number | null } = {}) => calls.push(`reload:${tabId}`),
    setActiveTab: async (tabId: number, options?: { focusedCellId?: string }) => {
      calls.push(`activate:${tabId}:${options?.focusedCellId ?? ''}`)
    },
    focusSplitCell: async (cellId: string) => calls.push(`focus-cell:${cellId}`),
    closeSplitCell: async (cellId: string) => {
      calls.push(`close-split:${cellId}`)
      return true
    },
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    addProject: async () => ({ status: 'completed', value: undefined }),
    clearTabs: () => null,
    createWorktreeInSection: async () => ({ status: 'completed', value: undefined }),
    focusAddress: (tabId) => calls.push(`focus-address:${tabId}`),
    hoverTab: () => {},
    leaveTab: () => {},
    openGroupContextMenu: () => {},
    openBookmarkEditor: async (intent) => {
      calls.push(`open-bookmark:${intent.tabId}:${intent.anchorRect.x}`)
      return true
    },
    openChatPanel: (intent) => {
      calls.push(`open-chat:${intent.tabId}`)
      return true
    },
    toggleTerminal: (intent) => {
      calls.push(`toggle-terminal:${intent.tabId}:${intent.focusIfOpen === true}`)
      return true
    },
    openProjectGitDiff: async (intent) => {
      calls.push(`open-diff:${intent.tabId}`)
      return true
    },
    installPwa: async (intent) => {
      calls.push(`install-pwa:${intent.tabId}`)
      return true
    },
    openProfileMenu: () => {},
    openSplitMenu: () => {},
    applySplitMenuCommand: async () => true,
    openTabContextMenu: () => {},
    openTabSearch: () => {},
    tabTearOut: async () => ({ status: 'accepted', message: null }),
    updateSidebarLayoutReservation: () => {},
    setSidebarCollapsed: (collapsed) => calls.push(`sidebar-collapsed:${collapsed}`),
  } satisfies NativeBrowserShellIntentEffects
  const navigableState = {
    ...state,
    tabs: state.tabs.map((tab) => tab.tabId === state.activeTabId
      ? { ...tab, canGoBack: true, canGoForward: true }
      : tab),
  }
  const envelope = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    sourceRevision: state.revision,
    sourceNativeRevision: state.nativeRevision,
    sourceNativeLayoutRevision: state.nativeLayoutRevision,
    shellId: state.shellId,
  } as const

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: navigableState,
    intent: {
      ...envelope,
      commandId: 'native-navigation-sidebar',
      action: 'set-sidebar-collapsed',
      collapsed: true,
    },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  const terminalState = {
    ...navigableState,
    singlePaneLayout: {
      ...navigableState.singlePaneLayout,
      enabled: true,
      targetWebContentsId: 2,
      terminalActionVisible: true,
      terminalActionEnabled: true,
    },
  }
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: terminalState,
    intent: {
      ...envelope,
      commandId: 'native-navigation-terminal',
      action: 'toggle-terminal',
      tabId: 2,
      cellId: null,
      focusIfOpen: true,
    },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  const diffState = {
    ...navigableState,
    singlePaneLayout: {
      ...navigableState.singlePaneLayout,
      enabled: true,
      targetWebContentsId: 2,
      diffActionVisible: true,
      diffActionEnabled: true,
    },
  }
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: diffState,
    intent: {
      ...envelope,
      commandId: 'native-navigation-diff',
      action: 'open-project-git-diff',
      tabId: 2,
      cellId: null,
    },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  const pwaState = {
    ...navigableState,
    singlePaneLayout: {
      ...navigableState.singlePaneLayout,
      enabled: true,
      targetWebContentsId: 2,
      pwaInstallActionVisible: true,
      pwaInstallActionEnabled: true,
      pwaInstallAppName: 'Radius Test App',
    },
  }
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: pwaState,
    intent: {
      ...envelope,
      commandId: 'native-navigation-install-pwa',
      action: 'install-pwa',
      tabId: 2,
      cellId: null,
    },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })

  for (const [index, action] of [
    'navigate-back',
    'navigate-forward',
    'reload-active-tab',
  ].entries()) {
    assert.deepEqual(await dispatchNativeBrowserShellIntent({
      actions,
      effects,
      state: navigableState,
      intent: {
        ...envelope,
        commandId: `native-navigation-${index}`,
        action,
        tabId: 2,
      } as NativeBrowserShellIntent,
    }), {
      status: 'accepted',
      acceptedRevision: null,
      acceptedLayoutRevision: null,
      message: null,
    })

    assert.deepEqual(await dispatchNativeBrowserShellIntent({
      actions,
      effects,
      state: navigableState,
      intent: {
        ...envelope,
        commandId: `native-navigation-stale-${index}`,
        action,
        tabId: 3,
      } as NativeBrowserShellIntent,
    }), {
      status: 'rejected',
      acceptedRevision: null,
      acceptedLayoutRevision: null,
      message: 'The requested tab is no longer the active native toolbar target.',
    })
  }
  const focusedToolbar = navigableState.splitPaneToolbars[0]!
  const inactiveToolbar = {
    ...focusedToolbar,
    cellId: 'cell-3',
    tabId: 3,
    addressBarPresentation: {
      ...focusedToolbar.addressBarPresentation,
      tabId: 3,
      url: 'https://example.com/other',
    },
    chatActionVisible: false,
    chatActionEnabled: false,
    splitActionVisible: false,
    splitActionEnabled: false,
    closeSplitVisible: true,
    closeSplitEnabled: true,
  }
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: {
      ...navigableState,
      splitPaneToolbars: [focusedToolbar, inactiveToolbar],
    },
    intent: {
      ...envelope,
      commandId: 'native-navigation-inactive-reload',
      action: 'reload-active-tab',
      tabId: 3,
    },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: {
      ...navigableState,
      splitPaneToolbars: [focusedToolbar, inactiveToolbar],
    },
    intent: {
      ...envelope,
      commandId: 'native-navigation-inactive-focus-address',
      action: 'focus-address',
      tabId: 3,
    },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: navigableState,
    intent: {
      ...envelope,
      commandId: 'native-close-focused-split',
      action: 'close-split-cell',
      tabId: 2,
      cellId: 'cell-2',
    },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: {
      ...navigableState,
      splitPaneToolbars: [focusedToolbar, inactiveToolbar],
    },
    intent: {
      ...envelope,
      commandId: 'native-close-inactive-split',
      action: 'close-split-cell',
      tabId: 3,
      cellId: 'cell-3',
    },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: navigableState,
    intent: {
      ...envelope,
      commandId: 'native-close-stale-split',
      action: 'close-split-cell',
      tabId: 3,
      cellId: 'cell-3',
    },
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The native close-split action is not available.',
  })
  const omniboxState = {
    ...navigableState,
    splitPaneToolbars: [],
    singlePaneLayout: {
      ...navigableState.singlePaneLayout,
      enabled: true,
      targetWebContentsId: 2,
    },
  }
  assert.equal((await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: omniboxState,
    intent: {
      ...envelope,
      commandId: 'native-navigation-focus-address',
      action: 'focus-address',
      tabId: 2,
    },
  })).status, 'accepted')
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: omniboxState,
    intent: {
      ...envelope,
      commandId: 'native-navigation-focus-address-stale',
      action: 'focus-address',
      tabId: 3,
    },
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The requested tab does not own the native omnibox.',
  })
  const chatState = {
    ...navigableState,
    singlePaneLayout: {
      ...navigableState.singlePaneLayout,
      enabled: true,
      targetWebContentsId: 2,
      chatActionVisible: true,
    },
  }
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: chatState,
    intent: {
      ...envelope,
      commandId: 'native-navigation-chat',
      action: 'open-chat-panel',
      tabId: 2,
      cellId: null,
    },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: chatState,
    intent: {
      ...envelope,
      commandId: 'native-navigation-chat-stale',
      action: 'open-chat-panel',
      tabId: 3,
      cellId: null,
    },
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The native chat action is not available.',
  })
  const focusedChatToolbar = navigableState.splitPaneToolbars[0]
    ? {
        ...navigableState.splitPaneToolbars[0],
        chatActionVisible: true,
        chatActionEnabled: true,
      }
    : null
  const focusedChatState = {
    ...navigableState,
    singlePaneLayout: {
      ...navigableState.singlePaneLayout,
      enabled: false,
      targetWebContentsId: null,
    },
    splitPaneToolbars: focusedChatToolbar ? [focusedChatToolbar] : [],
  }
  assert.equal((await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: focusedChatState,
    intent: {
      ...envelope,
      commandId: 'native-navigation-focused-chat',
      action: 'open-chat-panel',
      tabId: 2,
      cellId: focusedChatToolbar?.cellId ?? null,
    },
  })).status, 'accepted')
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: (() => {
      const toolbar = focusedChatState.splitPaneToolbars[0]
        ? { ...focusedChatState.splitPaneToolbars[0], chatActionEnabled: false }
        : null
      return {
        ...focusedChatState,
        splitPaneToolbars: toolbar ? [toolbar] : [],
      }
    })(),
    intent: {
      ...envelope,
      commandId: 'native-navigation-focused-chat-disabled',
      action: 'open-chat-panel',
      tabId: 2,
      cellId: focusedChatToolbar?.cellId ?? null,
    },
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The native chat action is not available.',
  })
  const bookmarkState = {
    ...navigableState,
    singlePaneLayout: {
      ...navigableState.singlePaneLayout,
      enabled: true,
      targetWebContentsId: 2,
      bookmarkActionVisible: true,
      bookmarkActionEnabled: true,
    },
  }
  const bookmarkIntent = {
    ...envelope,
    commandId: 'native-navigation-bookmark',
    action: 'open-bookmark-editor' as const,
    tabId: 2,
    cellId: null,
    anchorRect: { x: 948, y: 12, width: 24, height: 24 },
  }
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: bookmarkState,
    intent: bookmarkIntent,
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: {
      ...bookmarkState,
      singlePaneLayout: {
        ...bookmarkState.singlePaneLayout,
        bookmarkActionEnabled: false,
      },
    },
    intent: { ...bookmarkIntent, commandId: 'native-navigation-bookmark-disabled' },
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The native bookmark action is not available.',
  })
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: bookmarkState,
    intent: {
      ...bookmarkIntent,
      commandId: 'native-navigation-bookmark-stale',
      tabId: 3,
    },
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The native bookmark action is not available.',
  })
  assert.deepEqual(
    calls,
    [
      'sidebar-collapsed:true',
      'toggle-terminal:2:true',
      'open-diff:2',
      'install-pwa:2',
      'back:2',
      'forward:2',
      'reload:2',
      'activate:3:cell-3',
      'focus-cell:cell-3',
      'reload:3',
      'activate:3:cell-3',
      'focus-cell:cell-3',
      'focus-address:3',
      'close-split:cell-2',
      'close-split:cell-3',
      'focus-address:2',
      'open-chat:2',
      'open-chat:2',
      'open-bookmark:2:948',
    ],
  )
})

test('inactive final split-pane native Chat focuses its exact pane before opening', async () => {
  const { state, tabs } = nativeShellTestState()
  const leadingToolbar = {
    ...state.splitPaneToolbars[0]!,
    chatActionVisible: false,
    chatActionEnabled: false,
  }
  const finalToolbar = {
    ...leadingToolbar,
    presentationRevision: leadingToolbar.presentationRevision + 1,
    cellId: 'cell-3',
    tabId: 3,
    addressBarPresentation: {
      ...leadingToolbar.addressBarPresentation,
      tabId: 3,
      url: 'https://example.com/final',
    },
    chatActionVisible: true,
    chatActionEnabled: true,
  }
  const splitState = {
    ...state,
    activeTabId: 2,
    splitPaneToolbars: [leadingToolbar, finalToolbar],
    splitLayout: {
      ...state.splitLayout,
      focusedCellId: 'cell-2',
    },
  }
  const calls: string[] = []
  const actions = {
    tabs,
    tabGroups: [],
    tabSlots: [],
    setActiveTab: async (tabId: number, options?: { focusedCellId?: string }) => {
      calls.push(`activate:${tabId}:${options?.focusedCellId ?? ''}`)
    },
    focusSplitCell: async (cellId: string) => {
      calls.push(`focus:${cellId}`)
    },
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    openChatPanel: (intent: Extract<NativeBrowserShellIntent, { action: 'open-chat-panel' }>) => {
      calls.push(`open-chat:${intent.tabId}:${intent.cellId ?? ''}`)
      return true
    },
  } as unknown as NativeBrowserShellIntentEffects
  const envelope = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    sourceRevision: splitState.revision,
    sourceNativeRevision: splitState.nativeRevision,
    sourceNativeLayoutRevision: splitState.nativeLayoutRevision,
    shellId: splitState.shellId,
  } as const

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: splitState,
    intent: {
      ...envelope,
      commandId: 'inactive-final-chat',
      action: 'open-chat-panel',
      tabId: 3,
      cellId: 'cell-3',
    },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(calls, [
    'activate:3:cell-3',
    'focus:cell-3',
    'open-chat:3:cell-3',
  ])

  calls.length = 0
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: splitState,
    intent: {
      ...envelope,
      commandId: 'stale-inactive-final-chat',
      action: 'open-chat-panel',
      tabId: 3,
      cellId: 'cell-missing',
    },
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The native chat action is not available.',
  })
  assert.deepEqual(calls, [])
})

test('native split control is identity-fenced for single and every ready split pane', async () => {
  const { state, tabs } = nativeShellTestState()
  const calls: string[] = []
  const singlePaneState = {
    ...state,
    splitPaneToolbars: [],
    splitLayout: {
      slots: [{
        id: 'slot-2',
        root: { kind: 'leaf' as const, id: 'cell-2', tabId: 2 },
      }],
      activeSlotId: 'slot-2',
      focusedCellId: 'cell-2',
    },
  }
  const actions = {
    tabs,
    tabGroups: [],
    tabSlots: [{
      slotId: 'slot-2',
      root: singlePaneState.splitLayout.slots[0]!.root,
      leaves: [{ kind: 'leaf' as const, id: 'cell-2', tabId: 2 }],
      active: true,
      split: false,
    }],
    setActiveTab: async (tabId: number, options?: { focusedCellId?: string }) => {
      calls.push(`activate:${tabId}:${options?.focusedCellId ?? ''}`)
    },
    focusSplitCell: async (cellId: string) => {
      calls.push(`focus-cell:${cellId}`)
    },
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    addProject: async () => ({ status: 'completed', value: undefined }),
    clearTabs: () => null,
    createWorktreeInSection: async () => ({ status: 'completed', value: undefined }),
    focusAddress: () => {},
    hoverTab: () => {},
    leaveTab: () => {},
    openGroupContextMenu: () => {},
    openBookmarkEditor: async () => true,
    openChatPanel: () => true,
    toggleTerminal: () => true,
    openProfileMenu: () => {},
    openSplitMenu: async (intent) => {
      calls.push(`split-menu:${intent.tabId}:${intent.cellId ?? 'single'}`)
    },
    applySplitMenuCommand: async () => true,
    openTabContextMenu: () => {},
    openTabSearch: () => {},
    tabTearOut: async () => ({ status: 'accepted', message: null }),
    updateSidebarLayoutReservation: () => {},
    setSidebarCollapsed: () => {},
  } satisfies NativeBrowserShellIntentEffects
  const intent = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: 'native-split-menu',
    sourceRevision: singlePaneState.revision,
    sourceNativeRevision: singlePaneState.nativeRevision,
    sourceNativeLayoutRevision: singlePaneState.nativeLayoutRevision,
    shellId: singlePaneState.shellId,
    action: 'open-split-menu',
    tabId: 2,
    cellId: null,
    anchorRect: { x: 948, y: 12, width: 24, height: 24 },
  } as const

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent,
    state: singlePaneState,
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(calls, ['split-menu:2:single'])

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent: { ...intent, commandId: 'native-split-disabled' },
    state: { ...singlePaneState, nativeSplitControlEnabled: false },
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The native split control is not enabled.',
  })

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent: { ...intent, commandId: 'native-split-focused', cellId: 'cell-2' },
    state,
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(calls, ['split-menu:2:single', 'split-menu:2:cell-2'])

  const focusedToolbar = state.splitPaneToolbars[0]!
  const inactiveToolbar = {
    ...focusedToolbar,
    cellId: 'cell-3',
    tabId: 3,
    addressBarPresentation: {
      ...focusedToolbar.addressBarPresentation,
      tabId: 3,
      url: 'https://example.com/other',
    },
  }
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent: {
      ...intent,
      commandId: 'native-split-inactive',
      tabId: 3,
      cellId: 'cell-3',
    },
    state: {
      ...state,
      splitPaneToolbars: [focusedToolbar, inactiveToolbar],
    },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(calls, [
    'split-menu:2:single',
    'split-menu:2:cell-2',
    'activate:3:cell-3',
    'focus-cell:cell-3',
    'split-menu:3:cell-3',
  ])

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent: {
      ...intent,
      commandId: 'native-split-stale-cell',
      tabId: 3,
      cellId: 'missing-cell',
    },
    state: {
      ...state,
      splitPaneToolbars: [focusedToolbar, inactiveToolbar],
    },
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The native split action is not available.',
  })

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent: { ...intent, commandId: 'native-split-focused-disabled' },
    state: (() => {
      const toolbar = state.splitPaneToolbars[0]
        ? { ...state.splitPaneToolbars[0], splitActionEnabled: false }
        : null
      return {
        ...state,
        splitPaneToolbars: toolbar ? [toolbar] : [],
      }
    })(),
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The native split action is not available.',
  })
})

test('AppKit split menu commands are revision-fenced before the renderer mutation service runs', async () => {
  const { state, tabs } = nativeShellTestState()
  const calls: string[] = []
  const actions = { tabs } as unknown as NativeBrowserShellCommandActions
  const effects = {
    applySplitMenuCommand: async (intent: Extract<
      NativeBrowserShellIntent,
      { action: 'split-menu-command' }
    >) => {
      calls.push(`${intent.command}:${intent.tabId}:${intent.cellId}:${intent.targetTabId}`)
      return true
    },
  } as unknown as NativeBrowserShellIntentEffects
  const intent = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: 'native-split-menu-command',
    sourceRevision: state.revision,
    sourceNativeRevision: state.nativeRevision,
    sourceNativeLayoutRevision: state.nativeLayoutRevision,
    shellId: state.shellId,
    action: 'split-menu-command',
    tabId: 2,
    cellId: 'cell-2',
    command: 'select',
    targetTabId: 1,
  } as const

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent,
    state,
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(calls, ['select:2:cell-2:1'])

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent: { ...intent, commandId: 'native-split-menu-stale', sourceNativeRevision: 12 },
    state,
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The native split menu command is stale.',
  })
  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent: { ...intent, commandId: 'native-split-menu-member', targetTabId: 3 },
    state,
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The selected split target is no longer available.',
  })
  assert.deepEqual(calls, ['select:2:cell-2:1'])
})

test('native bookmark control is identity-fenced for every ready split pane', async () => {
  const { state, tabs } = nativeShellTestState()
  const focusedToolbar = state.splitPaneToolbars[0]!
  const inactiveToolbar = {
    ...focusedToolbar,
    cellId: 'cell-3',
    tabId: 3,
    addressBarPresentation: {
      ...focusedToolbar.addressBarPresentation,
      tabId: 3,
      url: 'https://example.com/other',
    },
    bookmarkActionVisible: true,
    bookmarkActionEnabled: true,
    bookmarkActionBookmarked: false,
  }
  const calls: string[] = []
  const actions = {
    tabs,
    tabGroups: [],
    tabSlots: [],
    setActiveTab: async (tabId: number, options?: { focusedCellId?: string }) => {
      calls.push(`activate:${tabId}:${options?.focusedCellId ?? ''}`)
    },
    focusSplitCell: async (cellId: string) => {
      calls.push(`focus-cell:${cellId}`)
    },
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    openBookmarkEditor: async (
      intent: Extract<NativeBrowserShellIntent, { action: 'open-bookmark-editor' }>,
    ) => {
      calls.push(`bookmark:${intent.tabId}:${intent.cellId ?? 'single'}`)
      return true
    },
  } as unknown as NativeBrowserShellIntentEffects
  const intent = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: 'native-bookmark-inactive',
    sourceRevision: state.revision,
    sourceNativeRevision: state.nativeRevision,
    sourceNativeLayoutRevision: state.nativeLayoutRevision,
    shellId: state.shellId,
    action: 'open-bookmark-editor',
    tabId: 3,
    cellId: 'cell-3',
    anchorRect: { x: 1, y: 2, width: 24, height: 24 },
  } as const

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent,
    state: { ...state, splitPaneToolbars: [focusedToolbar, inactiveToolbar] },
  }), {
    status: 'accepted',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: null,
  })
  assert.deepEqual(calls, [
    'activate:3:cell-3',
    'focus-cell:cell-3',
    'bookmark:3:cell-3',
  ])

  assert.deepEqual(await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent: { ...intent, commandId: 'native-bookmark-stale', cellId: 'missing-cell' },
    state: { ...state, splitPaneToolbars: [focusedToolbar, inactiveToolbar] },
  }), {
    status: 'rejected',
    acceptedRevision: null,
    acceptedLayoutRevision: null,
    message: 'The native bookmark action is not available.',
  })
})

test('native PWA control is identity-fenced for every ready split pane', async () => {
  const { state, tabs } = nativeShellTestState()
  const focusedToolbar = state.splitPaneToolbars[0]!
  const inactiveToolbar = {
    ...focusedToolbar,
    cellId: 'cell-3',
    tabId: 3,
    addressBarPresentation: {
      ...focusedToolbar.addressBarPresentation,
      tabId: 3,
      url: 'https://installable.example.test/',
    },
    pwaInstallActionVisible: true,
    pwaInstallActionEnabled: true,
    pwaInstallAppName: 'Inactive App',
  }
  const calls: string[] = []
  const actions = {
    tabs,
    tabGroups: [],
    tabSlots: [],
    setActiveTab: async (tabId: number, options?: { focusedCellId?: string }) => {
      calls.push(`activate:${tabId}:${options?.focusedCellId ?? ''}`)
    },
    focusSplitCell: async (cellId: string) => {
      calls.push(`focus-cell:${cellId}`)
    },
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    installPwa: async (
      intent: Extract<NativeBrowserShellIntent, { action: 'install-pwa' }>,
    ) => {
      calls.push(`pwa:${intent.tabId}:${intent.cellId ?? 'single'}`)
      return true
    },
  } as unknown as NativeBrowserShellIntentEffects
  const intent = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: 'native-pwa-inactive',
    sourceRevision: state.revision,
    sourceNativeRevision: state.nativeRevision,
    sourceNativeLayoutRevision: state.nativeLayoutRevision,
    shellId: state.shellId,
    action: 'install-pwa',
    tabId: 3,
    cellId: 'cell-3',
  } as const
  const splitState = { ...state, splitPaneToolbars: [focusedToolbar, inactiveToolbar] }

  assert.equal((await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent,
    state: splitState,
  })).status, 'accepted')
  assert.deepEqual(calls, [
    'activate:3:cell-3',
    'focus-cell:cell-3',
    'pwa:3:cell-3',
  ])

  assert.equal((await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent: { ...intent, commandId: 'native-pwa-stale', cellId: 'missing-cell' },
    state: splitState,
  })).status, 'rejected')
})

test('native extension actions are identity-fenced for every ready split pane', async () => {
  const { state, tabs } = nativeShellTestState()
  const focusedToolbar = state.splitPaneToolbars[0]!
  const inactiveToolbar = {
    ...focusedToolbar,
    cellId: 'cell-3',
    tabId: 3,
    addressBarPresentation: {
      ...focusedToolbar.addressBarPresentation,
      tabId: 3,
      url: 'https://extension.example.test/',
    },
    extensionToolbarVisible: true,
    extensionActions: [{
      extensionId: 'extension-inactive',
      extensionName: 'Inactive extension',
      title: 'Inactive extension',
      enabled: true,
      toolbarOrder: 0,
      badgeText: '',
      badgeBackgroundColor: [0, 0, 0, 0] as [number, number, number, number],
      badgeTextColor: [255, 255, 255, 255] as [number, number, number, number],
      hasPopup: true,
      popupOpen: false,
      iconUrl: '',
    }],
  }
  const calls: string[] = []
  const actions = {
    tabs,
    tabGroups: [],
    tabSlots: [],
    setActiveTab: async (tabId: number, options?: { focusedCellId?: string }) => {
      calls.push(`activate:${tabId}:${options?.focusedCellId ?? ''}`)
    },
    focusSplitCell: async (cellId: string) => {
      calls.push(`focus-cell:${cellId}`)
    },
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    executeExtensionAction: async (
      intent: Extract<NativeBrowserShellIntent, { action: 'execute-extension-action' }>,
    ) => {
      calls.push(`extension:${intent.tabId}:${intent.cellId}:${intent.extensionId}`)
      return true
    },
  } as unknown as NativeBrowserShellIntentEffects
  const intent = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: 'native-extension-inactive',
    sourceRevision: state.revision,
    sourceNativeRevision: state.nativeRevision,
    sourceNativeLayoutRevision: state.nativeLayoutRevision,
    shellId: state.shellId,
    action: 'execute-extension-action',
    tabId: 3,
    cellId: 'cell-3',
    extensionId: 'extension-inactive',
    anchorRect: { x: 1, y: 2, width: 28, height: 28 },
  } as const
  const splitState = { ...state, splitPaneToolbars: [focusedToolbar, inactiveToolbar] }

  assert.equal((await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent,
    state: splitState,
  })).status, 'accepted')
  assert.deepEqual(calls, [
    'activate:3:cell-3',
    'focus-cell:cell-3',
    'extension:3:cell-3:extension-inactive',
  ])

  assert.equal((await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent: { ...intent, commandId: 'native-extension-stale', cellId: 'missing-cell' },
    state: splitState,
  })).status, 'rejected')
})

test('native terminal actions are identity-fenced for every ready split pane', async () => {
  const { state, tabs } = nativeShellTestState()
  const focusedToolbar = state.splitPaneToolbars[0]!
  const inactiveToolbar = {
    ...focusedToolbar,
    cellId: 'cell-3',
    tabId: 3,
    addressBarPresentation: {
      ...focusedToolbar.addressBarPresentation,
      tabId: 3,
      url: 'radius://chat/?id=inactive-terminal',
    },
    terminalActionVisible: true,
    terminalActionEnabled: true,
  }
  const calls: string[] = []
  const actions = {
    tabs,
    tabGroups: [],
    tabSlots: [],
    setActiveTab: async (tabId: number, options?: { focusedCellId?: string }) => {
      calls.push(`activate:${tabId}:${options?.focusedCellId ?? ''}`)
    },
    focusSplitCell: async (cellId: string) => {
      calls.push(`focus-cell:${cellId}`)
    },
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    toggleTerminal: (
      intent: Extract<NativeBrowserShellIntent, { action: 'toggle-terminal' }>,
    ) => {
      calls.push(`terminal:${intent.tabId}:${intent.cellId}`)
      return true
    },
  } as unknown as NativeBrowserShellIntentEffects
  const intent = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: 'native-terminal-inactive',
    sourceRevision: state.revision,
    sourceNativeRevision: state.nativeRevision,
    sourceNativeLayoutRevision: state.nativeLayoutRevision,
    shellId: state.shellId,
    action: 'toggle-terminal',
    tabId: 3,
    cellId: 'cell-3',
    focusIfOpen: true,
  } as const
  const splitState = { ...state, splitPaneToolbars: [focusedToolbar, inactiveToolbar] }

  assert.equal((await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent,
    state: splitState,
  })).status, 'accepted')
  assert.deepEqual(calls, [
    'activate:3:cell-3',
    'focus-cell:cell-3',
    'terminal:3:cell-3',
  ])

  assert.equal((await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent: { ...intent, commandId: 'native-terminal-stale', cellId: 'missing-cell' },
    state: splitState,
  })).status, 'rejected')
})

test('native site and permission controls focus and target the exact split pane', async () => {
  const { state, tabs } = nativeShellTestState()
  const focusedToolbar = state.splitPaneToolbars[0]!
  const inactiveToolbar = {
    ...focusedToolbar,
    cellId: 'cell-3',
    tabId: 3,
    addressBarPresentation: {
      ...focusedToolbar.addressBarPresentation,
      tabId: 3,
      url: 'https://inactive.example.test/',
    },
    permissionPromptHost: 'inactive.example.test',
    permissionPromptId: 'permission-inactive',
    permissionPromptKind: 'camera',
    siteMenuVisible: true,
    siteActionEnabled: true,
    siteActionMenuOpen: false,
  }
  const calls: string[] = []
  const actions = {
    tabs,
    tabGroups: [],
    tabSlots: [],
    setActiveTab: async (tabId: number, options?: { focusedCellId?: string }) => {
      calls.push(`activate:${tabId}:${options?.focusedCellId ?? ''}`)
    },
    focusSplitCell: async (cellId: string) => {
      calls.push(`focus-cell:${cellId}`)
    },
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    openPermissionPrompt: async (
      intent: Extract<NativeBrowserShellIntent, { action: 'open-permission-prompt' }>,
    ) => {
      calls.push(`permission:${intent.tabId}:${intent.cellId}:${intent.promptId}`)
      return true
    },
    openSiteMenu: async (
      intent: Extract<NativeBrowserShellIntent, { action: 'open-site-menu' }>,
    ) => {
      calls.push(`site:${intent.tabId}:${intent.cellId}`)
      return true
    },
  } as unknown as NativeBrowserShellIntentEffects
  const splitState = {
    ...state,
    splitPaneToolbars: [focusedToolbar, inactiveToolbar],
  }
  const envelope = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    sourceRevision: state.revision,
    sourceNativeRevision: state.nativeRevision,
    sourceNativeLayoutRevision: state.nativeLayoutRevision,
    shellId: state.shellId,
  } as const

  assert.equal((await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: splitState,
    intent: {
      ...envelope,
      commandId: 'inactive-site',
      action: 'open-site-menu',
      tabId: 3,
      cellId: 'cell-3',
      anchorRect: { x: 1, y: 2, width: 24, height: 24 },
    },
  })).status, 'accepted')
  assert.equal((await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: splitState,
    intent: {
      ...envelope,
      commandId: 'inactive-permission',
      action: 'open-permission-prompt',
      tabId: 3,
      cellId: 'cell-3',
      promptId: 'permission-inactive',
      anchorRect: { x: 1, y: 2, width: 24, height: 24 },
    },
  })).status, 'accepted')
  assert.deepEqual(calls, [
    'activate:3:cell-3',
    'focus-cell:cell-3',
    'site:3:cell-3',
    'activate:3:cell-3',
    'focus-cell:cell-3',
    'permission:3:cell-3:permission-inactive',
  ])

  assert.equal((await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    state: splitState,
    intent: {
      ...envelope,
      commandId: 'stale-site-cell',
      action: 'open-site-menu',
      tabId: 3,
      cellId: 'missing-cell',
      anchorRect: { x: 1, y: 2, width: 24, height: 24 },
    },
  })).status, 'rejected')
})

test('focused split toolbar actions target only the identity-fenced active pane', async () => {
  const { state, tabs } = nativeShellTestState()
  const calls: string[] = []
  const focusedToolbar = state.splitPaneToolbars[0]
    ? {
        ...state.splitPaneToolbars[0],
        terminalActionVisible: true,
        terminalActionEnabled: true,
        diffActionVisible: true,
        diffActionEnabled: true,
        pwaInstallActionVisible: true,
        pwaInstallActionEnabled: true,
        bookmarkActionVisible: true,
        bookmarkActionEnabled: true,
        permissionPromptId: 'permission-focused',
        siteMenuVisible: true,
        siteActionEnabled: true,
        extensionToolbarVisible: true,
        extensionActions: [{
          extensionId: 'extension-focused',
          extensionName: 'Focused extension',
          title: 'Focused extension',
          enabled: true,
          toolbarOrder: 0,
          badgeText: '',
          badgeBackgroundColor: [0, 0, 0, 0] as [number, number, number, number],
          badgeTextColor: [255, 255, 255, 255] as [number, number, number, number],
          hasPopup: false,
          popupOpen: false,
          iconUrl: '',
        }],
      }
    : null
  const focusedState = {
    ...state,
    splitPaneToolbars: focusedToolbar ? [focusedToolbar] : [],
  }
  const actions = {
    tabs,
    tabGroups: [],
    tabSlots: [],
  } as unknown as NativeBrowserShellCommandActions
  const effects = {
    focusAddress: (tabId: number) => {
      calls.push(`focus-address:${tabId}`)
    },
    toggleTerminal: (intent: Extract<NativeBrowserShellIntent, { action: 'toggle-terminal' }>) => {
      calls.push(`terminal:${intent.tabId}`)
      return true
    },
    openProjectGitDiff: async (
      intent: Extract<NativeBrowserShellIntent, { action: 'open-project-git-diff' }>,
    ) => {
      calls.push(`diff:${intent.tabId}`)
      return true
    },
    installPwa: async (intent: Extract<NativeBrowserShellIntent, { action: 'install-pwa' }>) => {
      calls.push(`pwa:${intent.tabId}`)
      return true
    },
    openBookmarkEditor: async (
      intent: Extract<NativeBrowserShellIntent, { action: 'open-bookmark-editor' }>,
    ) => {
      calls.push(`bookmark:${intent.tabId}`)
      return true
    },
    openPermissionPrompt: async (
      intent: Extract<NativeBrowserShellIntent, { action: 'open-permission-prompt' }>,
    ) => {
      calls.push(`permission:${intent.tabId}`)
      return true
    },
    openSiteMenu: async (
      intent: Extract<NativeBrowserShellIntent, { action: 'open-site-menu' }>,
    ) => {
      calls.push(`site:${intent.tabId}`)
      return true
    },
    executeExtensionAction: async (
      intent: Extract<NativeBrowserShellIntent, { action: 'execute-extension-action' }>,
    ) => {
      calls.push(`extension:${intent.tabId}:${intent.extensionId}`)
      return true
    },
    openExtensionActionContextMenu: async (
      intent: Extract<NativeBrowserShellIntent, { action: 'open-extension-action-context-menu' }>,
    ) => {
      calls.push(`extension-context:${intent.tabId}:${intent.extensionId}`)
      return true
    },
  } as unknown as NativeBrowserShellIntentEffects
  const envelope = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    sourceRevision: state.revision,
    sourceNativeRevision: state.nativeRevision,
    sourceNativeLayoutRevision: state.nativeLayoutRevision,
    shellId: state.shellId,
  } as const
  const intents: NativeBrowserShellIntent[] = [
    { ...envelope, commandId: 'focused-address', action: 'focus-address', tabId: 2 },
    {
      ...envelope,
      commandId: 'focused-terminal',
      action: 'toggle-terminal',
      tabId: 2,
      cellId: 'cell-2',
    },
    {
      ...envelope,
      commandId: 'focused-diff',
      action: 'open-project-git-diff',
      tabId: 2,
      cellId: 'cell-2',
    },
    {
      ...envelope,
      commandId: 'focused-pwa',
      action: 'install-pwa',
      tabId: 2,
      cellId: 'cell-2',
    },
    {
      ...envelope,
      commandId: 'focused-bookmark',
      action: 'open-bookmark-editor',
      tabId: 2,
      cellId: 'cell-2',
      anchorRect: { x: 1, y: 2, width: 24, height: 24 },
    },
    {
      ...envelope,
      commandId: 'focused-permission',
      action: 'open-permission-prompt',
      tabId: 2,
      cellId: 'cell-2',
      promptId: 'permission-focused',
      anchorRect: { x: 1, y: 2, width: 24, height: 24 },
    },
    {
      ...envelope,
      commandId: 'focused-site',
      action: 'open-site-menu',
      tabId: 2,
      cellId: 'cell-2',
      anchorRect: { x: 1, y: 2, width: 24, height: 24 },
    },
    {
      ...envelope,
      commandId: 'focused-extension',
      action: 'execute-extension-action',
      tabId: 2,
      cellId: 'cell-2',
      extensionId: 'extension-focused',
      anchorRect: { x: 1, y: 2, width: 28, height: 28 },
    },
    {
      ...envelope,
      commandId: 'focused-extension-context',
      action: 'open-extension-action-context-menu',
      tabId: 2,
      cellId: 'cell-2',
      extensionId: 'extension-focused',
      anchorRect: { x: 1, y: 2, width: 28, height: 28 },
      point: { x: 8, y: 12 },
    },
  ]

  for (const nativeIntent of intents) {
    assert.equal((await dispatchNativeBrowserShellIntent({
      actions,
      effects,
      intent: nativeIntent,
      state: focusedState,
    })).status, 'accepted')
  }
  assert.deepEqual(calls, [
    'focus-address:2',
    'terminal:2',
    'diff:2',
    'pwa:2',
    'bookmark:2',
    'permission:2',
    'site:2',
    'extension:2:extension-focused',
    'extension-context:2:extension-focused',
  ])

  const staleIntent = {
    ...intents[0],
    commandId: 'focused-terminal-stale',
    tabId: 3,
  } as NativeBrowserShellIntent
  assert.equal((await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent: staleIntent,
    state: focusedState,
  })).status, 'rejected')

  assert.equal((await dispatchNativeBrowserShellIntent({
    actions,
    effects,
    intent: {
      ...intents[0],
      commandId: 'focused-address-stale',
      tabId: 3,
    },
    state: focusedState,
  })).status, 'rejected')
})

test('main process scopes native shell updates and intents to the owning renderer', () => {
  const main = source('src/main/features/native-shell/native-browser-shell.ts')

  assert.match(main, /const owners = new Map<string, NativeBrowserShellOwner>\(\)/)
  assert.match(main, /existingOwner\.sender\.id !== sender\.id/)
  assert.match(main, /state\.revision < owner\.state\.revision/)
  assert.match(main, /owner\.state = state/)
  assert.match(main, /owner\.sender !== event\.sender/)
  assert.match(main, /NATIVE_BROWSER_SHELL_COMMAND_RESULT_CHANNEL/)
  assert.match(main, /bridge\.acknowledgeCommand/)
  assert.match(main, /result\.sourceRevision > owner\.state\.revision/)
  assert.match(main, /owner\.viewportGeometry\.release\(\)/)
  assert.match(main, /owner\.mainRendererGeometry\.reapplyLatest\(owner\.state\)/)
  assert.match(main, /owners\.get\(shellId\)\?\.sender !== event\.sender/)
  assert.match(main, /sender\.once\('destroyed', onDestroyed\)/)
})

test('native shell intent parser admits only known tab, group, reorder, and resize operations', () => {
  const envelope = {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: 'command-1',
    sourceRevision: 7,
    sourceNativeRevision: 5,
    sourceNativeLayoutRevision: 3,
    shellId: 'shell-1',
  } as const
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    action: 'tab-command',
    tabId: 42,
    command: 'duplicate',
  })), {
    ...envelope,
    action: 'tab-command',
    tabId: 42,
    command: 'duplicate',
  })
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-2',
    action: 'focus-split-cell',
    tabId: 42,
    cellId: 'cell-42',
  })), {
    ...envelope,
    commandId: 'command-2',
    action: 'focus-split-cell',
    tabId: 42,
    cellId: 'cell-42',
  })
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-resize-split',
    action: 'resize-split',
    sessionId: 'resize-session-1',
    sequence: 2,
    phase: 'commit',
    splitId: 'split-1',
    beforeIndex: 0,
    sizes: [0.6, 0.4],
  })), {
    ...envelope,
    commandId: 'command-resize-split',
    action: 'resize-split',
    sessionId: 'resize-session-1',
    sequence: 2,
    phase: 'commit',
    splitId: 'split-1',
    beforeIndex: 0,
    sizes: [0.6, 0.4],
  })
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-invalid-resize-split',
    action: 'resize-split',
    sessionId: 'resize-session-1',
    sequence: 2,
    phase: 'commit',
    splitId: 'split-1',
    beforeIndex: 0,
    sizes: [1, 0],
  })), null)
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-close-split',
    action: 'close-split-cell',
    tabId: 42,
    cellId: 'cell-42',
  })), {
    ...envelope,
    commandId: 'command-close-split',
    action: 'close-split-cell',
    tabId: 42,
    cellId: 'cell-42',
  })
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-3',
    action: 'open-tab-search',
    anchorRect: { x: 170, y: 9, width: 42, height: 32 },
  })), {
    ...envelope,
    commandId: 'command-3',
    action: 'open-tab-search',
    anchorRect: { x: 170, y: 9, width: 42, height: 32 },
  })
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-4',
    action: 'hover-tab',
    tabId: 42,
    anchorRect: { x: 8, y: 90, width: 210, height: 34 },
  })), {
    ...envelope,
    commandId: 'command-4',
    action: 'hover-tab',
    tabId: 42,
    anchorRect: { x: 8, y: 90, width: 210, height: 34 },
  })
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-5',
    action: 'leave-tab',
    tabId: 42,
  })), {
    ...envelope,
    commandId: 'command-5',
    action: 'leave-tab',
    tabId: 42,
  })
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-split-menu',
    action: 'open-split-menu',
    tabId: 42,
    cellId: 'cell-42',
    anchorRect: { x: 948, y: 12, width: 24, height: 24 },
  })), {
    ...envelope,
    commandId: 'command-split-menu',
    action: 'open-split-menu',
    tabId: 42,
    cellId: 'cell-42',
    anchorRect: { x: 948, y: 12, width: 24, height: 24 },
  })
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-split-menu-missing-cell',
    action: 'open-split-menu',
    tabId: 42,
    anchorRect: { x: 948, y: 12, width: 24, height: 24 },
  })), null)
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-split-menu-select',
    action: 'split-menu-command',
    tabId: 42,
    cellId: 'cell-42',
    command: 'select',
    targetTabId: 43,
  })), {
    ...envelope,
    commandId: 'command-split-menu-select',
    action: 'split-menu-command',
    tabId: 42,
    cellId: 'cell-42',
    command: 'select',
    targetTabId: 43,
  })
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-split-menu-invalid-target',
    action: 'split-menu-command',
    tabId: 42,
    cellId: 'cell-42',
    command: 'move-tab-left',
    targetTabId: 43,
  })), null)
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-bookmark-editor',
    action: 'open-bookmark-editor',
    tabId: 42,
    cellId: 'cell-42',
    anchorRect: { x: 922, y: 12, width: 24, height: 24 },
  })), {
    ...envelope,
    commandId: 'command-bookmark-editor',
    action: 'open-bookmark-editor',
    tabId: 42,
    cellId: 'cell-42',
    anchorRect: { x: 922, y: 12, width: 24, height: 24 },
  })
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-bookmark-editor-missing-cell',
    action: 'open-bookmark-editor',
    tabId: 42,
    anchorRect: { x: 922, y: 12, width: 24, height: 24 },
  })), null)
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-6',
    action: 'open-tab-context-menu',
    tabId: 42,
    groupId: 'group-1',
    anchorRect: { x: 8, y: 90, width: 210, height: 34 },
    point: { x: 30, y: 104 },
  })), {
    ...envelope,
    commandId: 'command-6',
    action: 'open-tab-context-menu',
    tabId: 42,
    groupId: 'group-1',
    anchorRect: { x: 8, y: 90, width: 210, height: 34 },
    point: { x: 30, y: 104 },
  })
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-7',
    action: 'open-group-context-menu',
    groupId: 'group-1',
    anchorRect: { x: 8, y: 90, width: 210, height: 34 },
    point: { x: 30, y: 104 },
  })), {
    ...envelope,
    commandId: 'command-7',
    action: 'open-group-context-menu',
    groupId: 'group-1',
    anchorRect: { x: 8, y: 90, width: 210, height: 34 },
    point: { x: 30, y: 104 },
  })
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-8',
    action: 'resize-sidebar',
    width: 280,
  })), {
    ...envelope,
    commandId: 'command-8',
    action: 'resize-sidebar',
    width: 280,
  })
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-9',
    action: 'reorder-tab',
    tabId: 42,
    tabIds: [42, 43],
    targetTabId: 7,
    targetGroupId: 'group-2',
    targetGroupTabIndex: 1,
    targetPinned: true,
    targetPinnedIndex: null,
    targetPosition: 'after',
    index: 3,
  })), {
    ...envelope,
    commandId: 'command-9',
    action: 'reorder-tab',
    tabId: 42,
    tabIds: [42, 43],
    targetTabId: 7,
    targetGroupId: 'group-2',
    targetGroupTabIndex: 1,
    targetPinned: true,
    targetPinnedIndex: null,
    targetPosition: 'after',
    index: 3,
  })
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-10',
    action: 'reorder-group',
    groupId: 'group-2',
    index: 4,
    targetPinned: false,
    targetSectionIndex: 1,
  })), {
    ...envelope,
    commandId: 'command-10',
    action: 'reorder-group',
    groupId: 'group-2',
    index: 4,
    targetPinned: false,
    targetSectionIndex: 1,
  })
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-11',
    action: 'tab-command',
    tabId: 42,
    command: 'delete-everything',
  })), null)
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: 'command-12',
    action: 'resize-sidebar',
    width: 9_999,
  })), null)
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION + 1,
    action: 'new-tab',
  })), null)
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({
    ...envelope,
    commandId: '',
    action: 'new-tab',
  })), null)
  for (const [index, action] of [
    'navigate-back',
    'navigate-forward',
    'reload-active-tab',
    'focus-address',
    'open-chat-panel',
  ].entries()) {
    assert.equal(parseNativeBrowserShellIntent(JSON.stringify({
      ...envelope,
      commandId: `missing-toolbar-tab-${index}`,
      action,
    })), null)
  }
})

test('native AppKit shell is backed by the Swift motion and layout library', () => {
  const packageManifest = source(
    'native/macos-native-browser-shell/src/swift/Package.swift',
  )
  const controller = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift',
  )
  const motion = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusTabMotion.swift',
  )
  const intent = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeShellIntent.swift',
  )
  const generatedProtocol = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeShellProtocol.generated.swift',
  )
  const nativeBridge = source(
    'native/macos-native-browser-shell/src/native_browser_shell_bridge.mm',
  )
  const splitMenu = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeSplitMenu.swift',
  )
  const hoverCard = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeTabHoverCard.swift',
  )
  const mainBridge = source(
    'src/main/features/native-shell/native-browser-shell-bridge.ts',
  )
  const mainHost = source(
    'src/main/features/native-shell/native-browser-shell.ts',
  )
  const splitMenuCoordinator = source('src/main/features/tabs/split-with-tab.ts')
  const hoverCardCoordinator = source('src/main/features/tabs/tab-hover-card.ts')
  const legacyHoverCard = source(
    'native/macos-tab-hover-card/src/tab_hover_card_bridge.mm',
  )
  const sidebarPreferences = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeSidebarPreferences.swift',
  )
  const renameSheet = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeRenameSheet.swift',
  )
  const nativeShellComponentPath = resolve(
    repoRoot,
    'src/renderer/features/native-shell/native-browser-shell.tsx',
  )
  const tabsSource = source(
    'src/renderer/features/native-shell/native-browser-shell-tabs-source.ts',
  )
  const tabsContext = source('src/renderer/features/tabs/context/tabs-context.tsx')
  const tabPreviewStore = source(
    'src/renderer/features/native-shell/renderer-tab-preview-store.ts',
  )

  assert.match(packageManifest, /github\.com\/b3ll\/Motion/)
  assert.match(controller, /NSVisualEffectView/)
  assert.match(controller, /RadiusSidebarSceneBuilder\.build/)
  assert.doesNotMatch(controller, /toolbarView|addressField/)
  assert.match(controller, /RadiusNativeShellIntentEnvelope/)
  assert.match(controller, /func acknowledge\(commandResult:/)
  assert.match(controller, /state\.nativeRevision < acceptedRevision/)
  assert.doesNotMatch(controller, /private func emit\(\s*action: String/)
  assert.match(intent, /"commandId": envelope\.commandId/)
  assert.match(intent, /"sourceRevision": envelope\.sourceRevision/)
  assert.match(intent, /"sourceNativeRevision": envelope\.sourceNativeRevision/)
  assert.match(intent, /"sourceNativeLayoutRevision": envelope\.sourceNativeLayoutRevision/)
  assert.match(controller, /accessibilityDisplayShouldReduceMotion/)
  assert.match(controller, /accessibilityDisplayOptionsDidChangeNotification/)
  assert.match(controller, /private var sidebarPresented: Bool/)
  assert.match(controller, /collapsedSidebarOverlayVisible \|\| tearOutTargetPreview != nil/)
  assert.match(controller, /&& !state\.contentFullscreen/)
  assert.doesNotMatch(controller, /guard !state\.sidebarCollapsed, !state\.contentFullscreen/)
  assert.match(controller, /dx: -sidebarView\.frame\.minX/)
  assert.match(controller, /sidebarView\.addSubview\(ghost/)
  assert.match(controller, /emit\(\s*\.reorderTab/)
  assert.match(controller, /emit\(\.groupCommand/)
  assert.match(generatedProtocol, /case reorderTab = "reorder-tab"/)
  assert.match(generatedProtocol, /case groupCommand = "group-command"/)
  assert.doesNotMatch(generatedProtocol, /toggleProjectsCollapsed|toggleSection = "toggle-section"/)
  assert.match(sidebarPreferences, /UserDefaults/)
  assert.match(sidebarPreferences, /func applying\(to state: RadiusNativeBrowserShellState\)/)
  assert.match(sidebarPreferences, /RadiusNativeSidebarLayoutReservationRelay/)
  assert.match(controller, /publishSidebarLayoutReservationIfNeeded/)
  assert.doesNotMatch(controller, /abs\(state\.sidebarWidth - width\)/)
  assert.match(controller, /toggleSidebarSection\(/)
  assert.doesNotMatch(controller, /emit\(\.toggleProjectsCollapsed|emit\(\.toggleSection/)
  assert.equal(existsSync(nativeShellComponentPath), false)
  assert.doesNotMatch(tabsSource, /setPopoverPreviewTabId/)
  assert.match(tabsContext, /rendererTabPreviewStore\.subscribe/)
  assert.match(tabPreviewStore, /class RendererTabPreviewStore/)
  assert.match(renameSheet, /Rename Tab Group/)
  assert.match(renameSheet, /beginSheetModal/)
  assert.match(controller, /window\.setAccessibilityChildren/)
  assert.match(controller, /accessibilityLabel\(\) -> String\? \{ "Open tabs" \}/)
  assert.match(motion, /SpringAnimation<CGRect>/)
  assert.match(motion, /animation\.velocity = velocity/)
  assert.match(nativeBridge, /RadiusNativeTabsCreate/)
  assert.match(nativeBridge, /RadiusNativeTabsAcknowledgeCommand/)
  assert.match(nativeBridge, /RadiusNativeTabsUpdateTearOutTarget/)
  assert.match(nativeBridge, /updateNativeBrowserShellTearOutTarget/)
  assert.match(nativeBridge, /RadiusNativeTabsOpenTabSearch/)
  assert.match(nativeBridge, /openNativeBrowserShellTabSearch/)
  assert.match(nativeBridge, /RadiusNativeTabsRequestSidebarToggle/)
  assert.match(nativeBridge, /requestNativeBrowserShellSidebarToggle/)
  assert.match(nativeBridge, /RadiusNativeTabsPerformTabDragForTest/)
  assert.match(nativeBridge, /performNativeBrowserShellTabDragForTest/)
  assert.match(nativeBridge, /RadiusNativeTabsPerformTabKeyPressForTest/)
  assert.match(nativeBridge, /performNativeBrowserShellTabKeyPressForTest/)
  assert.match(controller, /RadiusNativeTabKeyboardInteraction\.activates/)
  assert.doesNotMatch(nativeBridge, /ShowCollapsedSidebarOverlay/)
  assert.doesNotMatch(nativeBridge, /HideCollapsedSidebarOverlay/)
  assert.match(mainHost, /openNativeBrowserShellTabSearch/)
  assert.doesNotMatch(mainHost, /owner\.state\.sidebarCollapsed && !allowCollapsedSidebarReveal/)
  assert.match(controller, /func openTabSearchFromShortcut\(allowCollapsedSidebarReveal:/)
  assert.match(controller, /func requestSidebarToggleFromShortcut\(\) -> Bool/)
  assert.match(controller, /emit\(\.setSidebarCollapsed\(collapsed: collapsed\)\)/)
  assert.match(controller, /func hideCollapsedSidebarOverlay\(\)/)
  assert.doesNotMatch(nativeBridge, /showNativeBrowserShellSplitMenu/)
  assert.match(nativeBridge, /RadiusNativeTabsShowHoverCard/)
  assert.match(nativeBridge, /showNativeBrowserShellTabHoverCard/)
  assert.doesNotMatch(mainBridge, /showSplitMenu:/)
  assert.match(mainBridge, /showTabHoverCard:/)
  assert.match(mainBridge, /updateTearOutTarget:/)
  assert.match(splitMenu, /final class RadiusNativeSplitMenuSession/)
  assert.match(splitMenu, /static let visibleTabLimit = 12/)
  assert.match(splitMenu, /setAccessibilityRole\(\.menuItem\)/)
  assert.match(splitMenuCoordinator, /legacyBridge\.showTabSearchPopover/)
  assert.doesNotMatch(splitMenuCoordinator, /getNativeBrowserShellIdForWebContents/)
  assert.doesNotMatch(splitMenuCoordinator, /RADIUS_SWIFT_SPLIT_MENU/)
  assert.match(hoverCard, /final class RadiusNativeTabHoverCardSession/)
  assert.match(hoverCard, /NSPanel/)
  assert.match(hoverCardCoordinator, /presentationTarget === 'native-shell-sidebar'/)
  assert.match(hoverCardCoordinator, /getNativeBrowserShellIdForWebContents/)
  assert.match(hoverCardCoordinator, /RADIUS_SWIFT_TAB_HOVER_CARD/)
  assert.match(legacyHoverCard, /panelFrame\.origin\.y = anchoredTop - panelFrame\.size\.height/)
})

test('AppKit owns split-pane navigation, address, split, and close controls without React reservations', () => {
  const controller = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift',
  )
  const navigationChrome = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeNavigationChrome.swift',
  )
  const browserGeometry = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserGeometry.swift',
  )
  const browserCellTopBar = source(
    'src/renderer/features/shell/components/browser-cell-top-bar.tsx',
  )
  const browserTopBar = source(
    'src/renderer/features/shell/components/browser-top-bar.tsx',
  )

  assert.match(controller, /RadiusNativeSidebarBrowserGeometry\.navigation/)
  assert.match(controller, /sidebarNavigation: true/)
  assert.match(controller, /RadiusNativeFocusedSplitPaneToolbarResolver\.resolveAll/)
  assert.match(controller, /updateSplitPaneSplitControlViews/)
  assert.match(navigationChrome, /focusedSplitPaneToolbarContext\.navigationFrame/)
  assert.match(navigationChrome, /presentation\.splitActionVisible/)
  assert.match(browserGeometry, /paneByCellId\[presentation\.cellId\]/)
  assert.match(browserGeometry, /pane\.tabId == presentation\.tabId/)
  assert.match(browserGeometry, /presentation\.addressBarPresentation\.tabId == presentation\.tabId/)
  assert.doesNotMatch(
    browserCellTopBar,
    /nativeLeadingNavigationControls|nativeSplitPaneCellId|nativeSplitControlEnabled/,
  )
  assert.doesNotMatch(
    browserTopBar,
    /nativeSinglePaneLayoutStore|nativeSplitPaneToolbarStore|nativePaneToolbar|data-native-leading-navigation-spacer|data-native-close-split-control-anchor|data-native-chat-action-spacer/,
  )
  assert.match(controller, /splitPaneChatControlViews/)
  assert.match(controller, /updateSplitPaneChatControlViews/)
  assert.match(controller, /lastVisualCellId: splitPaneGeometry\.last\?\.cellId/)
  assert.match(controller, /\.openChatPanel\(tabId: tabId, cellId: cellId\)/)
  assert.match(controller, /paneToolbarPresentation\.chatActionVisible/)
  assert.match(controller, /paneToolbarGeometry\.chatControlFrame/)
  assert.match(controller, /context\.presentation\.chatActionEnabled/)
  assert.match(navigationChrome, /accessibilityScope\.map \{ "radius\.toolbar\.open-chat\./)
  assert.match(controller, /updateSplitPaneNavigationControls/)
  assert.match(controller, /updateSplitPaneOmniboxActivationViews/)
  assert.match(controller, /updateSplitPaneCloseSplitControlViews/)
  assert.match(controller, /updateSplitPaneSplitControlViews/)
  assert.doesNotMatch(browserTopBar, /nativeOmniboxActivation=/)
})

test('native AppKit shell exposes the default integrated Swift omnibox with a legacy fallback', () => {
  const controller = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift',
  )
  const editor = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeOmniboxEditor.swift',
  )
  const session = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeOmniboxSession.swift',
  )
  const rowPresentation = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeOmniboxRowPresentation.swift',
  )
  const behavior = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeOmniboxBehavior.swift',
  )
  const nativeBridge = source(
    'native/macos-native-browser-shell/src/native_browser_shell_bridge.mm',
  )
  const mainBridge = source(
    'src/main/features/native-shell/native-browser-shell-bridge.ts',
  )
  const coordinator = source(
    'src/main/features/navigation/omnibar-overlay.ts',
  )

  assert.match(controller, /RadiusNativeOmniboxEditorView/)
  assert.match(controller, /func showOmnibox\(/)
  assert.match(controller, /activePaneToolbarGeometry = paneToolbarGeometry/)
  assert.match(controller, /activePaneToolbarGeometry\?\.omniboxSurfaceFrame/)
  assert.match(editor, /NSTextFieldDelegate/)
  assert.match(editor, /hasMarkedText\(\)/)
  assert.match(editor, /registerForDraggedTypes/)
  assert.match(editor, /installEditCommandMonitor\(\)/)
  assert.match(editor, /commitExternalText\(from: \.general\)/)
  assert.match(editor, /session\.scope != nil/)
  assert.match(editor, /RadiusNativeOmniboxRowPresentation/)
  assert.match(editor, /actionPressed/)
  assert.match(editor, /didResignActiveNotification/)
  assert.match(editor, /setAccessibilityRole\(\.list\)/)
  assert.match(editor, /setAccessibilityRole\(\.row\)/)
  assert.match(editor, /setAccessibilitySelected\(selected\)/)
  assert.match(editor, /setAccessibilityCustomActions\(customActions\)/)
  assert.match(editor, /selectedRowsChanged/)
  assert.match(editor, /setAccessibilityExpanded\(!session\.suggestions\.isEmpty\)/)
  assert.match(editor, /accessibilityDisplayOptionsDidChangeNotification/)
  assert.match(editor, /interactionState\.receive/)
  assert.match(editor, /interactionState\.finishComposition/)
  assert.match(editor, /func debugDiagnostics\(\)/)
  assert.match(session, /RadiusNativeOmniboxResultSequenceGate/)
  assert.match(session, /confirmSelectedTabSwitchIfAvailable/)
  assert.match(session, /submitActionResponse/)
  assert.match(rowPresentation, /faviconDataURI/)
  assert.match(rowPresentation, /search-suggest-tail/)
  assert.match(rowPresentation, /prefix\(7\)/)
  assert.match(behavior, /RadiusNativeOmniboxInteractionState/)
  assert.match(behavior, /RadiusNativeOmniboxAccessibilityAppearance/)
  assert.match(nativeBridge, /showNativeBrowserShellOmnibox/)
  assert.match(nativeBridge, /getNativeBrowserShellOmniboxDiagnosticsForTest/)
  assert.match(mainBridge, /showOmnibox:/)
  assert.match(mainBridge, /getOmniboxDiagnosticsForTest:/)
  assert.doesNotMatch(mainBridge, /native-omnibar-overlay-bridge/)
  assert.match(coordinator, /RADIUS_SWIFT_OMNIBAR/)
  assert.match(coordinator, /return value !== '0' && value !== 'false'/)
  assert.match(coordinator, /kind: 'objective-c'/)
})

test('native per-pane extension actions are AppKit controls backed by Electron state', () => {
  const toolbar = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeExtensionToolbar.swift',
  )
  const controller = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift',
  )
  const rendererService = source(
    'src/renderer/features/browser-extensions/services/renderer-extension-action-toolbar-service.ts',
  )
  const browserTopBar = source(
    'src/renderer/features/shell/components/browser-top-bar.tsx',
  )
  assert.match(toolbar, /radius\.toolbar\.extension\.\\\(action\.extensionId\)/)
  assert.match(toolbar, /override func rightMouseDown/)
  assert.match(toolbar, /puzzlepiece\.extension/)
  assert.match(controller, /RadiusNativeExtensionToolbarView/)
  assert.match(controller, /\.executeExtensionAction\(/)
  assert.match(controller, /\.openExtensionActionContextMenu\(/)
  assert.match(rendererService, /window\.browserShell\.extensionActions\.execute/)
  assert.match(rendererService, /window\.browserShell\.extensionActions\.showPopup/)
  assert.match(rendererService, /window\.browserShell\.extensionActions\.showContextMenu/)
  assert.match(rendererService, /class RendererExtensionActionToolbarRegistry/)
  assert.match(browserTopBar, /<ExtensionActionToolbar/)
  assert.doesNotMatch(browserTopBar, /nativeExtensionToolbar|data-native-extension-toolbar-spacer/)
})

test('native per-pane terminal action is an AppKit control backed by the exact WebContents', () => {
  const chrome = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeNavigationChrome.swift',
  )
  const controller = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift',
  )
  const rendererService = source(
    'src/renderer/features/terminal/renderer-terminal-toolbar-service.ts',
  )
  const browserTopBar = source(
    'src/renderer/features/shell/components/browser-top-bar.tsx',
  )
  const browserCellTopBar = source(
    'src/renderer/features/shell/components/browser-cell-top-bar.tsx',
  )

  assert.match(chrome, /RadiusNativeTerminalControlView/)
  assert.match(chrome, /radius\.toolbar\.toggle-terminal/)
  assert.match(controller, /\.toggleTerminal\(tabId: tabId, cellId: cellId\)/)
  assert.match(rendererService, /class RendererTerminalToolbarRegistry/)
  assert.match(rendererService, /isChatPageUrl\(target\.url\)/)
  assert.match(rendererService, /sendToInternalPage\('newtab:toggle-terminal'/)
  assert.doesNotMatch(browserTopBar, /nativeTerminalToolbar|data-native-terminal-action-spacer/)
  assert.doesNotMatch(browserCellTopBar, /rendererTerminalToolbarService\.toggle/)
  assert.match(browserCellTopBar, /postTerminalToggleToWebContents\(targetWebContents, options\)/)
})

test('native per-pane project diff action is an AppKit control backed by one Electron split', () => {
  const chrome = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeNavigationChrome.swift',
  )
  const controller = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift',
  )
  const rendererService = source(
    'src/renderer/features/project-git/diff/services/renderer-project-git-diff-toolbar-service.ts',
  )
  const browserTopBar = source(
    'src/renderer/features/shell/components/browser-top-bar.tsx',
  )

  assert.match(chrome, /RadiusNativeDiffControlView/)
  assert.match(chrome, /radius\.toolbar\.open-diff/)
  assert.match(controller, /\.openProjectGitDiff\(tabId: tabId, cellId: cellId\)/)
  assert.match(controller, /updateSplitPaneDiffControlViews/)
  assert.match(chrome, /accessibilityScope\.map \{ "radius\.toolbar\.open-diff\./)
  assert.match(rendererService, /browserShellTabExtrasStore\.getExtras/)
  assert.match(rendererService, /buildRadiusCoreProjectGitDiffPageUrl/)
  assert.match(rendererService, /splitTabWithUrl\(/)
  assert.match(rendererService, /'right'/)
  assert.doesNotMatch(browserTopBar, /nativeDiffToolbar|data-native-diff-action-spacer/)
})

test('native per-pane PWA install is an AppKit control backed by Chromium installability', () => {
  const chrome = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeNavigationChrome.swift',
  )
  const controller = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift',
  )
  const rendererService = source(
    'src/renderer/features/pwa/renderer-pwa-toolbar-service.ts',
  )
  const addressBar = source(
    'src/renderer/features/navigation/components/address-bar.tsx',
  )
  const main = source('src/main/index.ts')

  assert.match(chrome, /RadiusNativePwaInstallControlView/)
  assert.match(chrome, /radius\.toolbar\.install-pwa/)
  assert.match(controller, /\.installPwa\(tabId: tabId, cellId: nil\)/)
  assert.match(controller, /splitPanePwaInstallControlViews/)
  assert.match(controller, /\.installPwa\(tabId: tabId, cellId: cellId\)/)
  assert.match(rendererService, /pwaGetInstallability/)
  assert.match(rendererService, /pwaInstallCurrentPage/)
  assert.match(rendererService, /missing-service-worker/)
  assert.match(rendererService, /pwa-installed-web-apps-changed/)
  assert.doesNotMatch(addressBar, /nativePwaInstallVisible|data-native-pwa-install-control-anchor/)
  assert.doesNotMatch(addressBar, /pwaInstall\?\.install/)
  assert.equal(
    existsSync(resolve(repoRoot, 'src/renderer/features/pwa/use-pwa-install-affordance.ts')),
    false,
  )
  assert.match(source('src/main/features/pwa/pwa-dialogs.ts'), /BROWSER_SHELL_AUTO_CONFIRM_PWA_INSTALL/)
  assert.match(
    main,
    /openPwaAppWindow\(request, BrowserWindow\.fromWebContents\(event\.sender\)\)/,
  )
})
