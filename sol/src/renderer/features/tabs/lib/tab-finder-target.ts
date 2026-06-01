import { parseChatPageUrl } from '../../../../shared/chat/chat-url.ts'
import type {
  BrowserShellChatConversation,
  BrowserShellChatTabExtras,
  ProjectRecord,
} from '../../chat/context/chat-conversations-state'
import type { TabGroup } from '../groups/tab-groups'

type FinderTargetTab = {
  tabId: number
  url: string
}

export type TabFinderTargetState = {
  conversationsByScopeId: Record<string, readonly BrowserShellChatConversation[]>
  conversationHistoryByScopeId: Record<string, readonly BrowserShellChatConversation[]>
  projectsById: Record<string, ProjectRecord>
  tabExtrasById: Record<number, BrowserShellChatTabExtras | undefined>
}

function cleanPath(path: string | null | undefined): string | null {
  const trimmed = path?.trim()
  return trimmed ? trimmed : null
}

function findConversationById(
  state: TabFinderTargetState,
  conversationId: string | null | undefined,
): BrowserShellChatConversation | null {
  if (!conversationId) return null
  for (const conversations of Object.values(state.conversationsByScopeId)) {
    const match = conversations.find((conversation) => conversation.id === conversationId)
    if (match) return match
  }
  for (const conversations of Object.values(state.conversationHistoryByScopeId)) {
    const match = conversations.find((conversation) => conversation.id === conversationId)
    if (match) return match
  }
  return null
}

function resolveProjectPathForConversation(
  conversation: BrowserShellChatConversation | null,
  projectsById: Record<string, ProjectRecord>,
): string | null {
  if (!conversation) return null
  const projectId = conversation.projectId ?? (
    conversation.workspace?.kind === 'project'
      ? conversation.workspace.projectId
      : null
  )
  if (!projectId) return null
  return cleanPath(projectsById[projectId]?.rootPath)
}

export function resolveFinderTargetForTab(
  tab: FinderTargetTab | null | undefined,
  state: TabFinderTargetState,
): string | null {
  if (!tab) return null

  const chatId = parseChatPageUrl(tab.url)
  const conversation = findConversationById(state, chatId)
  const conversationProjectPath = resolveProjectPathForConversation(conversation, state.projectsById)
  if (conversationProjectPath) return conversationProjectPath
  if (conversation?.workspace?.kind === 'scratch') return null

  return cleanPath(state.tabExtrasById[tab.tabId]?.projectPath)
}

export function resolveFinderTargetForGroup(
  group: TabGroup | null | undefined,
  state: TabFinderTargetState,
): string | null {
  if (group?.kind !== 'project-chat' || !group.projectId) return null
  return cleanPath(state.projectsById[group.projectId]?.rootPath)
}
