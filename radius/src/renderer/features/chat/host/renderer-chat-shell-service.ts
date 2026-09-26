import { buildRadiusCoreChatPageUrl, parseChatPageUrl } from '@shared/chat/chat-url'
import { getBrowserShellConversationScopeId } from '@shared/chat/conversation-scope'
import type { BrowserShellBrowserViewContext } from '@shared/chat/contracts'
import type { ChatPanelMode } from '../context/chat-panel-context'
import type { ActiveConversationIdentity } from '../context/chat-conversations-state'
import type { TabFinderTargetState } from '@renderer/features/tabs/lib/tab-finder-target'
import { DEFAULT_CHAT_CHROME_TITLE } from '@renderer/features/tabs/lib/browser-tab-title'
import {
  browserShellTabExtrasStore,
  type BrowserShellTabExtras,
} from '@renderer/features/tabs/state/tab-extras-store'
import { findConversationById } from './browser-shell-chat-host-selectors'
import type { BrowserShellChatHostState } from './browser-shell-chat-host-state'
import { rendererChatHostStore } from './renderer-chat-host-store'
import type { NativeBrowserShellChatPanelCommand } from '@shared/native-shell/contracts'

export interface RendererChatPanelCommandIdentity {
  surfaceId: string
  browserViewId: string
  conversationId: string
}

export interface RendererChatPanelTabCommands {
  tabs: readonly { tabId: number; url: string }[]
  splitTabWithTab: (tabId: number, direction?: 'left' | 'right', options?: { anchorTabId?: number }) => Promise<void>
  splitTabWithUrl: (url: string, direction?: 'left' | 'right', options?: { anchorTabId?: number | null }) => Promise<number | null>
}
import {
  rendererChatConversationService,
  type RendererChatPanelCommands,
} from './renderer-chat-conversation-service'

export function shouldPreserveActiveStreamingChat(input: {
  activeConversationId: string | null
  activeTabUrl: string | null
  mode: ChatPanelMode
  status: string | null | undefined
}): boolean {
  return Boolean(
    input.activeConversationId
    && input.status === 'streaming'
    && (
      input.mode === 'fullscreen'
      || parseChatPageUrl(input.activeTabUrl) === input.activeConversationId
    ),
  )
}

export interface RendererChatShellSnapshot {
  mode: ChatPanelMode
  activeBrowserTabId: number | null
  activeBrowserViewId: string | null
  activeBrowserViewContext: BrowserShellBrowserViewContext | null
  activeConversationId: string | null
  surfaceId: string | null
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

function activeBrowserViewId(state: BrowserShellChatHostState): string | null {
  if (state.activeBrowserViewContext) return state.activeBrowserViewContext.id
  return state.activeBrowserTabId === null
    ? null
    : `tab-slot:browser-tab:${state.activeBrowserTabId}`
}

function panelMode(state: BrowserShellChatHostState): ChatPanelMode {
  const viewId = activeBrowserViewId(state)
  if (viewId === null) return 'closed'
  return state.modeByBrowserViewId[viewId] ?? (
    state.activeBrowserTabId === null
      ? 'closed'
      : state.modeByBrowserTabId[state.activeBrowserTabId] ?? 'closed'
  )
}

function isChatPageContextUrl(rawUrl: string | undefined): boolean {
  return /^radius:\/\/chat(?:[/?#]|$)/i.test(rawUrl?.trim() ?? '')
}

function browserTabUrl(
  state: BrowserShellChatHostState,
  browserTabId: number,
): string | undefined {
  return state.browserTabs.find((tab) => tab.tabId === browserTabId)?.url
}

function preferredSideChatOwnerTabId(
  state: BrowserShellChatHostState,
  requestedTabId: number,
  browserViewContext: BrowserShellBrowserViewContext,
): number {
  if (!isChatPageContextUrl(browserTabUrl(state, requestedTabId))) return requestedTabId
  return browserViewContext.visibleBrowserTabIds.find((tabId) => (
    tabId !== requestedTabId
    && !isChatPageContextUrl(browserTabUrl(state, tabId))
    && Boolean(browserTabUrl(state, tabId)?.trim())
  )) ?? requestedTabId
}

function activeConversationId(
  state: BrowserShellChatHostState,
  tabExtrasById: Record<number, BrowserShellTabExtras | undefined>,
): string | null {
  const viewId = activeBrowserViewId(state)
  const browserViewContext = state.activeBrowserViewContext
  const viewConversationId = viewId
    ? state.activeConversationIdByBrowserViewId[viewId]
    : undefined
  const rawBrowserTabId = browserViewContext?.focusedBrowserTabId
    ?? browserViewContext?.visibleBrowserTabIds[0]
    ?? state.activeBrowserTabId
  if (rawBrowserTabId === null || rawBrowserTabId === undefined) return null
  const browserTabId = viewConversationId && browserViewContext
    ? preferredSideChatOwnerTabId(state, rawBrowserTabId, browserViewContext)
    : rawBrowserTabId
  const conversationId = viewConversationId
    ?? state.activeConversationIdByBrowserTabId[browserTabId]
  if (!conversationId) return null
  const extras = tabExtrasById[browserTabId] ?? state.tabExtrasById[browserTabId]
  const preferredScopeId = getBrowserShellConversationScopeId({
    browserTabId,
    profileId: extras?.profileId,
    projectPath: extras?.projectPath,
    browsingSessionId: extras?.browsingSessionId,
  })
  return findConversationById(state, conversationId, preferredScopeId)?.conversation.id ?? null
}

/**
 * Native-shell projection of renderer chat application state.
 *
 * State, Finder projection, and panel commands come directly from
 * renderer-window services. No native-shell command depends on React lifetime.
 */
export class RendererChatShellService {
  private snapshot: RendererChatShellSnapshot = {
    mode: 'closed',
    activeBrowserTabId: null,
    activeBrowserViewId: null,
    activeBrowserViewContext: null,
    activeConversationId: null,
    surfaceId: null,
    preserveActiveStreamingChat: false,
    projectsById: {},
    revision: 0,
  }
  private readonly listeners = new Set<() => void>()
  private readonly unsubscribers: Array<() => void>

  constructor(
    private readonly chatState: RendererChatHostStateSource | null = null,
    private readonly tabExtras: RendererChatTabExtrasSource | null = null,
    private readonly panelCommands: Pick<
      typeof rendererChatConversationService,
      | 'clearPendingSeedForBrowserTab'
      | 'close'
      | 'createConversationForBrowserView'
      | 'openDocked'
      | 'selectConversationForTab'
    > | null = null,
    private readonly stopSession: (
      scopeId: string,
      sessionId: string,
      cwdPath?: string,
    ) => Promise<void> = async (scopeId, sessionId, cwdPath) => {
      const { stopBrowserShellChatSession } = await import('./browser-shell-chat-session-control')
      stopBrowserShellChatSession(scopeId, sessionId, cwdPath, { showStoppedNotice: false })
    },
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

  readonly openDocked: RendererChatPanelCommands['openDocked'] = (
    seedPrompt,
    browserTabId,
    browserViewContext,
  ) => this.panelCommands?.openDocked(seedPrompt, browserTabId, browserViewContext) ?? null

  readonly close: RendererChatPanelCommands['close'] = () => (
    this.panelCommands?.close() ?? false
  )

  readonly executePanelCommand = async (
    command: NativeBrowserShellChatPanelCommand,
    identity: RendererChatPanelCommandIdentity,
    tabs: RendererChatPanelTabCommands,
  ): Promise<boolean> => {
    const snapshot = this.getSnapshot()
    if (
      snapshot.mode === 'closed' ||
      snapshot.surfaceId !== identity.surfaceId ||
      snapshot.activeBrowserViewId !== identity.browserViewId ||
      snapshot.activeConversationId !== identity.conversationId ||
      !this.panelCommands
    ) return false
    if (command === 'close') return this.panelCommands.close()
    if (snapshot.mode !== 'docked') return false

    const active = this.resolveActiveConversation()
    const state = this.chatState?.getSnapshot()
    if (!active || !state) return false
    const context = state.activeBrowserViewContext
      ?? { id: identity.browserViewId, slotId: identity.browserViewId, focusedBrowserTabId: active.browserTabId, visibleBrowserTabIds: [active.browserTabId] }
    const extras = this.tabExtras?.getSnapshot()[active.browserTabId]
      ?? state.tabExtrasById[active.browserTabId]
    const workspace = active.conversation.workspace
    const project = active.conversation.projectId
      ? state.projectsById[active.conversation.projectId]
      : null
    const request = {
      browserTabId: active.browserTabId,
      profileId: extras?.profileId,
      projectPath: project?.rootPath ?? (workspace?.kind === 'project' ? workspace.cwdPath : extras?.projectPath),
      projectLabel: project?.label ?? extras?.projectLabel,
      browsingSessionId: extras?.browsingSessionId,
      persistenceRootPath: project?.rootPath ?? extras?.persistenceRootPath,
      label: DEFAULT_CHAT_CHROME_TITLE,
    }

    if (command === 'new-chat') {
      await this.stopSession(
        active.scopeId,
        active.conversation.id,
        request.projectPath,
      )
      this.panelCommands.clearPendingSeedForBrowserTab(active.browserTabId)
      return Boolean(this.panelCommands.createConversationForBrowserView(request, context, 'docked'))
    }

    const activeChatTab = tabs.tabs.find((tab) => parseChatPageUrl(tab.url) === active.conversation.id)
    if (activeChatTab) {
      if (!this.panelCommands.selectConversationForTab({
        ...request,
        browserTabId: activeChatTab.tabId,
        conversationId: active.conversation.id,
      })) return false
      await tabs.splitTabWithTab(activeChatTab.tabId, 'right', { anchorTabId: active.browserTabId })
      this.panelCommands.close()
      return true
    }
    const chatTabId = await tabs.splitTabWithUrl(
      buildRadiusCoreChatPageUrl(active.conversation.id),
      'right',
      { anchorTabId: active.browserTabId },
    )
    if (chatTabId === null) return false
    if (!this.panelCommands.selectConversationForTab({
      ...request,
      browserTabId: chatTabId,
      conversationId: active.conversation.id,
    })) return false
    this.panelCommands.close()
    return true
  }

  dispose(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe()
  }

  private resolveActiveConversation(): ActiveConversationIdentity | null {
    const state = this.chatState?.getSnapshot()
    const tabExtrasById = this.tabExtras?.getSnapshot()
    if (!state || !tabExtrasById) return null
    const conversationId = activeConversationId(state, tabExtrasById)
    const browserViewContext = state.activeBrowserViewContext
    const browserTabId = browserViewContext?.focusedBrowserTabId
      ?? browserViewContext?.visibleBrowserTabIds[0]
      ?? state.activeBrowserTabId
    if (!conversationId || browserTabId === null || browserTabId === undefined) return null
    const ownerTabId = browserViewContext
      ? preferredSideChatOwnerTabId(state, browserTabId, browserViewContext)
      : browserTabId
    const extras = tabExtrasById[ownerTabId] ?? state.tabExtrasById[ownerTabId]
    const found = findConversationById(state, conversationId, getBrowserShellConversationScopeId({
      browserTabId: ownerTabId,
      profileId: extras?.profileId,
      projectPath: extras?.projectPath,
      browsingSessionId: extras?.browsingSessionId,
    }))
    return found ? { browserTabId: ownerTabId, scopeId: found.scopeId, conversation: found.conversation, browserViewContext } : null
  }

  private readonly refresh = (): void => {
    const state = this.chatState?.getSnapshot()
    const tabExtrasById = this.tabExtras?.getSnapshot()
    if (!state || !tabExtrasById) return
    const browserViewId = activeBrowserViewId(state)
    const activeConversation = this.resolveActiveConversation()
    const conversationId = activeConversation?.conversation.id ?? null
    const requestedMode = panelMode(state)
    const mode = requestedMode !== 'closed' && browserViewId && conversationId
      ? requestedMode
      : 'closed'
    const surfaceId = mode === 'closed' ? null : `sidechat:${browserViewId}`
    const activeTabUrl = state.activeBrowserTabId === null
      ? null
      : browserTabUrl(state, state.activeBrowserTabId) ?? null
    const next = {
      mode,
      activeBrowserTabId: mode === 'closed' ? null : activeConversation?.browserTabId ?? null,
      activeBrowserViewId: mode === 'closed' ? null : browserViewId,
      activeBrowserViewContext: mode === 'closed'
        ? null
        : activeConversation?.browserViewContext ?? state.activeBrowserViewContext,
      activeConversationId: mode === 'closed' ? null : conversationId,
      surfaceId,
      preserveActiveStreamingChat: shouldPreserveActiveStreamingChat({
        activeConversationId: conversationId,
        activeTabUrl,
        mode,
        status: conversationId
          ? state.conversationFaviconStatusById[conversationId]
          : null,
      }),
      projectsById: state.projectsById,
    }
    if (
      this.snapshot.mode === next.mode
      && this.snapshot.activeBrowserTabId === next.activeBrowserTabId
      && this.snapshot.activeBrowserViewId === next.activeBrowserViewId
      && this.snapshot.activeBrowserViewContext === next.activeBrowserViewContext
      && this.snapshot.activeConversationId === next.activeConversationId
      && this.snapshot.surfaceId === next.surfaceId
      && this.snapshot.preserveActiveStreamingChat === next.preserveActiveStreamingChat
      && this.snapshot.projectsById === next.projectsById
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
  rendererChatConversationService,
)
