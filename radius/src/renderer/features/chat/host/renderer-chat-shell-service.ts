import { parseChatPageUrl } from '@shared/chat/chat-url'
import type { TabFinderTargetState } from '@renderer/features/tabs/lib/tab-finder-target'
import {
  browserShellTabExtrasStore,
  type BrowserShellTabExtras,
} from '@renderer/features/tabs/state/tab-extras-store'
import type { BrowserShellChatHostState } from './browser-shell-chat-host-state'
import { rendererChatHostStore } from './renderer-chat-host-store'

export function shouldPreserveActiveStreamingChat(input: {
  activeConversationId: string | null
  activeTabUrl: string | null
  status: string | null | undefined
}): boolean {
  return Boolean(
    input.activeConversationId &&
    input.status === 'streaming' &&
    parseChatPageUrl(input.activeTabUrl) === input.activeConversationId,
  )
}

export interface RendererChatShellSnapshot {
  preserveActiveStreamingChat: boolean
  projectsById: TabFinderTargetState['projectsById']
  revision: number
}

interface RendererChatHostStateSource {
  getSnapshot: () => BrowserShellChatHostState
  subscribe: (listener: () => void) => () => void
}

interface RendererChatTabExtrasSource {
  getSnapshot: () => Record<number, BrowserShellTabExtras | undefined>
  subscribe: (listener: () => void) => () => void
}

const EMPTY_FINDER_TARGET_STATE: TabFinderTargetState = {
  conversationsByScopeId: {},
  conversationHistoryByScopeId: {},
  projectsById: {},
  tabExtrasById: {},
}

/**
 * Native-shell projection of renderer chat application state.
 *
 * Project state and Finder projection come directly from
 * renderer-window services. No native-shell command depends on React lifetime.
 */
export class RendererChatShellService {
  private snapshot: RendererChatShellSnapshot = {
    preserveActiveStreamingChat: false,
    projectsById: {},
    revision: 0,
  }
  private readonly listeners = new Set<() => void>()
  private readonly unsubscribers: Array<() => void>

  constructor(
    private readonly chatState: RendererChatHostStateSource | null = null,
    private readonly tabExtras: RendererChatTabExtrasSource | null = null,
  ) {
    this.unsubscribers = chatState && tabExtras
      ? [chatState.subscribe(this.refresh), tabExtras.subscribe(this.refresh)]
      : []
    this.refresh()
  }

  readonly getSnapshot = (): RendererChatShellSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getFinderTargetState = (): TabFinderTargetState => {
    const state = this.chatState?.getSnapshot()
    if (!state) return EMPTY_FINDER_TARGET_STATE
    return {
      conversationsByScopeId: state.conversationsByScopeId,
      conversationHistoryByScopeId: state.conversationHistoryByScopeId,
      projectsById: state.projectsById,
      tabExtrasById: this.tabExtras?.getSnapshot() ?? state.tabExtrasById,
    }
  }

  dispose(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe()
  }

  private readonly refresh = (): void => {
    const state = this.chatState?.getSnapshot()
    const tabExtrasById = this.tabExtras?.getSnapshot()
    if (!state || !tabExtrasById) return
    const activeTabId = state.activeBrowserTabId
    const activeTabUrl = state.browserTabs.find((tab) => tab.tabId === activeTabId)?.url ?? null
    const activeConversationId = parseChatPageUrl(activeTabUrl) ?? (activeTabId === null
      ? null
      : tabExtrasById[activeTabId]?.activeConversationId
        ?? state.activeConversationIdByBrowserTabId[activeTabId]
        ?? null)
    const next = {
      projectsById: state.projectsById,
      preserveActiveStreamingChat: shouldPreserveActiveStreamingChat({
        activeConversationId,
        activeTabUrl,
        status: activeConversationId ? state.conversationFaviconStatusById[activeConversationId] : null,
      }),
    }
    if (
      this.snapshot.projectsById === next.projectsById &&
      this.snapshot.preserveActiveStreamingChat === next.preserveActiveStreamingChat
    ) return
    this.snapshot = {
      ...next,
      revision: this.snapshot.revision + 1,
    }
    for (const listener of this.listeners) listener()
  }
}

export const rendererChatShellService = new RendererChatShellService(
  rendererChatHostStore,
  browserShellTabExtrasStore,
)
