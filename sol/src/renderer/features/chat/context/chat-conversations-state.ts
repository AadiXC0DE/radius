import type { BrowserShellTabExtras } from '@renderer/features/tabs/state/tab-extras-store'
import type {
  BrowserShellBrowserViewContext,
  BrowserShellRuntimeSelection,
} from '@shared/chat/contracts'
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
  browserViewContext?: BrowserShellBrowserViewContext | null
}

export type ChatConversationsState = {
  projectsById: Record<string, ProjectRecord>
  conversationsByScopeId: Record<string, BrowserShellChatConversation[]>
  conversationHistoryByScopeId: Record<string, BrowserShellChatConversation[]>
  activeConversationIdByBrowserTabId: Record<number, string>
  tabExtrasById: Record<number, BrowserShellChatTabExtras>
  runtimeByConversationId: Record<string, Partial<BrowserShellRuntimeSelection>>
  /** The last user-committed provider/model selection; seeds new chats on every surface. */
  lastUsedRuntimeSelection: Partial<BrowserShellRuntimeSelection> | null
  dismissedCurrentTabByConversationId: Record<string, true>
  displayedCurrentTabByConversationId: Record<string, { url: string; title: string; tabId?: string }>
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
    runtimeByConversationId: {},
    lastUsedRuntimeSelection: null,
    dismissedCurrentTabByConversationId: {},
    displayedCurrentTabByConversationId: {},
  }
}

export const LAST_USED_RUNTIME_SELECTION_FIELDS = [
  'provider',
  'model',
  'credentialSource',
  'intelligenceLevel',
  'speed',
] as const satisfies readonly (keyof BrowserShellRuntimeSelection)[]

export function readLastUsedRuntimeSelection(value: unknown): Partial<BrowserShellRuntimeSelection> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const picked: Record<string, string> = {}
  for (const field of LAST_USED_RUNTIME_SELECTION_FIELDS) {
    const fieldValue = record[field]
    if (typeof fieldValue === 'string' && fieldValue) picked[field] = fieldValue
  }
  return Object.keys(picked).length > 0 ? picked as Partial<BrowserShellRuntimeSelection> : null
}

function readObjectRecord<T>(value: unknown): Record<string, T> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, T>
    : {}
}

function readRuntimeSelections(value: unknown): Record<string, Partial<BrowserShellRuntimeSelection>> {
  const record = readObjectRecord<unknown>(value)
  return Object.fromEntries(
    Object.entries(record).filter((entry): entry is [string, Partial<BrowserShellRuntimeSelection>] =>
      Boolean(entry[1] && typeof entry[1] === 'object' && !Array.isArray(entry[1]))
    ),
  )
}

function readDismissedCurrentTabState(value: unknown): Record<string, true> {
  const record = readObjectRecord<unknown>(value)
  return Object.fromEntries(
    Object.keys(record).map((key) => [key, true] as const),
  )
}

function readDisplayedCurrentTabState(value: unknown): Record<string, { url: string; title: string; tabId?: string }> {
  const record = readObjectRecord<unknown>(value)
  return Object.fromEntries(
    Object.entries(record)
      .map(([key, snapshot]) => {
        if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null
        const typed = snapshot as Record<string, unknown>
        const url = typeof typed.url === 'string' ? typed.url : ''
        const title = typeof typed.title === 'string' ? typed.title : ''
        const tabId = typeof typed.tabId === 'string' ? typed.tabId : undefined
        return url ? [key, { url, title, ...(tabId ? { tabId } : {}) }] as const : null
      })
      .filter((entry): entry is readonly [string, { url: string; title: string }] => entry !== null),
  )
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
      runtimeByConversationId: readRuntimeSelections(parsed.runtimeByConversationId),
      lastUsedRuntimeSelection: readLastUsedRuntimeSelection(parsed.lastUsedRuntimeSelection),
      dismissedCurrentTabByConversationId: readDismissedCurrentTabState(parsed.dismissedCurrentTabByConversationId),
      displayedCurrentTabByConversationId: readDisplayedCurrentTabState(parsed.displayedCurrentTabByConversationId),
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
