import { isChatPageUrl, parseChatPageUrl } from '../../../../shared/chat/chat-url.ts'
import { projectPathFromScopeId } from '../../chat/lib/chat-project-domain.ts'

import {
  CHAT_NOT_FOUND_CHROME_TITLE,
  DEFAULT_CHAT_CHROME_TITLE,
  normalizeChatChromeTitle,
} from './browser-tab-title.ts'
import type {
  BrowserTabDisplayMetadata,
  BrowserTabFaviconStatus,
} from './browser-tab-display-metadata'

export type ChatTabDisplayConversation = {
  id: string
  label: string
  projectId?: string
  workspace?: { kind: 'project'; cwdPath: string; projectId: string } | { kind: 'scratch'; scratchId: string; cwdPath?: string }
}

export type ChatTabDisplayExtras = {
  activeConversationId?: string | null
  projectLabel?: string | null
  projectPath?: string | null
}

export type ChatTabDisplayState = {
  conversationsByScopeId: Record<string, readonly ChatTabDisplayConversation[]>
  conversationHistoryByScopeId: Record<string, readonly ChatTabDisplayConversation[]>
  conversationFaviconStatusById?: Record<string, BrowserTabFaviconStatus | null | undefined>
  faviconBadgeColor?: string | null
  projectsById?: Record<string, { id: string; label: string; rootPath: string }>
  tabExtrasById?: Record<number, ChatTabDisplayExtras | undefined>
}

export type ChatAddressBarDisplayMetadata = {
  displayTitle: string
  displaySubtitle?: string | null
  projectPath: string | null
}

export type ChatTabConversationMatch = {
  scopeId: string
  conversation: ChatTabDisplayConversation
}

export function findChatTabConversationMatch(
  chatId: string | null | undefined,
  state: ChatTabDisplayState,
): ChatTabConversationMatch | null {
  if (!chatId) return null
  for (const [scopeId, conversations] of Object.entries(state.conversationsByScopeId)) {
    const match = conversations.find((conversation) => conversation.id === chatId)
    if (match) return { scopeId, conversation: match }
  }
  for (const [scopeId, conversations] of Object.entries(state.conversationHistoryByScopeId)) {
    const match = conversations.find((conversation) => conversation.id === chatId)
    if (match) return { scopeId, conversation: match }
  }
  return null
}

function getFolderName(path: string | null | undefined): string | null {
  const normalized = path?.trim().replace(/[\\/]+$/, '')
  if (!normalized) return null
  return normalized.split(/[\\/]/).pop() || normalized
}

function getProjectLabelFromExtras(extras: ChatTabDisplayExtras | undefined): string | null {
  return extras?.projectLabel?.trim() || getFolderName(extras?.projectPath)
}

function getProjectPathFromExtras(extras: ChatTabDisplayExtras | undefined): string | null {
  return extras?.projectPath?.trim() || null
}

function getMatchingTabExtras(
  chatId: string | null,
  state: ChatTabDisplayState,
  browserTabId?: number | null,
): ChatTabDisplayExtras | undefined {
  if (browserTabId !== null && browserTabId !== undefined) {
    const extras = state.tabExtrasById?.[browserTabId]
    if (!chatId || !extras?.activeConversationId || extras.activeConversationId === chatId) {
      return extras
    }
  }

  if (!chatId) return undefined
  return Object.values(state.tabExtrasById ?? {}).find((extras) => extras?.activeConversationId === chatId)
}

function getChatProjectFolderLabel(
  chatId: string | null,
  match: ChatTabConversationMatch | null,
  state: ChatTabDisplayState,
  browserTabId?: number | null,
): string | null {
  if (chatId && !match) return null

  const conversationProjectId = match?.conversation.projectId ?? (
    match?.conversation.workspace?.kind === 'project'
      ? match.conversation.workspace.projectId
      : null
  )
  const conversationProject = conversationProjectId ? state.projectsById?.[conversationProjectId] : null
  if (conversationProject?.label?.trim()) return conversationProject.label
  if (match?.conversation.workspace?.kind === 'project') {
    const workspaceLabel = getFolderName(match.conversation.workspace.cwdPath)
    if (workspaceLabel) return workspaceLabel
  }
  if (match?.conversation.workspace?.kind === 'scratch') return null

  const matchingExtras = getMatchingTabExtras(chatId, state, browserTabId)
  const extrasLabel = getProjectLabelFromExtras(matchingExtras)
  if (extrasLabel) return extrasLabel

  return getFolderName(projectPathFromScopeId(match?.scopeId))
}

function getChatProjectPath(
  chatId: string | null,
  match: ChatTabConversationMatch | null,
  state: ChatTabDisplayState,
  browserTabId?: number | null,
): string | null {
  if (chatId && !match) return null

  if (match?.conversation.workspace?.kind === 'project') {
    return match.conversation.workspace.cwdPath.trim() || null
  }
  if (match?.conversation.workspace?.kind === 'scratch') return null

  const conversationProjectId = match?.conversation.projectId ?? null
  const conversationProject = conversationProjectId ? state.projectsById?.[conversationProjectId] : null
  if (conversationProject?.rootPath?.trim()) return conversationProject.rootPath

  const matchingExtras = getMatchingTabExtras(chatId, state, browserTabId)
  const extrasPath = getProjectPathFromExtras(matchingExtras)
  if (extrasPath) return extrasPath

  return projectPathFromScopeId(match?.scopeId)
}

export function findChatTabConversation(
  chatId: string | null | undefined,
  state: ChatTabDisplayState,
): ChatTabDisplayConversation | null {
  return findChatTabConversationMatch(chatId, state)?.conversation ?? null
}

export function deriveChatTabDisplayMetadata(
  rawUrl: string | undefined | null,
  state: ChatTabDisplayState,
): BrowserTabDisplayMetadata | null {
  if (!isChatPageUrl(rawUrl)) return null

  const chatId = parseChatPageUrl(rawUrl)
  if (!chatId) {
    return {
      displayTitle: DEFAULT_CHAT_CHROME_TITLE,
      displayTitleSource: 'chat',
    }
  }

  const conversation = findChatTabConversation(chatId, state)
  const faviconStatus = conversation ? state.conversationFaviconStatusById?.[chatId] ?? null : null
  return {
    displayTitle: conversation
      ? normalizeChatChromeTitle(conversation.label)
      : CHAT_NOT_FOUND_CHROME_TITLE,
    displayTitleSource: 'chat',
    ...(faviconStatus ? { faviconStatus } : {}),
    ...(faviconStatus === 'done' && state.faviconBadgeColor ? { faviconBadgeColor: state.faviconBadgeColor } : {}),
  }
}

export function deriveChatAddressBarDisplayMetadata(
  rawUrl: string | undefined | null,
  state: ChatTabDisplayState,
  browserTabId?: number | null,
): ChatAddressBarDisplayMetadata | null {
  if (!isChatPageUrl(rawUrl)) return null

  const chatId = parseChatPageUrl(rawUrl)
  const match = findChatTabConversationMatch(chatId, state)
  const displayTitle = !chatId
    ? DEFAULT_CHAT_CHROME_TITLE
    : match
      ? normalizeChatChromeTitle(match.conversation.label)
      : CHAT_NOT_FOUND_CHROME_TITLE
  const displaySubtitle = getChatProjectFolderLabel(chatId, match, state, browserTabId)
  const projectPath = getChatProjectPath(chatId, match, state, browserTabId)

  return {
    displayTitle,
    displaySubtitle,
    projectPath,
  }
}
