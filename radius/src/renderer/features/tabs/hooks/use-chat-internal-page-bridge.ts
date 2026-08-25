import * as React from 'react'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import {
  useBrowserShellChatHost,
  type BrowserShellHostBrowserTab,
} from '@renderer/features/chat/host/browser-shell-chat-host'
import { resolveProfileColor } from '@shared/profiles/palette'
import {
  postProfileStateToInternalPage,
  type InternalPageProfileStatePayload,
  type ProfileStateWebContents,
} from '@renderer/features/tabs/hooks/use-profile-color-bridge'
import { isChatPageUrl } from '@shared/chat/chat-url'
import { useAppearance } from '@renderer/shared/hooks/use-appearance'
import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'
import { subscribeToNewtabReady } from '@renderer/features/tabs/internal-pages/newtab-events'
import { debugHarnessSelection } from '@renderer/features/chat/debug/harness-selection-debug-log'
import {
  postLatestAppearanceToInternalPage,
  registerInternalPageAppearanceSurface,
} from '@renderer/shared/appearance/internal-page-appearance-registry'
import {
  installChatCommandBridge,
  refreshInstalledChatBridgeSnapshot,
  type ChatBridgeWebContents,
  type ChatCommandBridgeDeps,
  type InternalPageThemeWebContents,
} from './chat-command-bridge'
import type { BrowserTab } from './use-contentview-runtime'
import type { WebContentsHandle } from '../runtime/tab-manager'
import type { ChatLinkNavigationTarget } from '@shared/chat/link-navigation'
import type { BrowserShellPermissionMode } from '@shared/chat/contracts'
import type { PiCodexIntelligenceLevel } from '@shared/pi/codex-runtime-settings'

type AppearanceWebContents = (InternalPageThemeWebContents & ProfileStateWebContents) | null

export function useChatInternalPageBridge({
  activeTab,
  activeWebContents,
  tabs = [],
  browserTabs = [],
  openChatInCurrentTab,
  openChatSplit,
  openChatLink,
  getWebContentsById,
  focusContentViewGuestForTab,
  setPopoverPreviewTabId,
  setDefaultChatEffort,
  setDefaultChatPermissions,
}: {
  activeTab: BrowserTab | null
  activeWebContents: WebContentsHandle | null
  /** Every tab in the window — chat-page tabs get bridges even when inactive. */
  tabs?: readonly BrowserTab[]
  browserTabs?: readonly BrowserShellHostBrowserTab[]
  openChatInCurrentTab: (
    options?: { browserTabId?: number; navigationMode?: 'push' | 'replace'; transitionInPlace?: boolean }
  ) => Promise<number | null>
  openChatSplit: (options?: { chatId?: string }) => Promise<number | null>
  openChatLink: (request: {
    sourceTabId: number
    target: ChatLinkNavigationTarget
  }) => Promise<number | null>
  getWebContentsById: (tabId: number | null | undefined) => WebContentsHandle | null
  focusContentViewGuestForTab: (tabId: number) => boolean
  setPopoverPreviewTabId: (tabId: number | null) => void
  setDefaultChatEffort: (effort: PiCodexIntelligenceLevel) => Promise<unknown>
  setDefaultChatPermissions: (permissionMode: BrowserShellPermissionMode) => Promise<unknown>
}) {
  const currentProfile = useCurrentProfile()
  const privateBrowsing = currentProfile?.offTheRecord === true
  const { appearanceSnapshot, effectiveTheme } = useAppearance({
    forceTheme: privateBrowsing ? 'dark' : undefined,
  })
  const internalAppearanceSnapshot = React.useMemo(() => ({
    ...appearanceSnapshot,
    resolvedTheme: effectiveTheme,
  }), [appearanceSnapshot, effectiveTheme])
  const profileColor = React.useMemo(
    () => resolveProfileColor(currentProfile),
    [currentProfile],
  )
  const profilePayload = React.useMemo<InternalPageProfileStatePayload>(() => ({
    profileId: currentProfile?.id ?? '',
    colorId: profileColor.id,
    colorHex: profileColor.hex,
    offTheRecord: privateBrowsing,
  }), [
    currentProfile?.id,
    privateBrowsing,
    profileColor.hex,
    profileColor.id,
  ])
  const host = useBrowserShellChatHost()

  React.useLayoutEffect(() => registerInternalPageAppearanceSurface(
    activeWebContents as InternalPageThemeWebContents | null,
    { forceTheme: privateBrowsing ? 'dark' : undefined },
  ), [activeWebContents, privateBrowsing])

  // Profile state is independent from the synchronous appearance registry.
  React.useEffect(() => {
    const wc = activeWebContents as AppearanceWebContents
    postProfileStateToInternalPage(wc, profilePayload)
  }, [activeWebContents, profilePayload])

  React.useEffect(() => {
    const unsubscribe = subscribeToNewtabReady(({ browserTabId }) => {
      const wc = activeWebContents as AppearanceWebContents
      if (!wc || wc.id !== browserTabId) return
      postLatestAppearanceToInternalPage(wc, privateBrowsing ? 'dark' : undefined)
      postProfileStateToInternalPage(wc, profilePayload)
    })
    return unsubscribe
  }, [activeWebContents, privateBrowsing, profilePayload])

  // Latest-ref the active tab and every volatile value/callback the bridge reads
  // at event time. The connection effect below is keyed ONLY on the webContents
  // id, so the chat:command listener + session subscriptions persist across
  // render churn and conversation switches; the bridge reads fresh values
  // through these refs (the canonical useLatestRef subscription idiom).
  const activeTabRef = useLatestRef(activeTab)
  const deps: ChatCommandBridgeDeps = {
    openChatInCurrentTab,
    openChatSplit,
    openDocked: host.openDocked,
    activeBrowserViewContext: host.activeBrowserViewContext,
    openChatLink,
    getWebContentsById,
    focusContentViewGuestForTab,
    selectConversationForTab: host.selectConversationForTab,
    resolveChatContext: host.resolveChatContext,
    getBrowserTabExtras: host.getBrowserTabExtras,
    setRuntimeSelection: host.setRuntimeSelection,
    beginConversationTurn: host.beginConversationTurn,
    setConversationFaviconStatus: host.setConversationFaviconStatus,
    setConversationHoverPreviewText: host.setConversationHoverPreviewText,
    markConversationMessageActivity: host.markConversationMessageActivity,
    updateConversationLabel: host.updateConversationLabel,
    updateConversationInputState: host.updateConversationInputState,
    setPopoverPreviewTabId,
    setDefaultChatEffort,
    setDefaultChatPermissions,
    clearPendingSeedForBrowserTab: host.clearPendingSeedForBrowserTab,
    pendingSeedByBrowserTabId: host.pendingSeedByBrowserTabId,
    pendingSeedHtmlContentByBrowserTabId: host.pendingSeedHtmlContentByBrowserTabId,
    pendingSeedImageAttachmentsByBrowserTabId: host.pendingSeedImageAttachmentsByBrowserTabId,
    pendingSeedMentionContextsByBrowserTabId: host.pendingSeedMentionContextsByBrowserTabId,
    conversationFaviconStatusById: host.conversationFaviconStatusById,
    appearanceSnapshot: internalAppearanceSnapshot,
    profilePayload,
    currentProfileId: currentProfile?.id ?? null,
    browserTabs,
  }
  const depsRef = useLatestRef(deps)

  const tabsRef = useLatestRef(tabs)

  // Desired bridge set: the active tab's webContents (any internal page — the
  // start composer lives on non-chat URLs too) PLUS every backgrounded tab
  // hosting a chat page. A backgrounded chat page keeps queueing, draining,
  // sending, and steering through its own bridge; tearing the bridge down on
  // tab switch silently dropped every command those pages posted.
  type DesiredBridge = { wc: ChatBridgeWebContents; tabId: number | null }
  const desiredBridges: DesiredBridge[] = []
  const seenWebContentsIds = new Set<number>()
  if (activeWebContents) {
    desiredBridges.push({
      wc: activeWebContents as ChatBridgeWebContents,
      tabId: activeTab?.tabId ?? null,
    })
    seenWebContentsIds.add(activeWebContents.id)
  }
  for (const tab of tabs) {
    const wc = getWebContentsById(tab.tabId)
    if (!wc || seenWebContentsIds.has(wc.id)) continue
    const wcUrl = (wc as { url?: string }).url ?? null
    if (!isChatPageUrl(wcUrl) && !isChatPageUrl(tab.url)) continue
    seenWebContentsIds.add(wc.id)
    desiredBridges.push({ wc: wc as ChatBridgeWebContents, tabId: tab.tabId })
  }
  const desiredSignature = desiredBridges
    .map((entry) => `${entry.wc.id}:${entry.tabId ?? ''}`)
    .sort()
    .join('|')
  const desiredBridgesRef = useLatestRef(desiredBridges)

  const installedBridgesRef = React.useRef(
    new Map<number, { tabId: number | null; cleanup: () => void }>(),
  )

  React.useEffect(() => {
    debugHarnessSelection('chat-bridge:runtime-revision-refresh', {
      webContentsIds: [...installedBridgesRef.current.keys()],
      runtimeSelectionRevision: host.runtimeSelectionRevision,
    })
    for (const webContentsId of installedBridgesRef.current.keys()) {
      refreshInstalledChatBridgeSnapshot(webContentsId)
    }
  }, [desiredSignature, host.runtimeSelectionRevision])

  React.useEffect(() => {
    const installed = installedBridgesRef.current
    const desired = desiredBridgesRef.current
    const desiredIds = new Set(desired.map((entry) => entry.wc.id))
    for (const [webContentsId, entry] of [...installed]) {
      if (desiredIds.has(webContentsId)) continue
      installed.delete(webContentsId)
      entry.cleanup()
    }
    for (const { wc, tabId } of desired) {
      const existing = installed.get(wc.id)
      if (existing) {
        // Same webContents, possibly a fresher tab mapping (e.g. the active
        // entry learned its tab id after a null start).
        existing.tabId = tabId ?? existing.tabId
        continue
      }
      const entry: { tabId: number | null; cleanup: () => void } = {
        tabId,
        cleanup: () => {},
      }
      // Each bridge resolves ITS OWN tab fresh on every read: session
      // resolution, snapshots, and seeds must follow this page's tab even
      // when another tab is active.
      const getTabForBridge = (): BrowserTab | null => {
        if (entry.tabId !== null) {
          return tabsRef.current.find((tab) => tab.tabId === entry.tabId) ?? null
        }
        return activeTabRef.current
      }
      entry.cleanup = installChatCommandBridge(wc, getTabForBridge, () => depsRef.current)
      installed.set(wc.id, entry)
    }
    // Install/teardown diffs against the desired set; volatile data flows via
    // refs, so this effect keys ONLY on the set signature — render churn and
    // conversation switches never touch existing connections.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desiredSignature])

  React.useEffect(() => () => {
    for (const entry of installedBridgesRef.current.values()) entry.cleanup()
    installedBridgesRef.current.clear()
  }, [])
}
