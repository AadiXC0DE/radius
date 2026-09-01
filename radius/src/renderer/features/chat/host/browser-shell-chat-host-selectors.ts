import type { BrowserTabContext } from '@inspector/contracts'
import {
  getBrowserShellConversationScopeId,
} from '../../../../shared/chat/conversation-scope.ts'
import type {
  ActiveConversationIdentity,
  BrowserShellChatConversation,
  BrowserShellChatTabExtras,
  ConversationWorkspace,
  EnsureConversationRequest,
} from '../context/chat-conversations-state'
import type { BrowserShellChatHostState, BrowserShellHostBrowserTab } from './browser-shell-chat-host'

type ConversationLookupState = Pick<
  BrowserShellChatHostState,
  'conversationsByScopeId' | 'conversationHistoryByScopeId'
>

export function findConversationById(
  state: ConversationLookupState,
  conversationId: string | null | undefined,
  preferredScopeId?: string,
): { scopeId: string; conversation: BrowserShellChatConversation } | null {
  if (!conversationId) return null
  const scopeIds = [
    ...(preferredScopeId ? [preferredScopeId] : []),
    ...Object.keys(state.conversationsByScopeId),
    ...Object.keys(state.conversationHistoryByScopeId),
  ].filter((scopeId, index, all) => all.indexOf(scopeId) === index)

  for (const scopeId of scopeIds) {
    const conversation =
      state.conversationsByScopeId[scopeId]?.find((candidate) => candidate.id === conversationId) ??
      state.conversationHistoryByScopeId[scopeId]?.find((candidate) => candidate.id === conversationId)
    if (conversation) return { scopeId, conversation }
  }
  return null
}

export function conversationHasMessageActivity(
  state: ConversationLookupState,
  conversationId: string | null | undefined,
  preferredScopeId?: string,
): boolean {
  const found = findConversationById(state, conversationId, preferredScopeId)
  return typeof found?.conversation.lastMessageAt === 'number'
}

export function scopeRootForConversation(args: {
  conversationId: string
  browserTabId: number
  profileId?: string | null
  projectPath?: string | null
  browsingSessionId?: string | null
  persistenceRootPath?: string | null
  workspace?: ConversationWorkspace
}): { persistenceRootPath: string; workspaceRootPath?: string | null; cwdPath?: string } {
  if (args.workspace?.kind === 'project') {
    return {
      persistenceRootPath: args.workspace.cwdPath,
      workspaceRootPath: args.workspace.cwdPath,
      cwdPath: args.workspace.cwdPath,
    }
  }

  if (args.workspace?.kind === 'scratch') {
    const persistenceRootPath = args.workspace.persistenceRootPath?.trim() || args.persistenceRootPath?.trim()
    const profilePart = args.profileId?.trim() || 'default-profile'
    const browsingPart = args.browsingSessionId?.trim() || `tab-${args.browserTabId}`
    return {
      persistenceRootPath:
        persistenceRootPath ?? `browser-shell:scratch:${profilePart}:${browsingPart}:${args.conversationId}`,
      workspaceRootPath: null,
      cwdPath: args.workspace.cwdPath,
    }
  }

  const projectPath = args.projectPath?.trim()
  if (projectPath) {
    return {
      persistenceRootPath: projectPath,
      workspaceRootPath: projectPath,
      cwdPath: projectPath,
    }
  }

  const persistenceRootPath = args.persistenceRootPath?.trim()
  if (persistenceRootPath) {
    return {
      persistenceRootPath,
      workspaceRootPath: null,
      cwdPath: undefined,
    }
  }

  const profilePart = args.profileId?.trim() || 'default-profile'
  const browsingPart = args.browsingSessionId?.trim() || `tab-${args.browserTabId}`
  return {
    persistenceRootPath: `browser-shell:scratch:${profilePart}:${browsingPart}:${args.conversationId}`,
    workspaceRootPath: null,
    cwdPath: undefined,
  }
}

export function toBrowserTabContext(tab: BrowserShellHostBrowserTab): BrowserTabContext {
  return {
    tabId: String(tab.tabId),
    ...(tab.browserTabId !== undefined ? { browserTabId: String(tab.browserTabId) } : {}),
    ...(tab.rendererWebContentsId !== undefined && tab.rendererWebContentsId !== null
      ? { rendererWebContentsId: tab.rendererWebContentsId }
      : {}),
    title: tab.title || 'Untitled',
    url: tab.url || '',
    ...(tab.favicon ? { favicon: tab.favicon } : {}),
  }
}

export function findConversationForTab(
  state: BrowserShellChatHostState,
  request: EnsureConversationRequest & { conversationId: string },
  extras?: BrowserShellChatTabExtras,
): ActiveConversationIdentity | null {
  const scopeRequest = {
    ...request,
    profileId: request.profileId ?? extras?.profileId,
    projectPath: request.projectPath ?? extras?.projectPath,
    browsingSessionId: request.browsingSessionId ?? extras?.browsingSessionId,
    persistenceRootPath: request.persistenceRootPath ?? extras?.persistenceRootPath,
  }
  const scopeId = getBrowserShellConversationScopeId(scopeRequest)
  const found = findConversationById(state, request.conversationId, scopeId)
  if (!found) return null
  return { browserTabId: request.browserTabId, scopeId: found.scopeId, conversation: found.conversation }
}
