import type { BrowserTabContext, ChatAttachment, MentionContextDescriptor } from '@inspector/contracts'
import type {
  BrowserShellBrowserViewContext,
  BrowserShellRuntimeSelection,
} from '@shared/chat/contracts'
import {
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
  parsePiCodexIntelligenceLevel,
  parsePiCodexSpeed,
} from '@shared/pi/codex-runtime-settings'
import type { BrowserTabFaviconStatus } from '@renderer/features/tabs/lib/browser-tab-display-metadata'
import {
  clampRuntimeIntelligenceLevelForRuntimeModel,
  clampRuntimeSpeedForRuntimeModel,
  credentialSourceForRuntimeModel,
  defaultModelForProvider,
} from '../runtime/browser-shell-runtime-provider-data'
import {
  normalizeBrowserShellRuntimeProvider,
  resolveBrowserShellRuntimeSelection,
} from '../runtime/browser-shell-runtime-selection'
import {
  loadInitialChatConversationsState,
  type ChatConversationsState,
} from '../context/chat-conversations-state'
import type { ChatPanelMode } from '../context/chat-panel-context'
import type { ChatHostReducerDeps } from './browser-shell-chat-host-reducer'

export interface BrowserShellHostBrowserTab {
  tabId: number
  browserTabId?: number
  title: string
  url: string
  favicon?: string
  active: boolean
}

export type RuntimeSelectionByConversationId = Record<
  string,
  Partial<BrowserShellRuntimeSelection>
>

export type BrowserShellChatHostState = ChatConversationsState & {
  activeBrowserTabId: number | null
  activeBrowserViewContext: BrowserShellBrowserViewContext | null
  activeConversationIdByBrowserViewId: Record<string, string>
  modeByBrowserViewId: Record<string, ChatPanelMode>
  modeByBrowserTabId: Record<number, ChatPanelMode>
  pendingSeedByBrowserTabId: Record<number, string | null>
  pendingSeedMentionContextsByBrowserTabId: Record<number, MentionContextDescriptor[]>
  pendingSeedHtmlContentByBrowserTabId: Record<number, string | undefined>
  pendingSeedImageAttachmentsByBrowserTabId: Record<number, ChatAttachment[]>
  browserTabs: BrowserShellHostBrowserTab[]
  runtimeByConversationId: RuntimeSelectionByConversationId
  runtimeSelectionRevision: number
  dismissedCurrentTabByConversationId: Record<string, true>
  displayedCurrentTabByConversationId: Record<
    string,
    { url: string; title: string; tabId?: string; favicon?: string }
  >
  conversationFaviconStatusById: Record<
    string,
    BrowserTabFaviconStatus | null | undefined
  >
  conversationHoverPreviewTextById: Record<string, string | null | undefined>
}

export const CHAT_HOST_REDUCER_DEPS: ChatHostReducerDeps = {
  normalizeRuntimeProvider: normalizeBrowserShellRuntimeProvider,
  defaultModelForProvider,
  credentialSourceForRuntimeModel,
  defaultIntelligenceLevel: PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  defaultSpeed: PI_CODEX_DEFAULT_SPEED,
  normalizeIntelligenceLevel: (level, model) => (
    model
      ? clampRuntimeIntelligenceLevelForRuntimeModel(model, level)
      : parsePiCodexIntelligenceLevel(level)
  ),
  normalizeSpeed: (speed, model) => (
    model ? clampRuntimeSpeedForRuntimeModel(model, speed) : parsePiCodexSpeed(speed)
  ),
}

export function createInitialBrowserShellChatHostState(): BrowserShellChatHostState {
  const persisted = loadInitialChatConversationsState()
  const runtimeByConversationId = { ...persisted.runtimeByConversationId }
  for (const [conversationId, status] of Object.entries(persisted.runtimeStatusByConversationId)) {
    if (status !== 'conversation-scoped') continue
    // Legacy storage could contain only a partial patch. Materialize it once
    // without consulting the user's current defaults so restored chats cannot
    // drift when those defaults change later.
    runtimeByConversationId[conversationId] = resolveBrowserShellRuntimeSelection({
      patch: runtimeByConversationId[conversationId],
    })
  }
  return {
    ...persisted,
    activeBrowserTabId: null,
    activeBrowserViewContext: null,
    activeConversationIdByBrowserViewId: {},
    modeByBrowserViewId: {},
    modeByBrowserTabId: {},
    pendingSeedByBrowserTabId: {},
    pendingSeedMentionContextsByBrowserTabId: {},
    pendingSeedHtmlContentByBrowserTabId: {},
    pendingSeedImageAttachmentsByBrowserTabId: {},
    browserTabs: [],
    runtimeByConversationId,
    runtimeSelectionRevision: 0,
    dismissedCurrentTabByConversationId: persisted.dismissedCurrentTabByConversationId ?? {},
    displayedCurrentTabByConversationId: persisted.displayedCurrentTabByConversationId ?? {},
    conversationFaviconStatusById: {},
    conversationHoverPreviewTextById: {},
  }
}

export function browserTabContextFromHostTab(
  tab: BrowserShellHostBrowserTab,
): BrowserTabContext {
  return {
    tabId: String(tab.tabId),
    title: tab.title || 'Untitled',
    url: tab.url || '',
    ...(tab.favicon ? { favicon: tab.favicon } : {}),
  }
}
