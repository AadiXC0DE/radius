import * as React from 'react'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import {
  useBrowserShellChatHost,
  type BrowserShellHostBrowserTab,
} from '@renderer/features/chat/host/browser-shell-chat-host'
import { resolveProfileColor } from '@shared/profiles/palette'
import {
  type InternalPageProfileStatePayload,
  type ProfileStateWebContents,
} from '@renderer/features/tabs/hooks/use-profile-color-bridge'
import { useAppearance } from '@renderer/shared/hooks/use-appearance'
import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'
import { subscribeToNewtabReady } from '@renderer/features/tabs/internal-pages/newtab-events'
import { debugHarnessSelection } from '@renderer/features/chat/debug/harness-selection-debug-log'
import {
  installChatCommandBridge,
  postAppearanceStateToInternalPage,
  refreshInstalledChatBridgeSnapshot,
  type ChatBridgeWebContents,
  type ChatCommandBridgeDeps,
  type InternalPageThemeWebContents,
} from './chat-command-bridge'
import type { BrowserTab } from './use-contentview-runtime'
import type { WebContentsHandle } from '../runtime/tab-manager'

type AppearanceWebContents = (InternalPageThemeWebContents & ProfileStateWebContents) | null

export function useChatInternalPageBridge({
  activeTab,
  activeWebContents,
  browserTabs = [],
  openChatInCurrentTab,
  openChatSplit,
  openUrlInSplit,
  getWebContentsById,
  setPopoverPreviewTabId,
}: {
  activeTab: BrowserTab | null
  activeWebContents: WebContentsHandle | null
  browserTabs?: readonly BrowserShellHostBrowserTab[]
  openChatInCurrentTab: (
    options?: { browserTabId?: number; navigationMode?: 'push' | 'replace'; transitionInPlace?: boolean }
  ) => Promise<number | null>
  openChatSplit: (options?: { chatId?: string }) => Promise<number | null>
  openUrlInSplit: (url: string) => Promise<number | null>
  getWebContentsById: (tabId: number | null | undefined) => WebContentsHandle | null
  setPopoverPreviewTabId: (tabId: number | null) => void
}) {
  const currentProfile = useCurrentProfile()
  const privateBrowsing = currentProfile?.offTheRecord === true
  const { effectiveTheme } = useAppearance({
    forceTheme: privateBrowsing ? 'dark' : undefined,
  })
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

  // Data-push effects: post theme/profile to the active surface. These re-run
  // when the appearance data changes but never touch the chat:command
  // connection (which lives in the webContents-keyed effect below).
  React.useEffect(() => {
    const wc = activeWebContents as AppearanceWebContents
    postAppearanceStateToInternalPage(wc, effectiveTheme, profilePayload)
  }, [activeWebContents, effectiveTheme, profilePayload])

  React.useEffect(() => {
    const unsubscribe = subscribeToNewtabReady(({ browserTabId }) => {
      const wc = activeWebContents as AppearanceWebContents
      if (!wc || wc.id !== browserTabId) return
      postAppearanceStateToInternalPage(wc, effectiveTheme, profilePayload)
    })
    return unsubscribe
  }, [activeWebContents, effectiveTheme, profilePayload])

  // Latest-ref the active tab and every volatile value/callback the bridge reads
  // at event time. The connection effect below is keyed ONLY on the webContents
  // id, so the chat:command listener + session subscriptions persist across
  // render churn and conversation switches; the bridge reads fresh values
  // through these refs (the canonical useLatestRef subscription idiom).
  const activeTabRef = useLatestRef(activeTab)
  const deps: ChatCommandBridgeDeps = {
    openChatInCurrentTab,
    openChatSplit,
    openUrlInSplit,
    getWebContentsById,
    selectConversationForTab: host.selectConversationForTab,
    resolveChatContext: host.resolveChatContext,
    getBrowserTabExtras: host.getBrowserTabExtras,
    setRuntimeSelection: host.setRuntimeSelection,
    setConversationFaviconStatus: host.setConversationFaviconStatus,
    setConversationHoverPreviewText: host.setConversationHoverPreviewText,
    markConversationMessageActivity: host.markConversationMessageActivity,
    updateConversationLabel: host.updateConversationLabel,
    updateConversationInputState: host.updateConversationInputState,
    setPopoverPreviewTabId,
    clearPendingSeedForBrowserTab: host.clearPendingSeedForBrowserTab,
    pendingSeedByBrowserTabId: host.pendingSeedByBrowserTabId,
    pendingSeedHtmlContentByBrowserTabId: host.pendingSeedHtmlContentByBrowserTabId,
    pendingSeedImageAttachmentsByBrowserTabId: host.pendingSeedImageAttachmentsByBrowserTabId,
    pendingSeedMentionContextsByBrowserTabId: host.pendingSeedMentionContextsByBrowserTabId,
    conversationFaviconStatusById: host.conversationFaviconStatusById,
    lastUsedRuntimeSelection: host.lastUsedRuntimeSelection,
    effectiveTheme,
    profilePayload,
    currentProfileId: currentProfile?.id ?? null,
    browserTabs,
  }
  const depsRef = useLatestRef(deps)

  const webContentsId = activeWebContents?.id ?? null
  React.useEffect(() => {
    debugHarnessSelection('chat-bridge:runtime-revision-refresh', {
      webContentsId,
      runtimeSelectionRevision: host.runtimeSelectionRevision,
    })
    refreshInstalledChatBridgeSnapshot(webContentsId)
  }, [webContentsId, host.runtimeSelectionRevision])

  React.useEffect(() => {
    const wc = activeWebContents as ChatBridgeWebContents | null
    if (!wc) return
    return installChatCommandBridge(
      wc,
      () => activeTabRef.current,
      () => depsRef.current,
    )
    // The bridge lifetime is the webContents: re-install only on a tab switch.
    // All volatile data is read via refs, so it must NOT depend on activeTab,
    // the host maps, or the routing callbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webContentsId])
}
