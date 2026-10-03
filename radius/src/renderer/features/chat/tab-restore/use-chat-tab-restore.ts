import * as React from 'react'

import { DEFAULT_CHAT_CHROME_TITLE, getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import type {
  BrowserTab,
  RestoredTabSnapshotEntry,
} from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { PersistedTabChatRestoreMetadata } from '@renderer/features/tabs/groups/tab-groups'
import { isChatPageUrl, parseChatPageUrl } from '@shared/chat/chat-url'
import type {
  BrowserShellChatTabExtras,
} from '../context/chat-conversations-state'
import { rendererChatConversationService } from '../host/renderer-chat-conversation-service'
import { rendererChatContextService } from '../host/renderer-chat-context-service'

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
  currentProfileId,
}: {
  currentProfileId?: string | null
}) {
  const getTabChatRestoreMetadata = React.useCallback((tab: BrowserTab): PersistedTabChatRestoreMetadata | null => {
    const extras = rendererChatConversationService.getBrowserTabExtras(tab.tabId)
    const conversationId = resolveTabChatRestoreConversationId(tab, extras)
    if (!conversationId) {
      return null
    }

    const identity = rendererChatConversationService.findConversationForTab({
      browserTabId: tab.tabId,
      conversationId,
      profileId: extras?.profileId ?? currentProfileId ?? null,
      projectPath: extras?.projectPath,
      projectLabel: extras?.projectLabel,
      browsingSessionId: extras?.browsingSessionId,
      persistenceRootPath: extras?.persistenceRootPath,
      label: getBrowserTabChromeTitle(tab, DEFAULT_CHAT_CHROME_TITLE),
    })
    const context = identity ? rendererChatContextService.resolveChatContext(identity) : null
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
    return metadata
  }, [currentProfileId])

  const handleRestoredTabSnapshotEntries = React.useCallback((entries: RestoredTabSnapshotEntry[]) => {
    for (const entry of entries) {
      if (!entry.chat) continue
      rendererChatConversationService.updateBrowserTabExtras(entry.tabId, {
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
  }, [currentProfileId])

  return {
    getTabChatRestoreMetadata,
    handleRestoredTabSnapshotEntries,
  }
}
