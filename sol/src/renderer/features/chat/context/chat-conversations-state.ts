import type { BrowserShellTabExtras } from '@renderer/features/tabs/state/tab-extras-store'
import type { BrowserShellWorkspaceKind } from '@shared/worktrees/contracts'
import {
  migrateChatProjectsState,
} from '../lib/chat-project-domain.ts'

export type ProjectRecord = {
  id: string
  rootPath: string
  label: string
  kind?: BrowserShellWorkspaceKind
  workspaceId?: string
  sourceProjectPath?: string
  createdAt: number
  lastUsedAt: number
}

export type ConversationWorkspace =
  | { kind: 'project'; cwdPath: string; projectId: string }
  | { kind: 'scratch'; scratchId: string; cwdPath?: string; persistenceRootPath?: string }

export type BrowserShellChatConversation = {
  id: string
  label: string
  createdAt: number
  lastUsedAt: number
  lastMessageAt?: number
  inputState?: {
    inputValue: string
    inputHtmlValue?: string | undefined
  }
  projectId?: string
  workspace?: ConversationWorkspace
}

export type BrowserShellChatTabExtras = BrowserShellTabExtras

export type EnsureConversationRequest = {
  browserTabId: number
  profileId?: string | null
  projectPath?: string | null
  projectLabel?: string | null
  browsingSessionId?: string | null
  persistenceRootPath?: string | null
  label?: string
}

export type ActiveConversationIdentity = {
  browserTabId: number
  scopeId: string
  conversation: BrowserShellChatConversation
}

export type ChatConversationsState = {
  projectsById: Record<string, ProjectRecord>
  conversationsByScopeId: Record<string, BrowserShellChatConversation[]>
  conversationHistoryByScopeId: Record<string, BrowserShellChatConversation[]>
  activeConversationIdByBrowserTabId: Record<number, string>
  tabExtrasById: Record<number, BrowserShellChatTabExtras>
}

const STORAGE_KEY = 'browser-shell.chat.host.v2'

export const MAX_OPEN_CONVERSATIONS_PER_SCOPE = 5

export function createEmptyChatConversationsState(): ChatConversationsState {
  return {
    projectsById: {},
    conversationsByScopeId: {},
    conversationHistoryByScopeId: {},
    activeConversationIdByBrowserTabId: {},
    tabExtrasById: {},
  }
}

export function generateConversationId(_browserTabId: number): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return `chat:${random}`
}

export function loadInitialChatConversationsState(): ChatConversationsState {
  if (typeof window === 'undefined') {
    return createEmptyChatConversationsState()
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return createEmptyChatConversationsState()
    }
    const parsed = JSON.parse(raw) as Partial<ChatConversationsState>
    return migrateChatProjectsState({
      projectsById:
        parsed.projectsById && typeof parsed.projectsById === 'object'
          ? parsed.projectsById
          : {},
      conversationsByScopeId:
        parsed.conversationsByScopeId && typeof parsed.conversationsByScopeId === 'object'
          ? parsed.conversationsByScopeId
          : {},
      conversationHistoryByScopeId:
        parsed.conversationHistoryByScopeId && typeof parsed.conversationHistoryByScopeId === 'object'
          ? parsed.conversationHistoryByScopeId
          : {},
      activeConversationIdByBrowserTabId: {},
      tabExtrasById:
        parsed.tabExtrasById && typeof parsed.tabExtrasById === 'object'
          ? Object.fromEntries(
              Object.entries(parsed.tabExtrasById)
                .map(([key, value]) => {
                  const { activeConversationId: _sessionOnlyActiveConversationId, ...rest } = value
                  return [Number(key), rest]
                })
                .filter(([key, value]) => Number.isFinite(key) && typeof value === 'object' && value !== null),
            )
          : {},
    })
  } catch {
    return createEmptyChatConversationsState()
  }
}

export function persistChatConversationsState(state: ChatConversationsState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Persistence is best-effort; chat still works in memory.
  }
}

export function shouldUseLegacyDefaultConversation(): boolean {
  return false
}

export function markLegacyDefaultConversationMigrated(): void {
  // Browser-shell chat storage was intentionally reset for the host
  // rearchitecture. Legacy default conversations are not migrated.
}

export function dedupeConversations(
  conversations: BrowserShellChatConversation[],
): BrowserShellChatConversation[] {
  const byId = new Map<string, BrowserShellChatConversation>()
  for (const conversation of conversations) {
    byId.set(conversation.id, { ...byId.get(conversation.id), ...conversation })
  }
  return Array.from(byId.values())
}

export function splitOpenAndHistory(conversations: BrowserShellChatConversation[]): {
  open: BrowserShellChatConversation[]
  overflow: BrowserShellChatConversation[]
} {
  const sorted = dedupeConversations(conversations)
    .slice()
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
  return {
    open: sorted.slice(0, MAX_OPEN_CONVERSATIONS_PER_SCOPE),
    overflow: sorted.slice(MAX_OPEN_CONVERSATIONS_PER_SCOPE),
  }
}
