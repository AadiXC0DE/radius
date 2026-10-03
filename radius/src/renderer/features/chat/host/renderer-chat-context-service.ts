import type { BrowserTabContext } from '@inspector/contracts'
import type { BrowserShellChatCapabilities } from '@shared/chat/capabilities'
import type {
  BrowserShellBrowserViewContext,
  BrowserShellRuntimeSelection,
  BrowserShellSurfaceMode,
} from '@shared/chat/contracts'
import type { BrowserShellWorkspaceKind } from '@shared/worktrees/contracts'
import { browserShellTabExtrasStore } from '@renderer/features/tabs/state/tab-extras-store'
import { capabilitiesForRuntimeProvider } from '../runtime/browser-shell-runtime-provider-data'
import type { ActiveConversationIdentity } from '../context/chat-conversations-state'
import { getProjectForConversation } from '../lib/chat-project-domain'
import { dismissedCurrentTabKey } from './browser-shell-chat-host-reducer'
import {
  scopeRootForConversation,
  toBrowserTabContext,
} from './browser-shell-chat-host-selectors'
import type {
  BrowserShellChatHostState,
  BrowserShellHostBrowserTab,
} from './browser-shell-chat-host-state'
import { rendererChatHostStore } from './renderer-chat-host-store'
import { rendererChatRuntimeService } from './renderer-chat-runtime-service'

export interface BrowserShellChatIdentity {
  browserTabId: number
  conversationId: string
  sessionId: string
  scopeId: string
  profileId?: string | null
  projectId?: string | null
  projectPath?: string | null
  projectLabel?: string | null
  workspaceKind?: BrowserShellWorkspaceKind | null
  workspaceId?: string | null
  sourceProjectPath?: string | null
  browsingSessionId?: string | null
  workspaceRootPath?: string | null
  persistenceRootPath: string
  cwdPath?: string
}

export interface BrowserShellChatContext {
  identity: BrowserShellChatIdentity
  runtime: BrowserShellRuntimeSelection
  surfaceMode?: BrowserShellSurfaceMode
  currentBrowserTab?: BrowserTabContext
  visibleBrowserTabs?: BrowserTabContext[]
  browserViewContext?: BrowserShellBrowserViewContext
  openBrowserTabs: BrowserTabContext[]
  browserUrl?: string
  capabilities: BrowserShellChatCapabilities
}

interface RendererChatContextStateSource {
  getSnapshot: () => BrowserShellChatHostState
}

interface RendererChatContextTabExtrasSource {
  getExtras: typeof browserShellTabExtrasStore.getExtras
}

interface RendererChatContextRuntimeSource {
  getRuntimeSelection: (conversationId?: string | null) => BrowserShellRuntimeSelection
}

function isImplicitBrowserContextEligibleUrl(rawUrl: string | undefined): boolean {
  return Boolean(rawUrl?.trim())
}

function isImplicitBrowserContextEligibleTab(
  tab: BrowserTabContext | undefined,
): tab is BrowserTabContext {
  return Boolean(tab && isImplicitBrowserContextEligibleUrl(tab.url))
}

/** Resolves page, project, runtime, and surface context from renderer-window stores. */
export class RendererChatContextService {
  constructor(
    private readonly state: RendererChatContextStateSource = rendererChatHostStore,
    private readonly tabExtras: RendererChatContextTabExtrasSource = browserShellTabExtrasStore,
    private readonly runtime: RendererChatContextRuntimeSource = rendererChatRuntimeService,
  ) {}

  readonly resolveChatContext = (
    identity: ActiveConversationIdentity | null | undefined,
    options?: { browserTabs?: readonly BrowserShellHostBrowserTab[] },
  ): BrowserShellChatContext | null => {
    if (!identity) return null
    const state = this.state.getSnapshot()
    const extras = this.tabExtras.getExtras(identity.browserTabId)
      ?? state.tabExtrasById[identity.browserTabId]
    const project = getProjectForConversation(identity.conversation, state.projectsById)
    const projectPath = project?.rootPath ?? (identity.conversation.workspace?.kind === 'project'
      ? identity.conversation.workspace.cwdPath
      : identity.conversation.workspace
        ? undefined
        : extras?.projectPath)
    const roots = scopeRootForConversation({
      conversationId: identity.conversation.id,
      browserTabId: identity.browserTabId,
      profileId: extras?.profileId,
      projectPath,
      browsingSessionId: extras?.browsingSessionId,
      persistenceRootPath: extras?.persistenceRootPath,
      workspace: identity.conversation.workspace,
    })
    const openBrowserTabs = (options?.browserTabs ?? state.browserTabs).map(toBrowserTabContext)
    const matchedTab = openBrowserTabs.find((tab) => tab.tabId === String(identity.browserTabId))
    const browserViewContext = identity.browserViewContext ?? state.activeBrowserViewContext ?? undefined
    const visibleTabIdSet = new Set((browserViewContext?.visibleBrowserTabIds ?? []).map(String))
    const visibleBrowserTabs = openBrowserTabs.filter((tab) => visibleTabIdSet.has(String(tab.tabId)))
    const focusedVisibleTab = browserViewContext?.focusedBrowserTabId === undefined
      || browserViewContext.focusedBrowserTabId === null
      ? undefined
      : visibleBrowserTabs.find((tab) => tab.tabId === String(browserViewContext.focusedBrowserTabId))
    const dismissedMap = state.dismissedCurrentTabByConversationId
    const dismissedGroup = Boolean(dismissedMap[identity.conversation.id])
    const isBrowserTabDismissed = (tab: BrowserTabContext | undefined): boolean => {
      if (!tab) return false
      const numericTabId = Number(tab.tabId)
      return Number.isFinite(numericTabId)
        && Boolean(dismissedMap[dismissedCurrentTabKey(identity.conversation.id, numericTabId)])
    }
    const overrideTab = state.displayedCurrentTabByConversationId[identity.conversation.id]
    const overrideBrowserTab = overrideTab
      ? (() => {
          const tabId = overrideTab.tabId ?? String(identity.browserTabId)
          if (browserViewContext && !visibleTabIdSet.has(tabId)) return undefined
          const known = openBrowserTabs.find((tab) => tab.tabId === tabId)
          const favicon = overrideTab.favicon ?? known?.favicon
          return {
            tabId,
            ...(known?.browserTabId !== undefined ? { browserTabId: known.browserTabId } : {}),
            title: overrideTab.title,
            url: overrideTab.url,
            ...(favicon ? { favicon } : {}),
          }
        })()
      : undefined
    const eligibleVisibleTabs = visibleBrowserTabs
      .filter(isImplicitBrowserContextEligibleTab)
      .filter((tab) => !isBrowserTabDismissed(tab))
    const currentBrowserTab = dismissedGroup
      ? undefined
      : [overrideBrowserTab, focusedVisibleTab, ...eligibleVisibleTabs, matchedTab]
          .filter((tab) => !isBrowserTabDismissed(tab))
          .find(isImplicitBrowserContextEligibleTab)
    const implicitVisibleBrowserTabs = dismissedGroup ? undefined : eligibleVisibleTabs
    // Cards can retain their prior title/URL while navigation settles. The
    // harness must still target the live URL and native browser identity.
    const liveCurrentTab = currentBrowserTab
      ? openBrowserTabs.find((tab) => tab.tabId === currentBrowserTab.tabId)
      : undefined
    const runtime = this.runtime.getRuntimeSelection(identity.conversation.id)
    const agentExecutionMode = project ? 'project' : runtime.agentExecutionMode
    return {
      identity: {
        browserTabId: identity.browserTabId,
        conversationId: identity.conversation.id,
        sessionId: identity.conversation.id,
        scopeId: identity.scopeId,
        profileId: extras?.profileId,
        projectId: project?.id ?? identity.conversation.projectId,
        projectPath,
        projectLabel: project?.label ?? extras?.projectLabel,
        workspaceKind: project?.kind ?? extras?.workspaceKind,
        workspaceId: project?.workspaceId ?? extras?.workspaceId,
        sourceProjectPath: project?.sourceProjectPath ?? extras?.sourceProjectPath,
        browsingSessionId: extras?.browsingSessionId,
        workspaceRootPath: roots.workspaceRootPath,
        persistenceRootPath: roots.persistenceRootPath,
        cwdPath: roots.cwdPath,
      },
      runtime: { ...runtime, agentExecutionMode },
      surfaceMode: 'chat-page',
      currentBrowserTab,
      visibleBrowserTabs: implicitVisibleBrowserTabs,
      browserViewContext,
      openBrowserTabs,
      browserUrl: liveCurrentTab?.url || currentBrowserTab?.url,
      capabilities: capabilitiesForRuntimeProvider(runtime.provider),
    }
  }
}

export const rendererChatContextService = new RendererChatContextService()
