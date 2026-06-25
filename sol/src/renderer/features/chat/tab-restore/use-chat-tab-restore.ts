import * as React from 'react'

import { DEFAULT_CHAT_CHROME_TITLE, getBrowserTabChromeTitle } from '../../tabs/lib/browser-tab-title'
import type {
  BrowserTab,
  RestoredTabSnapshotEntry,
} from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { PersistedTabChatRestoreMetadata } from '@renderer/features/tabs/groups/tab-groups'
// #region DEBUG
import { logTabRestoreDebug } from '../../tabs/lib/sidebar-drag-debug-log'
// #endregion DEBUG
import { isChatPageUrl, parseChatPageUrl } from '../../../../shared/chat/chat-url'
import type {
  ActiveConversationIdentity,
  BrowserShellChatTabExtras,
  EnsureConversationRequest,
} from '../context/chat-conversations-state'
import type { BrowserShellChatContext } from '../host/browser-shell-chat-host'

type ChatHostForTabRestore = {
  findConversationForTab: (
    request: EnsureConversationRequest & { conversationId: string },
  ) => ActiveConversationIdentity | null
  getBrowserTabExtras: (browserTabId: number) => BrowserShellChatTabExtras | undefined
  resolveChatContext: (identity?: ActiveConversationIdentity | null) => BrowserShellChatContext | null
  updateBrowserTabExtras: (browserTabId: number, extras: Partial<BrowserShellChatTabExtras>) => void
}

export function resolveTabChatRestoreConversationId(
  tab: Pick<BrowserTab, 'url'>,
  extras?: Pick<BrowserShellChatTabExtras, 'activeConversationId'>,
): string | null {
  const urlConversationId = parseChatPageUrl(tab.url)
  if (urlConversationId) return urlConversationId

  const extrasConversationId = extras?.activeConversationId?.trim()
  if (!extrasConversationId || !isChatPageUrl(tab.url)) return null
  return extrasConversationId
}

export function useChatTabRestore({
  chatHost,
  currentProfileId,
}: {
  chatHost: ChatHostForTabRestore
  currentProfileId?: string | null
}) {
  const getTabChatRestoreMetadata = React.useCallback((tab: BrowserTab): PersistedTabChatRestoreMetadata | null => {
    const extras = chatHost.getBrowserTabExtras(tab.tabId)
    const conversationId = resolveTabChatRestoreConversationId(tab, extras)
    if (!conversationId) {
      // #region DEBUG
      logTabRestoreDebug('H4', 'chat-restore:get-metadata:no-conversation', {
        activeConversationId: extras?.activeConversationId ?? null,
        extrasProjectPath: extras?.projectPath ?? null,
        isChatUrl: isChatPageUrl(tab.url),
        tabId: tab.tabId,
        url: tab.url,
      })
      // #endregion DEBUG
      return null
    }

    const identity = chatHost.findConversationForTab({
      browserTabId: tab.tabId,
      conversationId,
      profileId: extras?.profileId ?? currentProfileId ?? null,
      projectPath: extras?.projectPath,
      projectLabel: extras?.projectLabel,
      browsingSessionId: extras?.browsingSessionId,
      persistenceRootPath: extras?.persistenceRootPath,
      label: getBrowserTabChromeTitle(tab, DEFAULT_CHAT_CHROME_TITLE),
    })
    const context = identity ? chatHost.resolveChatContext(identity) : null
    const projectPath = context?.identity.projectPath ?? extras?.projectPath
    const projectLabel = context?.identity.projectLabel ?? extras?.projectLabel
    const profileId = context?.identity.profileId ?? extras?.profileId ?? currentProfileId ?? undefined
    const workspaceKind = extras?.workspaceKind
    const workspaceId = extras?.workspaceId
    const sourceProjectPath = extras?.sourceProjectPath
    const browsingSessionId = context?.identity.browsingSessionId ?? extras?.browsingSessionId
    const persistenceRootPath =
      context?.identity.workspaceRootPath ??
      (identity?.conversation.workspace?.kind === 'scratch'
        ? identity.conversation.workspace.persistenceRootPath
        : undefined) ??
      extras?.persistenceRootPath

    const metadata = {
      conversationId,
      ...(identity?.scopeId ? { scopeId: identity.scopeId } : {}),
      ...(profileId ? { profileId } : {}),
      ...(projectPath ? { projectPath } : {}),
      ...(projectLabel ? { projectLabel } : {}),
      ...(workspaceKind ? { workspaceKind } : {}),
      ...(workspaceId ? { workspaceId } : {}),
      ...(sourceProjectPath ? { sourceProjectPath } : {}),
      ...(browsingSessionId ? { browsingSessionId } : {}),
      ...(persistenceRootPath ? { persistenceRootPath } : {}),
    }
    // #region DEBUG
    logTabRestoreDebug('H3', 'chat-restore:get-metadata:resolved', {
      contextProjectPath: context?.identity.projectPath ?? null,
      conversationId,
      extrasProjectPath: extras?.projectPath ?? null,
      hasContext: Boolean(context),
      hasIdentity: Boolean(identity),
      metadata,
      tabId: tab.tabId,
      url: tab.url,
    })
    // #endregion DEBUG
    return metadata
  }, [chatHost, currentProfileId])

  const handleRestoredTabSnapshotEntries = React.useCallback((entries: RestoredTabSnapshotEntry[]) => {
    // #region DEBUG
    logTabRestoreDebug('H3', 'chat-restore:handle-restored-entries:start', {
      entries: entries.map((entry) => ({
        conversationId: entry.chat?.conversationId ?? null,
        hasChat: Boolean(entry.chat),
        projectPath: entry.chat?.projectPath ?? null,
        tabId: entry.tabId,
        workspaceKind: entry.chat?.workspaceKind ?? null,
      })),
    })
    // #endregion DEBUG
    for (const entry of entries) {
      if (!entry.chat) continue
      chatHost.updateBrowserTabExtras(entry.tabId, {
        activeConversationId: entry.chat.conversationId,
        profileId: entry.chat.profileId ?? currentProfileId ?? undefined,
        projectPath: entry.chat.projectPath,
        projectLabel: entry.chat.projectLabel,
        workspaceKind: entry.chat.workspaceKind,
        workspaceId: entry.chat.workspaceId,
        sourceProjectPath: entry.chat.sourceProjectPath,
        browsingSessionId: entry.chat.browsingSessionId,
        persistenceRootPath: entry.chat.persistenceRootPath,
      })
    }
  }, [chatHost, currentProfileId])

  return {
    getTabChatRestoreMetadata,
    handleRestoredTabSnapshotEntries,
  }
}
