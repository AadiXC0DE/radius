import * as React from 'react'

import type { TearOutChatTransfer } from '@shared/tabs/tab-tearout'
import type { BrowserShellWorkspaceKind } from '@shared/worktrees/contracts'
import { isChatPageUrl, parseChatPageUrl } from '@shared/chat/chat-url'
import {
  getBrowserShellConversationScopeId,
  getBrowserShellConversationScopeKind,
  type BrowserShellConversationScopeKind,
} from '@shared/chat/conversation-scope'
import type { ChatAttachment, MentionContextDescriptor } from '@inspector/contracts'
import type {
  BrowserShellBrowserViewContext,
  BrowserShellChatConversationTitleUpdatedPayload,
  BrowserShellPermissionMode,
  BrowserShellRuntimeProvider as SharedBrowserShellRuntimeProvider,
  BrowserShellRuntimeSelection as SharedBrowserShellRuntimeSelection,
} from '@shared/chat/contracts'
import {
  DEFAULT_CHAT_CHROME_TITLE,
  getBrowserTabChromeTitle,
} from '@renderer/features/tabs/lib/browser-tab-title'
import type { BrowserTabFaviconStatus } from '@renderer/features/tabs/lib/browser-tab-display-metadata'
import type { TabFinderTargetState } from '@renderer/features/tabs/lib/tab-finder-target'
import { browserShellTabExtrasStore } from '@renderer/features/tabs/state/tab-extras-store'
import {
  rendererTabProductService,
  type RendererTabProductChatBinding,
} from '@renderer/features/tabs/runtime/renderer-tab-product-service'
import { rendererProfilesStore } from '@renderer/features/profiles/state/renderer-profiles-store'
import {
  findConversationById,
} from './browser-shell-chat-host-selectors'
import {
  createProjectRecord,
  getProjectForConversation,
  projectPathFromScopeId,
  projectWorkspaceTabExtras,
  scratchPersistenceRootForConversation,
  withProjectWorkspace,
  withScratchWorkspace,
} from '../lib/chat-project-domain'
import {
  createEmptyChatConversationsState,
  dedupeConversations,
  generateConversationId,
  splitOpenAndHistory,
  type ActiveConversationIdentity,
  type BrowserShellChatConversation,
  type BrowserShellChatConversationLabelUpdateOptions,
  type BrowserShellChatTabExtras,
  type EnsureConversationRequest,
} from '../context/chat-conversations-state'
import type { ChatPanelMode } from '../context/chat-panel-context'
import {
  isDismissedCurrentTabKeyForConversation,
} from './browser-shell-chat-host-reducer'
import {
  persistenceRootForConversation,
} from '../lib/conversation-persistence-root'
import {
  chatPageSurfaceBinding,
  fallbackBrowserViewContextForTab,
  normalizeConversationLabel,
  patchConversationLabel,
  preferredSideChatOwnerTabId,
  rendererChatConversationService,
  sideChatSurfaceBinding,
} from './renderer-chat-conversation-service'
import {
  rendererChatHostStore,
} from './renderer-chat-host-store'
import { rendererChatRuntimeService } from './renderer-chat-runtime-service'
import {
  rendererChatContextService,
  type BrowserShellChatContext,
} from './renderer-chat-context-service'
import type {
  BrowserShellChatHostState,
  BrowserShellHostBrowserTab,
} from './browser-shell-chat-host-state'

export type BrowserShellRuntimeProvider = SharedBrowserShellRuntimeProvider
export type BrowserShellRuntimeSelection = SharedBrowserShellRuntimeSelection

export type { BrowserShellPermissionMode }

export type {
  BrowserShellChatContext,
  BrowserShellChatIdentity,
} from './renderer-chat-context-service'

export type { BrowserShellHostBrowserTab } from './browser-shell-chat-host-state'

function logChatTitleDebug(stage: string, detail: Record<string, unknown> = {}): void {
  console.info('[browser-shell:chat-title-debug]', JSON.stringify({
    stage,
    atMs: Date.now(),
    ...detail,
  }))
}


function getActiveBrowserViewId(state: BrowserShellChatHostState): string | null {
  if (state.activeBrowserViewContext) return state.activeBrowserViewContext.id
  return state.activeBrowserTabId === null ? null : fallbackBrowserViewContextForTab(state.activeBrowserTabId).id
}

export type {
  ChatSurfaceBinding,
  ChatSurfaceKind,
} from './renderer-chat-conversation-service'

export type { BrowserShellChatHostState } from './browser-shell-chat-host-state'

/**
 * Reactive snapshot of the chat host. Consumers that subscribe via
 * `useChatHostState()` only re-render when these fields change — they
 * skip the action-only churn that used to come from being merged into a
 * single context value.
 */
export type ChatHostStateSnapshot = BrowserShellChatHostState & {
  mode: ChatPanelMode
  pendingSeed: string | null
  pendingSeedMentionContexts: MentionContextDescriptor[]
  pendingSeedHtmlContent?: string
  pendingSeedImageAttachments: ChatAttachment[]
  activeConversation: ActiveConversationIdentity | null
  activeChatContext: BrowserShellChatContext | null
}

export type ChatHostChromeStateSnapshot = Pick<
  BrowserShellChatHostState,
  | 'activeConversationIdByBrowserTabId'
  | 'conversationsByScopeId'
  | 'conversationHistoryByScopeId'
  | 'projectsById'
>

export interface ChatHostPanelStateSnapshot {
  activeBrowserTabId: number | null
  activeBrowserViewId: string | null
  activeConversationId: string | null
  mode: ChatPanelMode
}

/**
 * Stable action bag for the chat host. The provider memoises this once so
 * components reading `useChatHostActions()` don't re-render when state
 * changes.
 */
export interface ChatHostActions {
  setActiveBrowserTabId: (browserTabId: number | null) => void
  setActiveBrowserViewContext: (context: BrowserShellBrowserViewContext | null) => void
  setActiveBrowserTabContext: (request: EnsureConversationRequest) => void
  syncBrowserTabs: (tabs: BrowserShellHostBrowserTab[]) => void
  openFullscreen: (
    seedPrompt?: string,
    browserTabId?: number | null,
    browserViewContext?: BrowserShellBrowserViewContext | null,
  ) => void
  openDocked: (
    seedPrompt?: string,
    browserTabId?: number | null,
    browserViewContext?: BrowserShellBrowserViewContext | null,
  ) => void
  dockToSide: () => void
  expandToFullscreen: () => void
  close: () => void
  clearPendingSeed: () => void
  clearPendingSeedForBrowserTab: (browserTabId: number) => void
  setPendingSeedForBrowserTab: (
    browserTabId: number,
    seedPrompt: string | null | undefined,
    mentionContexts?: MentionContextDescriptor[],
    htmlContent?: string,
    imageAttachments?: ChatAttachment[],
  ) => void
  getConversationsForScope: (scopeId: string) => BrowserShellChatConversation[]
  getConversationHistoryForScope: (scopeId: string) => BrowserShellChatConversation[]
  getConversationByIdInScope: (scopeId: string, conversationId: string) => BrowserShellChatConversation | undefined
  createConversation: (request: EnsureConversationRequest) => ActiveConversationIdentity
  createConversationForBrowserView: (
    request: EnsureConversationRequest,
    browserViewContext?: BrowserShellBrowserViewContext | null,
    mode?: Exclude<ChatPanelMode, 'closed'>,
  ) => ActiveConversationIdentity
  createConversationInScope: (scopeId: string, browserTabId: number, label?: string) => ActiveConversationIdentity
  createConversationWithId: (request: EnsureConversationRequest & { conversationId: string }) => ActiveConversationIdentity
  ensureConversationForTab: (request: EnsureConversationRequest) => ActiveConversationIdentity
  findConversationForTab: (request: EnsureConversationRequest & { conversationId: string }) => ActiveConversationIdentity | null
  getSelectedConversationForTab: (request: EnsureConversationRequest) => ActiveConversationIdentity | null
  selectConversationForTab: (request: EnsureConversationRequest & { conversationId: string }) => ActiveConversationIdentity | null
  openConversationForSurfaceBinding: (
    request: EnsureConversationRequest & { conversationId?: string },
  ) => ActiveConversationIdentity
  openConversationForSurface: (request: EnsureConversationRequest & { conversationId?: string }) => ActiveConversationIdentity
  setActiveConversation: (browserTabId: number, conversationId: string) => void
  removeBrowserTab: (browserTabId: number) => void
  removeConversation: (scopeId: string, browserTabId: number, conversationId: string) => void
  openConversationFromHistory: (scopeId: string, browserTabId: number, conversationId: string) => void
  removeConversationFromHistory: (scopeId: string, conversationId: string) => void
  updateConversationLabel: (
    scopeId: string,
    conversationId: string,
    label: string,
    options?: BrowserShellChatConversationLabelUpdateOptions,
  ) => void
  markConversationMessageActivity: (scopeId: string, conversationId: string, timestamp?: number) => void
  updateConversationInputState: (
    scopeId: string,
    conversationId: string,
    inputState: Partial<NonNullable<BrowserShellChatConversation['inputState']>>,
  ) => void
  getConversationInputState: (scopeId: string, conversationId: string) => BrowserShellChatConversation['inputState'] | undefined
  reorderConversationsForScope: (scopeId: string, conversations: BrowserShellChatConversation[]) => void
  clearAllChatTabs: () => void
  updateBrowserTabExtras: (browserTabId: number, extras: Partial<BrowserShellChatTabExtras>) => void
  getBrowserTabExtras: (browserTabId: number) => BrowserShellChatTabExtras | undefined
  getFinderTargetState: () => TabFinderTargetState
  getBrowserTabChatTransfer: (browserTabId: number) => TearOutChatTransfer
  adoptBrowserTabChatTransfer: (transfer: TearOutChatTransfer | undefined, targetTabId: number) => void
  migrateActiveConversationToScope: (browserTabId: number, sourceScopeId: string, targetScopeId: string) => void
  migrateEphemeralConversationToProjectScope: (
    browserTabId: number,
    projectPath: string,
    projectLabel?: string,
    options?: {
      workspaceKind?: BrowserShellWorkspaceKind
      workspaceId?: string
      sourceProjectPath?: string
    },
  ) => void
  attachProjectToBrowserTab: (
    browserTabId: number,
    projectPath: string,
    projectLabel?: string,
    options?: {
      workspaceKind?: BrowserShellWorkspaceKind
      workspaceId?: string
      sourceProjectPath?: string
    },
  ) => void
  detachProjectFromBrowserTab: (browserTabId: number) => void
  getScopeIdForTab: (request: EnsureConversationRequest) => string
  getScopeKindForTab: (request: EnsureConversationRequest) => BrowserShellConversationScopeKind
  getRuntimeSelection: (conversationId?: string | null) => BrowserShellRuntimeSelection
  setRuntimeSelection: (conversationId: string, patch: Partial<BrowserShellRuntimeSelection>) => void
  beginConversationTurn: (
    scopeId: string,
    conversationId: string,
    selection: BrowserShellRuntimeSelection,
    timestamp?: number,
  ) => void
  setConversationFaviconStatus: (
    conversationId: string,
    status: BrowserTabFaviconStatus | null | undefined,
  ) => void
  setConversationHoverPreviewText: (
    conversationId: string,
    previewText: string | null | undefined,
  ) => void
  resolveChatContext: (
    identity?: ActiveConversationIdentity | null,
    options?: { browserTabs?: readonly BrowserShellHostBrowserTab[] },
  ) => BrowserShellChatContext | null
  dismissCurrentTabAttachment: (conversationId: string, browserTabId?: number | null) => void
  restoreCurrentTabAttachment: (conversationId: string, browserTabId?: number | null) => void
  setDisplayedCurrentTab: (
    conversationId: string,
    snapshot: { url: string; title: string; tabId?: string; favicon?: string } | null,
  ) => void
}

type BrowserShellChatHostContextValue = ChatHostStateSnapshot & ChatHostActions
type BrowserShellChatHarnessMode = Extract<ChatPanelMode, 'docked' | 'fullscreen'>
type BrowserShellChatHarnessOpenRequest = {
  conversationId: string
  seedPrompt: string
  label?: string
  browserTabId?: number | null
  mode?: BrowserShellChatHarnessMode
  runtime?: Partial<BrowserShellRuntimeSelection>
}
type BrowserShellChatHarnessOpenResult =
  | {
      ok: true
      browserTabId: number
      scopeId: string
      conversationId: string
      sessionId: string
      mode: BrowserShellChatHarnessMode
    }
  | { ok: false; error: string }

declare global {
  interface Window {
    __browserShellChatDebug?: {
      close: () => void
      getSnapshot: () => BrowserShellChatHostState
      openDocked: ChatHostActions['openDocked']
      openDockedForHarness: (request: BrowserShellChatHarnessOpenRequest) => BrowserShellChatHarnessOpenResult
      openFullscreen: ChatHostActions['openFullscreen']
    }
  }
}

const ChatHostContext = React.createContext<BrowserShellChatHostContextValue | null>(null)
const ChatHostStateContext = React.createContext<ChatHostStateSnapshot | null>(null)
const ChatHostChromeStateContext = React.createContext<ChatHostChromeStateSnapshot | null>(null)
const ChatHostPanelStateContext = React.createContext<ChatHostPanelStateSnapshot | null>(null)
const ChatHostActionsContext = React.createContext<ChatHostActions | null>(null)
const setChatHostState = rendererChatHostStore.setState

type PendingSeedMaps = Pick<
  BrowserShellChatHostState,
  | 'pendingSeedByBrowserTabId'
  | 'pendingSeedMentionContextsByBrowserTabId'
  | 'pendingSeedHtmlContentByBrowserTabId'
  | 'pendingSeedImageAttachmentsByBrowserTabId'
>

interface PendingSeedUpdate {
  prompt: string | null
  mentionContexts?: MentionContextDescriptor[]
  htmlContent?: string
  imageAttachments?: ChatAttachment[]
}

/**
 * The pending seed is stored as four per-tab maps that must stay in
 * lockstep — always write them through these helpers so a seed update can
 * never leave a stale mention/html/image entry behind for a tab.
 */
function setPendingSeedMaps(prev: PendingSeedMaps, browserTabId: number, update: PendingSeedUpdate): PendingSeedMaps {
  return {
    pendingSeedByBrowserTabId: {
      ...prev.pendingSeedByBrowserTabId,
      [browserTabId]: update.prompt,
    },
    pendingSeedMentionContextsByBrowserTabId: {
      ...prev.pendingSeedMentionContextsByBrowserTabId,
      [browserTabId]: update.mentionContexts ?? [],
    },
    pendingSeedHtmlContentByBrowserTabId: {
      ...prev.pendingSeedHtmlContentByBrowserTabId,
      [browserTabId]: update.htmlContent,
    },
    pendingSeedImageAttachmentsByBrowserTabId: {
      ...prev.pendingSeedImageAttachmentsByBrowserTabId,
      [browserTabId]: update.imageAttachments ?? [],
    },
  }
}

function clearPendingSeedMaps(prev: PendingSeedMaps, browserTabId: number): PendingSeedMaps {
  return setPendingSeedMaps(prev, browserTabId, { prompt: null })
}

export function BrowserShellChatHostProvider({ children }: { children: React.ReactNode }) {
  const state = React.useSyncExternalStore(
    rendererChatHostStore.subscribe,
    rendererChatHostStore.getSnapshot,
    rendererChatHostStore.getSnapshot,
  )
  const dispatch = rendererChatHostStore.dispatch
  const stateRef = React.useRef(state)
  const tabExtrasSnapshot = React.useSyncExternalStore(
    browserShellTabExtrasStore.subscribe,
    browserShellTabExtrasStore.getSnapshot,
    browserShellTabExtrasStore.getSnapshot,
  )
  stateRef.current = { ...state, tabExtrasById: tabExtrasSnapshot }

  // Keep compatibility consumers reactive while the runtime service owns the
  // settings/auth subscriptions and resolves defaults outside React.
  const runtimeEnvironmentRevision = React.useSyncExternalStore(
    rendererChatRuntimeService.subscribe,
    rendererChatRuntimeService.getSnapshot,
    rendererChatRuntimeService.getSnapshot,
  )
  const getRuntimeSelection = rendererChatRuntimeService.getRuntimeSelection

  const dismissCurrentTabAttachment = React.useCallback((conversationId: string, browserTabId?: number | null) => {
    dispatch({ kind: 'dismissCurrentTab', conversationId, browserTabId })
  }, [dispatch])

  const restoreCurrentTabAttachment = React.useCallback((conversationId: string, browserTabId?: number | null) => {
    dispatch({ kind: 'restoreCurrentTab', conversationId, browserTabId })
  }, [dispatch])

  const setDisplayedCurrentTab = React.useCallback(
    (conversationId: string, snapshot: { url: string; title: string; tabId?: string } | null) => {
      dispatch({ kind: 'setDisplayedCurrentTab', conversationId, snapshot })
    },
    [dispatch],
  )

  const setRuntimeSelection = rendererChatRuntimeService.setRuntimeSelection
  const beginConversationTurn = rendererChatRuntimeService.beginConversationTurn

  const setConversationFaviconStatus = rendererChatConversationService.setConversationFaviconStatus
  const setConversationHoverPreviewText = rendererChatConversationService.setConversationHoverPreviewText

  const createConversationWithId = rendererChatConversationService.createConversationWithId
  const createConversation = rendererChatConversationService.createConversation
  const openConversationForSurfaceBinding =
    rendererChatConversationService.openConversationForSurfaceBinding
  const createConversationForBrowserView =
    rendererChatConversationService.createConversationForBrowserView

  const createConversationInScope = React.useCallback(
    (scopeId: string, browserTabId: number, label?: string): ActiveConversationIdentity => {
      const now = Date.now()
      const scopeProjectPath = projectPathFromScopeId(scopeId)
      const rawScopeProject = scopeProjectPath ? createProjectRecord(scopeProjectPath, null, now) : null
      const scopeProject = rawScopeProject
        ? createProjectRecord(
            rawScopeProject.rootPath,
            stateRef.current.projectsById[rawScopeProject.id]?.label,
            now,
            stateRef.current.projectsById[rawScopeProject.id],
          )
        : null
      const requestLabel = normalizeConversationLabel(label ?? '')
      const baseConversation: BrowserShellChatConversation = {
        id: generateConversationId(browserTabId),
        label: requestLabel || DEFAULT_CHAT_CHROME_TITLE,
        labelSource: requestLabel ? 'seed' : 'default',
        createdAt: now,
        lastUsedAt: now,
      }
      const scratchRootPath = scopeProject
        ? undefined
        : scratchPersistenceRootForConversation(baseConversation.id)
      const conversation = scopeProject
        ? withProjectWorkspace(baseConversation, scopeProject)
        : withScratchWorkspace(baseConversation, { persistenceRootPath: scratchRootPath })
      setChatHostState((prev) => {
        const projectsById = scopeProject
          ? {
              ...prev.projectsById,
              [scopeProject.id]: createProjectRecord(
                scopeProject.rootPath,
                scopeProject.label,
                now,
                prev.projectsById[scopeProject.id],
                {
                  kind: scopeProject.kind,
                  workspaceId: scopeProject.workspaceId,
                  sourceProjectPath: scopeProject.sourceProjectPath,
                },
              ),
            }
          : prev.projectsById
        const { open, overflow } = splitOpenAndHistory([
          conversation,
          ...(prev.conversationsByScopeId[scopeId] ?? []),
        ])
        return {
          ...prev,
          projectsById,
          conversationsByScopeId: { ...prev.conversationsByScopeId, [scopeId]: open },
          conversationHistoryByScopeId: {
            ...prev.conversationHistoryByScopeId,
            [scopeId]: dedupeConversations([
              ...overflow,
              ...(prev.conversationHistoryByScopeId[scopeId] ?? []),
            ]),
          },
          activeConversationIdByBrowserTabId: {
            ...prev.activeConversationIdByBrowserTabId,
            [browserTabId]: conversation.id,
          },
          tabExtrasById: {
            ...prev.tabExtrasById,
            [browserTabId]: {
              ...prev.tabExtrasById[browserTabId],
              activeConversationId: conversation.id,
              ...projectWorkspaceTabExtras(scopeProject),
              persistenceRootPath: scopeProject?.rootPath ?? scratchRootPath,
            },
          },
          activeBrowserTabId: browserTabId,
        }
      })
      browserShellTabExtrasStore.updateExtras(browserTabId, {
        activeConversationId: conversation.id,
        ...projectWorkspaceTabExtras(scopeProject),
        persistenceRootPath: scopeProject?.rootPath ?? scratchRootPath,
      })
      return { browserTabId, scopeId, conversation }
    },
    [],
  )

  const ensureConversationForTab = React.useCallback(
    (request: EnsureConversationRequest): ActiveConversationIdentity => {
      const scopeId = getBrowserShellConversationScopeId(request)
      const currentState = stateRef.current
      const activeConversationId =
        currentState.activeConversationIdByBrowserTabId[request.browserTabId] ??
        currentState.tabExtrasById[request.browserTabId]?.activeConversationId
      const existing =
        currentState.conversationsByScopeId[scopeId]?.find((conversation) => conversation.id === activeConversationId) ??
        currentState.conversationHistoryByScopeId[scopeId]?.find((conversation) => conversation.id === activeConversationId)

      if (existing) {
        const project = getProjectForConversation(existing, currentState.projectsById)
        return createConversationWithId({
          ...request,
          conversationId: existing.id,
          label: existing.label,
          projectPath: request.projectPath ?? project?.rootPath,
          projectLabel: request.projectLabel ?? project?.label,
        })
      }
      return createConversation(request)
    },
    [createConversation, createConversationWithId],
  )

  const setActiveBrowserTabId = rendererChatConversationService.setActiveBrowserTabId
  const setActiveBrowserViewContext = rendererChatConversationService.setActiveBrowserViewContext
  const setActiveBrowserTabContext = rendererChatConversationService.setActiveBrowserTabContext
  const getSelectedConversationForTab = rendererChatConversationService.getSelectedConversationForTab
  const findConversationForTab = rendererChatConversationService.findConversationForTab
  const selectConversationForTab = rendererChatConversationService.selectConversationForTab
  const openConversationForSurface = rendererChatConversationService.openConversationForSurface
  const syncBrowserTabs = rendererChatConversationService.syncBrowserTabs

  const openFullscreen = rendererChatConversationService.openFullscreen
  const openDocked = rendererChatConversationService.openDocked

  const openDockedForHarness = React.useCallback((request: BrowserShellChatHarnessOpenRequest): BrowserShellChatHarnessOpenResult => {
    const conversationId = request.conversationId.trim()
    if (!conversationId) return { ok: false as const, error: 'Missing conversation id.' }

    const currentState = stateRef.current
    const targetTabId = request.browserTabId ??
      currentState.activeBrowserViewContext?.focusedBrowserTabId ??
      currentState.activeBrowserViewContext?.visibleBrowserTabIds[0] ??
      currentState.activeBrowserTabId
    if (targetTabId === null || targetTabId === undefined) return { ok: false as const, error: 'No active browser tab for harness side chat.' }
    const mode: BrowserShellChatHarnessMode = request.mode === 'fullscreen' ? 'fullscreen' : 'docked'
    const activeViewContainsTarget = currentState.activeBrowserViewContext?.visibleBrowserTabIds.includes(targetTabId) === true ||
      currentState.activeBrowserViewContext?.focusedBrowserTabId === targetTabId
    const targetViewContext = activeViewContainsTarget
      ? currentState.activeBrowserViewContext ?? fallbackBrowserViewContextForTab(targetTabId)
      : fallbackBrowserViewContextForTab(targetTabId)
    const ownerTabId = preferredSideChatOwnerTabId(currentState, targetTabId, targetViewContext)

    const extras = browserShellTabExtrasStore.getExtras(ownerTabId) ?? currentState.tabExtrasById[ownerTabId]
    const identity = openConversationForSurfaceBinding({
      browserTabId: ownerTabId,
      profileId: extras?.profileId,
      projectPath: extras?.projectPath,
      projectLabel: extras?.projectLabel,
      browsingSessionId: extras?.browsingSessionId,
      persistenceRootPath: extras?.persistenceRootPath,
      conversationId,
      label: request.label?.trim() || DEFAULT_CHAT_CHROME_TITLE,
    })
    if (request.runtime) {
      setRuntimeSelection(identity.conversation.id, request.runtime)
    }

    const binding = sideChatSurfaceBinding(targetViewContext, ownerTabId, identity.conversation.id)
    const normalizedSeed = request.seedPrompt.trim()
    setChatHostState((prev) => ({
      ...prev,
      activeBrowserTabId: binding.browserTabId,
      activeBrowserViewContext: targetViewContext,
      activeConversationIdByBrowserViewId: {
        ...prev.activeConversationIdByBrowserViewId,
        [targetViewContext.id]: binding.conversationId,
      },
      modeByBrowserViewId: { ...prev.modeByBrowserViewId, [targetViewContext.id]: mode },
      modeByBrowserTabId: { ...prev.modeByBrowserTabId, [binding.browserTabId]: mode },
      ...(normalizedSeed ? setPendingSeedMaps(prev, binding.browserTabId, { prompt: normalizedSeed }) : {}),
    }))

    return {
      ok: true as const,
      browserTabId: binding.browserTabId,
      scopeId: identity.scopeId,
      conversationId: binding.conversationId,
      sessionId: binding.conversationId,
      mode,
    }
  }, [openConversationForSurfaceBinding, setRuntimeSelection])

  const setModeForActive = React.useCallback((mode: ChatPanelMode) => {
    setChatHostState((prev) => {
      const viewId = getActiveBrowserViewId(prev)
      const activeBrowserTabId = prev.activeBrowserTabId
      if (!viewId && activeBrowserTabId === null) return prev
      const currentMode = viewId
        ? prev.modeByBrowserViewId[viewId] ?? 'closed'
        : activeBrowserTabId === null
          ? 'closed'
          : prev.modeByBrowserTabId[activeBrowserTabId] ?? 'closed'
      if (mode !== 'closed' && currentMode === 'closed') return prev
      return {
        ...prev,
        ...(viewId ? { modeByBrowserViewId: { ...prev.modeByBrowserViewId, [viewId]: mode } } : {}),
        ...(activeBrowserTabId !== null
          ? {
              modeByBrowserTabId: { ...prev.modeByBrowserTabId, [activeBrowserTabId]: mode },
              ...(mode === 'closed' ? clearPendingSeedMaps(prev, activeBrowserTabId) : {}),
            }
          : {}),
      }
    })
  }, [])

  const clearPendingSeed = React.useCallback(() => {
    setChatHostState((prev) => {
      if (prev.activeBrowserTabId === null) return prev
      if (!prev.pendingSeedByBrowserTabId[prev.activeBrowserTabId]) return prev
      return {
        ...prev,
        ...clearPendingSeedMaps(prev, prev.activeBrowserTabId),
      }
    })
  }, [])

  const clearPendingSeedForBrowserTab = React.useCallback((browserTabId: number) => {
    setChatHostState((prev) => {
      if (!prev.pendingSeedByBrowserTabId[browserTabId]) return prev
      return {
        ...prev,
        ...clearPendingSeedMaps(prev, browserTabId),
      }
    })
  }, [])

  const setPendingSeedForBrowserTab = rendererChatConversationService.setPendingSeedForBrowserTab
  const removeBrowserTab = rendererChatConversationService.removeBrowserTab

  const setActiveConversation = React.useCallback((browserTabId: number, conversationId: string) => {
    const binding = chatPageSurfaceBinding(browserTabId, conversationId)
    const current = stateRef.current
    const currentExtras = browserShellTabExtrasStore.getExtras(binding.browserTabId) ?? current.tabExtrasById[binding.browserTabId]
    const found = findConversationById(current, binding.conversationId)
    const project = getProjectForConversation(found?.conversation, current.projectsById)
    const persistenceRootPath = persistenceRootForConversation(
      found?.conversation,
      project,
      currentExtras?.persistenceRootPath,
    )
    const extrasPatch: Partial<BrowserShellChatTabExtras> = {
      activeConversationId: binding.conversationId,
      ...projectWorkspaceTabExtras(project),
      persistenceRootPath,
    }
    if (
      current.activeBrowserTabId === binding.browserTabId &&
      current.activeConversationIdByBrowserTabId[binding.browserTabId] === binding.conversationId &&
      currentExtras?.activeConversationId === binding.conversationId &&
      currentExtras?.projectPath === extrasPatch.projectPath &&
      currentExtras?.projectLabel === extrasPatch.projectLabel &&
      currentExtras?.workspaceKind === extrasPatch.workspaceKind &&
      currentExtras?.workspaceId === extrasPatch.workspaceId &&
      currentExtras?.sourceProjectPath === extrasPatch.sourceProjectPath &&
      currentExtras?.persistenceRootPath === extrasPatch.persistenceRootPath
    ) {
      return
    }
    browserShellTabExtrasStore.updateExtras(binding.browserTabId, extrasPatch)
    setChatHostState((prev) => {
      if (
        prev.activeBrowserTabId === binding.browserTabId &&
        prev.activeConversationIdByBrowserTabId[binding.browserTabId] === binding.conversationId &&
        prev.tabExtrasById[binding.browserTabId]?.activeConversationId === binding.conversationId &&
        prev.tabExtrasById[binding.browserTabId]?.projectPath === extrasPatch.projectPath &&
        prev.tabExtrasById[binding.browserTabId]?.projectLabel === extrasPatch.projectLabel &&
        prev.tabExtrasById[binding.browserTabId]?.workspaceKind === extrasPatch.workspaceKind &&
        prev.tabExtrasById[binding.browserTabId]?.workspaceId === extrasPatch.workspaceId &&
        prev.tabExtrasById[binding.browserTabId]?.sourceProjectPath === extrasPatch.sourceProjectPath &&
        prev.tabExtrasById[binding.browserTabId]?.persistenceRootPath === extrasPatch.persistenceRootPath
      ) {
        return prev
      }
      return {
        ...prev,
        activeBrowserTabId: binding.browserTabId,
        activeConversationIdByBrowserTabId: {
          ...prev.activeConversationIdByBrowserTabId,
          [binding.browserTabId]: binding.conversationId,
        },
        tabExtrasById: {
          ...prev.tabExtrasById,
          [binding.browserTabId]: {
            ...prev.tabExtrasById[binding.browserTabId],
            ...extrasPatch,
          },
        },
      }
    })
  }, [])

  const removeConversation = React.useCallback((scopeId: string, browserTabId: number, conversationId: string) => {
    setChatHostState((prev) => {
      const nextOpen = (prev.conversationsByScopeId[scopeId] ?? []).filter((conversation) => conversation.id !== conversationId)
      const nextHistory = dedupeConversations([
        ...(prev.conversationsByScopeId[scopeId] ?? []).filter((conversation) => conversation.id === conversationId),
        ...(prev.conversationHistoryByScopeId[scopeId] ?? []),
      ])
      const nextActive = nextOpen[0]?.id
      const activeConversationIdByBrowserTabId = { ...prev.activeConversationIdByBrowserTabId }
      if (activeConversationIdByBrowserTabId[browserTabId] === conversationId) {
        if (nextActive) activeConversationIdByBrowserTabId[browserTabId] = nextActive
        else delete activeConversationIdByBrowserTabId[browserTabId]
      }
      const activeConversationIdByBrowserViewId = Object.fromEntries(
        Object.entries(prev.activeConversationIdByBrowserViewId).flatMap(([viewId, activeConversationId]) => {
          if (activeConversationId !== conversationId) return [[viewId, activeConversationId]]
          return nextActive ? [[viewId, nextActive]] : []
        }),
      )
      const restDismissed = Object.fromEntries(
        Object.entries(prev.dismissedCurrentTabByConversationId).filter(([key]) => (
          !isDismissedCurrentTabKeyForConversation(key, conversationId)
        )),
      )
      const { [conversationId]: _displayed, ...restDisplayed } = prev.displayedCurrentTabByConversationId
      return {
        ...prev,
        conversationsByScopeId: { ...prev.conversationsByScopeId, [scopeId]: nextOpen },
        conversationHistoryByScopeId: { ...prev.conversationHistoryByScopeId, [scopeId]: nextHistory },
        activeConversationIdByBrowserTabId,
        activeConversationIdByBrowserViewId,
        tabExtrasById: {
          ...prev.tabExtrasById,
          [browserTabId]: {
            ...prev.tabExtrasById[browserTabId],
            activeConversationId: activeConversationIdByBrowserTabId[browserTabId],
          },
        },
        dismissedCurrentTabByConversationId: restDismissed,
        displayedCurrentTabByConversationId: restDisplayed,
      }
    })
    // The browser harness releases the conversation's agent browser session:
    // closing hands agent-owned tabs to the user, deleting closes them.
    window.browserShell?.agentHarness?.notifyConversationDisposed?.({
      scopeId,
      conversationId,
      reason: 'closed',
    })
  }, [])

  const openConversationFromHistory = React.useCallback((scopeId: string, browserTabId: number, conversationId: string) => {
    const existing = stateRef.current.conversationHistoryByScopeId[scopeId]?.find(
      (conversation) => conversation.id === conversationId,
    )
    if (!existing) return
    const project = getProjectForConversation(existing, stateRef.current.projectsById)
    const currentExtras = browserShellTabExtrasStore.getExtras(browserTabId) ?? stateRef.current.tabExtrasById[browserTabId]
    const persistenceRootPath = persistenceRootForConversation(
      existing,
      project,
      currentExtras?.persistenceRootPath,
    )
    const extrasPatch: Partial<BrowserShellChatTabExtras> = {
      activeConversationId: conversationId,
      ...projectWorkspaceTabExtras(project),
      persistenceRootPath,
    }
    browserShellTabExtrasStore.updateExtras(browserTabId, extrasPatch)
    setChatHostState((prev) => {
      const prevOpen = prev.conversationsByScopeId[scopeId] ?? []
      const prevHistory = prev.conversationHistoryByScopeId[scopeId] ?? []
      const nextConversation = { ...existing, lastUsedAt: Date.now() }
      const { open, overflow } = splitOpenAndHistory([
        nextConversation,
        ...prevOpen.filter((conversation) => conversation.id !== conversationId),
      ])
      return {
        ...prev,
        activeBrowserTabId: browserTabId,
        conversationsByScopeId: { ...prev.conversationsByScopeId, [scopeId]: open },
        conversationHistoryByScopeId: {
          ...prev.conversationHistoryByScopeId,
          [scopeId]: dedupeConversations([
            ...overflow,
            ...prevHistory.filter((conversation) => conversation.id !== conversationId),
          ]),
        },
        activeConversationIdByBrowserTabId: {
          ...prev.activeConversationIdByBrowserTabId,
          [browserTabId]: conversationId,
        },
        tabExtrasById: {
          ...prev.tabExtrasById,
          [browserTabId]: {
            ...prev.tabExtrasById[browserTabId],
            ...extrasPatch,
          },
        },
      }
    })
  }, [])

  const removeConversationFromHistory = React.useCallback((scopeId: string, conversationId: string) => {
    setChatHostState((prev) => {
      const { [conversationId]: _removedStatus, ...restStatuses } = prev.conversationFaviconStatusById
      const { [conversationId]: _removedPreview, ...restPreviewTexts } = prev.conversationHoverPreviewTextById
      const { [conversationId]: _removedRuntime, ...restRuntime } = prev.runtimeByConversationId
      const { [conversationId]: _removedRuntimeStatus, ...restRuntimeStatuses } = prev.runtimeStatusByConversationId
      return {
        ...prev,
        conversationHistoryByScopeId: {
          ...prev.conversationHistoryByScopeId,
          [scopeId]: (prev.conversationHistoryByScopeId[scopeId] ?? []).filter(
            (conversation) => conversation.id !== conversationId,
          ),
        },
        conversationFaviconStatusById: restStatuses,
        conversationHoverPreviewTextById: restPreviewTexts,
        runtimeByConversationId: restRuntime,
        runtimeStatusByConversationId: restRuntimeStatuses,
      }
    })
    window.browserShell?.agentHarness?.notifyConversationDisposed?.({
      scopeId,
      conversationId,
      reason: 'deleted',
    })
  }, [])

  const updateConversationLabel = rendererChatConversationService.updateConversationLabel

  const applyConversationTitleUpdated = React.useCallback((
    payload: BrowserShellChatConversationTitleUpdatedPayload,
  ) => {
    const conversationId = payload.conversationId.trim()
    const normalizedLabel = normalizeConversationLabel(payload.title)
    if (!conversationId || !normalizedLabel) return
    logChatTitleDebug('renderer:title-event-received', {
      requestId: payload.requestId,
      conversationId,
      provider: payload.provider,
      harnessId: payload.harnessId,
      source: payload.source,
      replacePolicy: payload.replacePolicy,
      titleLength: normalizedLabel.length,
      titlePreview: normalizedLabel.slice(0, 80),
    })
    const options: BrowserShellChatConversationLabelUpdateOptions = {
      source: 'harness',
      replacePolicy: payload.replacePolicy,
    }
    setChatHostState((prev) => {
      let changed = false
      const patchConversationList = (
        scopeId: string,
        list: BrowserShellChatConversation[],
      ): BrowserShellChatConversation[] => {
        let listChanged = false
        const nextList = list.map((conversation) => {
          if (conversation.id !== conversationId) return conversation
          const nextConversation = patchConversationLabel(conversation, normalizedLabel, options)
          if (nextConversation !== conversation) {
            listChanged = true
            logChatTitleDebug('renderer:title-label-applied', {
              requestId: payload.requestId,
              conversationId,
              scopeId,
              previousLabel: conversation.label,
              previousLabelSource: conversation.labelSource ?? null,
              nextLabel: nextConversation.label,
              nextLabelSource: nextConversation.labelSource ?? null,
              replacePolicy: payload.replacePolicy,
            })
          } else {
            logChatTitleDebug('renderer:title-label-skipped', {
              requestId: payload.requestId,
              conversationId,
              scopeId,
              currentLabel: conversation.label,
              currentLabelSource: conversation.labelSource ?? null,
              incomingTitle: normalizedLabel,
              replacePolicy: payload.replacePolicy,
              reason: conversation.labelSource === 'user'
                ? 'user-label-protected'
                : 'policy-or-duplicate',
            })
          }
          return nextConversation
        })
        if (listChanged) changed = true
        return listChanged ? nextList : list
      }
      const conversationsByScopeId = Object.fromEntries(
        Object.entries(prev.conversationsByScopeId).map(([scopeId, conversations]) => [
          scopeId,
          patchConversationList(scopeId, conversations),
        ]),
      )
      const conversationHistoryByScopeId = Object.fromEntries(
        Object.entries(prev.conversationHistoryByScopeId).map(([scopeId, conversations]) => [
          scopeId,
          patchConversationList(scopeId, conversations),
        ]),
      )
      if (!changed) return prev
      return {
        ...prev,
        conversationsByScopeId,
        conversationHistoryByScopeId,
      }
    })
  }, [])

  React.useEffect(() => {
    return window.browserShell.onChatConversationTitleUpdated(applyConversationTitleUpdated)
  }, [applyConversationTitleUpdated])

  const markConversationMessageActivity = rendererChatConversationService.markConversationMessageActivity
  const updateConversationInputState = rendererChatConversationService.updateConversationInputState

  const reorderConversationsForScope = React.useCallback((scopeId: string, conversations: BrowserShellChatConversation[]) => {
    setChatHostState((prev) => ({
      ...prev,
      conversationsByScopeId: { ...prev.conversationsByScopeId, [scopeId]: dedupeConversations(conversations) },
    }))
  }, [])

  const clearAllChatTabs = React.useCallback(() => {
    setChatHostState((prev) => ({
      ...prev,
      ...createEmptyChatConversationsState(),
      activeBrowserTabId: null,
      activeBrowserViewContext: null,
      activeConversationIdByBrowserViewId: {},
      modeByBrowserViewId: {},
      modeByBrowserTabId: {},
      pendingSeedByBrowserTabId: {},
      pendingSeedMentionContextsByBrowserTabId: {},
      pendingSeedHtmlContentByBrowserTabId: {},
      pendingSeedImageAttachmentsByBrowserTabId: {},
      runtimeByConversationId: {},
      runtimeStatusByConversationId: {},
      dismissedCurrentTabByConversationId: {},
      displayedCurrentTabByConversationId: {},
      conversationFaviconStatusById: {},
      conversationHoverPreviewTextById: {},
    }))
    browserShellTabExtrasStore.clear()
  }, [])

  const updateBrowserTabExtras = rendererChatConversationService.updateBrowserTabExtras

  const getBrowserTabChatTransfer = React.useCallback((browserTabId: number): TearOutChatTransfer => {
    const current = stateRef.current
    const extras = browserShellTabExtrasStore.getExtras(browserTabId) ?? current.tabExtrasById[browserTabId] ?? {}
    return {
      sourceTabId: browserTabId,
      activeConversationId: current.activeConversationIdByBrowserTabId[browserTabId] ?? extras.activeConversationId,
      profileId: extras.profileId,
      projectPath: extras.projectPath,
      projectLabel: extras.projectLabel,
      browsingSessionId: extras.browsingSessionId,
      persistenceRootPath: extras.persistenceRootPath,
    }
  }, [])

  const adoptBrowserTabChatTransfer = React.useCallback((transfer: TearOutChatTransfer | undefined, targetTabId: number) => {
    if (!transfer) return
    setChatHostState((prev) => {
      const nextActive = { ...prev.activeConversationIdByBrowserTabId }
      if (transfer.activeConversationId) {
        nextActive[targetTabId] = transfer.activeConversationId
        delete nextActive[transfer.sourceTabId]
      }
      const sourceExtras = browserShellTabExtrasStore.getExtras(transfer.sourceTabId) ?? prev.tabExtrasById[transfer.sourceTabId]
      browserShellTabExtrasStore.transferExtras(transfer.sourceTabId, targetTabId, {
        activeConversationId: transfer.activeConversationId ?? sourceExtras?.activeConversationId,
        profileId: transfer.profileId ?? sourceExtras?.profileId,
        projectPath: transfer.projectPath ?? sourceExtras?.projectPath,
        projectLabel: transfer.projectLabel ?? sourceExtras?.projectLabel,
        browsingSessionId: transfer.browsingSessionId ?? sourceExtras?.browsingSessionId,
        persistenceRootPath: transfer.persistenceRootPath ?? sourceExtras?.persistenceRootPath,
      })
      const { [transfer.sourceTabId]: _sourceExtras, ...restExtras } = prev.tabExtrasById
      return {
        ...prev,
        activeBrowserTabId: targetTabId,
        activeConversationIdByBrowserTabId: nextActive,
        tabExtrasById: {
          ...restExtras,
          [targetTabId]: {
            ...sourceExtras,
            activeConversationId: transfer.activeConversationId ?? sourceExtras?.activeConversationId,
            profileId: transfer.profileId ?? sourceExtras?.profileId,
            projectPath: transfer.projectPath ?? sourceExtras?.projectPath,
            projectLabel: transfer.projectLabel ?? sourceExtras?.projectLabel,
            browsingSessionId: transfer.browsingSessionId ?? sourceExtras?.browsingSessionId,
            persistenceRootPath: transfer.persistenceRootPath ?? sourceExtras?.persistenceRootPath,
          },
        },
      }
    })
  }, [])

  const migrateActiveConversationToScope = rendererChatConversationService.migrateActiveConversationToScope

  const migrateEphemeralConversationToProjectScope = React.useCallback(
    (
      browserTabId: number,
      projectPath: string,
      projectLabel?: string,
      options: {
        workspaceKind?: BrowserShellWorkspaceKind
        workspaceId?: string
        sourceProjectPath?: string
      } = {},
    ) => {
      const project = createProjectRecord(projectPath, projectLabel, Date.now(), undefined, {
        kind: options.workspaceKind,
        workspaceId: options.workspaceId,
        sourceProjectPath: options.sourceProjectPath,
      })
      const extras = stateRef.current.tabExtrasById[browserTabId]
      const sourceScopeId = getBrowserShellConversationScopeId({
        browserTabId,
        profileId: extras?.profileId,
        projectPath: extras?.projectPath,
        browsingSessionId: extras?.browsingSessionId,
      })
      const targetScopeId = getBrowserShellConversationScopeId({ browserTabId, projectPath })
      setChatHostState((prev) => ({
        ...prev,
        projectsById: {
          ...prev.projectsById,
          [project.id]: createProjectRecord(
            project.rootPath,
            project.label,
            Date.now(),
            prev.projectsById[project.id],
            {
              kind: options.workspaceKind,
              workspaceId: options.workspaceId,
              sourceProjectPath: options.sourceProjectPath,
            },
          ),
        },
      }))
      updateBrowserTabExtras(browserTabId, {
        projectPath,
        projectLabel,
        persistenceRootPath: project.rootPath,
        workspaceKind: options.workspaceKind,
        workspaceId: options.workspaceId,
        sourceProjectPath: options.sourceProjectPath,
      })
      migrateActiveConversationToScope(browserTabId, sourceScopeId, targetScopeId)
      const conversationId = stateRef.current.activeConversationIdByBrowserTabId[browserTabId]
      if (conversationId) {
        setRuntimeSelection(conversationId, { agentExecutionMode: 'project' })
      }
    },
    [migrateActiveConversationToScope, setRuntimeSelection, updateBrowserTabExtras],
  )

  const attachProjectToBrowserTab = React.useCallback(
    (
      browserTabId: number,
      projectPath: string,
      projectLabel?: string,
      options?: {
        workspaceKind?: BrowserShellWorkspaceKind
        workspaceId?: string
        sourceProjectPath?: string
      },
    ) => {
      migrateEphemeralConversationToProjectScope(browserTabId, projectPath, projectLabel, options)
    },
    [migrateEphemeralConversationToProjectScope],
  )

  const detachProjectFromBrowserTab = rendererChatConversationService.detachProjectFromBrowserTab

  const activeConversation = React.useMemo<ActiveConversationIdentity | null>(() => {
    const activeBrowserViewId = getActiveBrowserViewId(state)
    const browserViewContext = state.activeBrowserViewContext
    const viewConversationId = activeBrowserViewId
      ? state.activeConversationIdByBrowserViewId[activeBrowserViewId]
      : undefined
    const focusedBrowserTabId = browserViewContext?.focusedBrowserTabId ?? null
    const rawBrowserTabId = focusedBrowserTabId ??
      browserViewContext?.visibleBrowserTabIds[0] ??
      state.activeBrowserTabId
    if (rawBrowserTabId === null || rawBrowserTabId === undefined) return null
    const browserTabId = viewConversationId && browserViewContext
      ? preferredSideChatOwnerTabId(state, rawBrowserTabId, browserViewContext)
      : rawBrowserTabId
    const conversationId = viewConversationId ?? state.activeConversationIdByBrowserTabId[browserTabId]
    if (!conversationId) return null
    const extras = tabExtrasSnapshot[browserTabId] ?? state.tabExtrasById[browserTabId]
    const preferredScopeId = getBrowserShellConversationScopeId({
      browserTabId,
      profileId: extras?.profileId,
      projectPath: extras?.projectPath,
      browsingSessionId: extras?.browsingSessionId,
    })
    const found = findConversationById(state, conversationId, preferredScopeId)
    if (!found) return null
    return {
      browserTabId,
      scopeId: found.scopeId,
      conversation: found.conversation,
      browserViewContext,
    }
  }, [
    state,
    tabExtrasSnapshot,
  ])

  const resolveChatContext = rendererChatContextService.resolveChatContext

  const activeChatContext = React.useMemo(
    () => {
      void runtimeEnvironmentRevision
      return resolveChatContext(activeConversation)
    },
    [activeConversation, resolveChatContext, runtimeEnvironmentRevision],
  )

  const activeBrowserViewId = getActiveBrowserViewId(state)
  const mode = activeBrowserViewId === null
    ? 'closed'
    : state.modeByBrowserViewId[activeBrowserViewId] ?? (
        state.activeBrowserTabId === null
          ? 'closed'
          : state.modeByBrowserTabId[state.activeBrowserTabId] ?? 'closed'
      )
  const pendingSeed = state.activeBrowserTabId === null ? null : state.pendingSeedByBrowserTabId[state.activeBrowserTabId] ?? null
  const pendingSeedMentionContexts = React.useMemo(
    () => state.activeBrowserTabId === null
      ? []
      : state.pendingSeedMentionContextsByBrowserTabId[state.activeBrowserTabId] ?? [],
    [state.activeBrowserTabId, state.pendingSeedMentionContextsByBrowserTabId],
  )
  const pendingSeedHtmlContent = state.activeBrowserTabId === null ? undefined : state.pendingSeedHtmlContentByBrowserTabId[state.activeBrowserTabId]
  const pendingSeedImageAttachments = React.useMemo(
    () => state.activeBrowserTabId === null
      ? []
      : state.pendingSeedImageAttachmentsByBrowserTabId[state.activeBrowserTabId] ?? [],
    [state.activeBrowserTabId, state.pendingSeedImageAttachmentsByBrowserTabId],
  )

  // Reactive snapshot — re-renders consumers of `useChatHostState()` only
  // when one of these fields changes.
  const stateSnapshot = React.useMemo<ChatHostStateSnapshot>(
    () => ({
      projectsById: state.projectsById,
      conversationsByScopeId: state.conversationsByScopeId,
      conversationHistoryByScopeId: state.conversationHistoryByScopeId,
      activeConversationIdByBrowserTabId: state.activeConversationIdByBrowserTabId,
      tabExtrasById: tabExtrasSnapshot,
      activeBrowserTabId: state.activeBrowserTabId,
      activeBrowserViewContext: state.activeBrowserViewContext,
      activeConversationIdByBrowserViewId: state.activeConversationIdByBrowserViewId,
      modeByBrowserViewId: state.modeByBrowserViewId,
      modeByBrowserTabId: state.modeByBrowserTabId,
      pendingSeedByBrowserTabId: state.pendingSeedByBrowserTabId,
      pendingSeedMentionContextsByBrowserTabId: state.pendingSeedMentionContextsByBrowserTabId,
      pendingSeedHtmlContentByBrowserTabId: state.pendingSeedHtmlContentByBrowserTabId,
      pendingSeedImageAttachmentsByBrowserTabId: state.pendingSeedImageAttachmentsByBrowserTabId,
      browserTabs: state.browserTabs,
      runtimeByConversationId: state.runtimeByConversationId,
      runtimeStatusByConversationId: state.runtimeStatusByConversationId,
      runtimeSelectionRevision: state.runtimeSelectionRevision,
      dismissedCurrentTabByConversationId: state.dismissedCurrentTabByConversationId,
      displayedCurrentTabByConversationId: state.displayedCurrentTabByConversationId,
      conversationFaviconStatusById: state.conversationFaviconStatusById,
      conversationHoverPreviewTextById: state.conversationHoverPreviewTextById,
      mode,
      pendingSeed,
      pendingSeedMentionContexts,
      pendingSeedHtmlContent,
      pendingSeedImageAttachments,
      activeConversation,
      activeChatContext,
    }),
    [
      activeChatContext,
      activeConversation,
      mode,
      pendingSeed,
      pendingSeedHtmlContent,
      pendingSeedImageAttachments,
      pendingSeedMentionContexts,
      state.activeBrowserTabId,
      state.activeBrowserViewContext,
      state.activeConversationIdByBrowserTabId,
      state.activeConversationIdByBrowserViewId,
      state.browserTabs,
      state.conversationFaviconStatusById,
      state.conversationHoverPreviewTextById,
      state.conversationHistoryByScopeId,
      state.conversationsByScopeId,
      state.dismissedCurrentTabByConversationId,
      state.displayedCurrentTabByConversationId,
      state.modeByBrowserTabId,
      state.modeByBrowserViewId,
      state.pendingSeedByBrowserTabId,
      state.pendingSeedHtmlContentByBrowserTabId,
      state.pendingSeedImageAttachmentsByBrowserTabId,
      state.pendingSeedMentionContextsByBrowserTabId,
      state.projectsById,
      state.runtimeByConversationId,
      state.runtimeStatusByConversationId,
      state.runtimeSelectionRevision,
      tabExtrasSnapshot,
    ],
  )
  const chromeStateSnapshot = React.useMemo<ChatHostChromeStateSnapshot>(
    () => ({
      activeConversationIdByBrowserTabId: state.activeConversationIdByBrowserTabId,
      conversationsByScopeId: state.conversationsByScopeId,
      conversationHistoryByScopeId: state.conversationHistoryByScopeId,
      projectsById: state.projectsById,
    }),
    [
      state.activeConversationIdByBrowserTabId,
      state.conversationHistoryByScopeId,
      state.conversationsByScopeId,
      state.projectsById,
    ],
  )
  const panelStateSnapshot = React.useMemo<ChatHostPanelStateSnapshot>(
    () => ({
      activeBrowserTabId: state.activeBrowserTabId,
      activeBrowserViewId,
      activeConversationId: activeConversation?.conversation.id ?? null,
      mode,
    }),
    [activeBrowserViewId, activeConversation?.conversation.id, mode, state.activeBrowserTabId],
  )

  // Stable action bag — `useChatHostActions()` consumers don't re-render on
  // state changes. Most callbacks are already `useCallback([], ...)` stable;
  // the few inline arrows close over `setModeForActive` (also stable).
  const actions = React.useMemo<ChatHostActions>(
    () => ({
      setActiveBrowserTabId,
      setActiveBrowserViewContext,
      setActiveBrowserTabContext,
      syncBrowserTabs,
      openFullscreen,
      openDocked,
      dockToSide: () => setModeForActive('docked'),
      expandToFullscreen: () => setModeForActive('fullscreen'),
      close: () => setModeForActive('closed'),
      clearPendingSeed,
      clearPendingSeedForBrowserTab,
      setPendingSeedForBrowserTab,
      getConversationsForScope: (scopeId) => stateRef.current.conversationsByScopeId[scopeId] ?? [],
      getConversationHistoryForScope: (scopeId) => stateRef.current.conversationHistoryByScopeId[scopeId] ?? [],
      getConversationByIdInScope: (scopeId, conversationId) =>
        stateRef.current.conversationsByScopeId[scopeId]?.find((conversation) => conversation.id === conversationId) ??
        stateRef.current.conversationHistoryByScopeId[scopeId]?.find((conversation) => conversation.id === conversationId),
      createConversation,
      createConversationForBrowserView,
      createConversationInScope,
      createConversationWithId,
      ensureConversationForTab,
      findConversationForTab,
      getSelectedConversationForTab,
      selectConversationForTab,
      openConversationForSurfaceBinding,
      openConversationForSurface,
      setActiveConversation,
      removeBrowserTab,
      removeConversation,
      openConversationFromHistory,
      removeConversationFromHistory,
      updateConversationLabel,
      markConversationMessageActivity,
      updateConversationInputState,
      getConversationInputState: (scopeId, conversationId) =>
        stateRef.current.conversationsByScopeId[scopeId]?.find((conversation) => conversation.id === conversationId)?.inputState,
      reorderConversationsForScope,
      clearAllChatTabs,
      updateBrowserTabExtras,
      getBrowserTabExtras: (browserTabId) => browserShellTabExtrasStore.getExtras(browserTabId) ?? stateRef.current.tabExtrasById[browserTabId],
      getFinderTargetState: () => {
        const current = stateRef.current
        return {
          conversationsByScopeId: current.conversationsByScopeId,
          conversationHistoryByScopeId: current.conversationHistoryByScopeId,
          projectsById: current.projectsById,
          tabExtrasById: current.tabExtrasById,
        }
      },
      getBrowserTabChatTransfer,
      adoptBrowserTabChatTransfer,
      migrateActiveConversationToScope,
      migrateEphemeralConversationToProjectScope,
      attachProjectToBrowserTab,
      detachProjectFromBrowserTab,
      getScopeIdForTab: getBrowserShellConversationScopeId,
      getScopeKindForTab: getBrowserShellConversationScopeKind,
      getRuntimeSelection,
      setRuntimeSelection,
      beginConversationTurn,
      setConversationFaviconStatus,
      setConversationHoverPreviewText,
      resolveChatContext,
      dismissCurrentTabAttachment,
      restoreCurrentTabAttachment,
      setDisplayedCurrentTab,
    }),
    [
      adoptBrowserTabChatTransfer,
      attachProjectToBrowserTab,
      clearAllChatTabs,
      clearPendingSeedForBrowserTab,
      clearPendingSeed,
      createConversation,
      createConversationForBrowserView,
      createConversationInScope,
      createConversationWithId,
      detachProjectFromBrowserTab,
      dismissCurrentTabAttachment,
      restoreCurrentTabAttachment,
      setDisplayedCurrentTab,
      ensureConversationForTab,
      findConversationForTab,
      getSelectedConversationForTab,
      markConversationMessageActivity,
      getBrowserTabChatTransfer,
      getRuntimeSelection,
      migrateActiveConversationToScope,
      migrateEphemeralConversationToProjectScope,
      openDocked,
      openConversationForSurfaceBinding,
      openConversationForSurface,
      openConversationFromHistory,
      openFullscreen,
      removeBrowserTab,
      removeConversation,
      removeConversationFromHistory,
      reorderConversationsForScope,
      resolveChatContext,
      setActiveBrowserTabId,
      setActiveBrowserViewContext,
      setActiveBrowserTabContext,
      setActiveConversation,
      setConversationFaviconStatus,
      setConversationHoverPreviewText,
      setModeForActive,
      selectConversationForTab,
      beginConversationTurn,
      setRuntimeSelection,
      setPendingSeedForBrowserTab,
      syncBrowserTabs,
      updateBrowserTabExtras,
      updateConversationInputState,
      updateConversationLabel,
    ],
  )

  const nativeShellChatOwner = React.useMemo(() => ({}), [])
  const renameChatTab = React.useCallback<RendererTabProductChatBinding['renameChatTab']>((
    tab,
    normalizedTitle,
  ) => {
    if (!isChatPageUrl(tab.url)) return false
    const request = {
      browserTabId: tab.tabId,
      profileId: rendererProfilesStore.getSnapshot().currentProfile?.id ?? null,
      label: getBrowserTabChromeTitle(tab, DEFAULT_CHAT_CHROME_TITLE),
    }
    const conversationId = parseChatPageUrl(tab.url)
    const target = conversationId
      ? findConversationForTab({ ...request, conversationId })
      : getSelectedConversationForTab(request)
    if (!target) return false
    if (normalizedTitle) {
      updateConversationLabel(target.scopeId, target.conversation.id, normalizedTitle)
    }
    return true
  }, [findConversationForTab, getSelectedConversationForTab, updateConversationLabel])
  React.useLayoutEffect(() => {
    rendererTabProductService.bindChat(nativeShellChatOwner, {
      prepareProjectTab: actions.removeBrowserTab,
      renameChatTab,
    })
  }, [
    actions.openDocked,
    actions.removeBrowserTab,
    nativeShellChatOwner,
    renameChatTab,
  ])
  React.useEffect(() => {
    return () => {
      rendererTabProductService.releaseChat(nativeShellChatOwner)
    }
  }, [nativeShellChatOwner])

  // Backward-compatible merged value for `useBrowserShellChatHost()`. Kept so
  // existing consumers don't need to migrate; new consumers should prefer
  // the focused `useChatHostState()` / `useChatHostActions()` accessors.
  const value = React.useMemo<BrowserShellChatHostContextValue>(
    () => ({ ...stateSnapshot, ...actions }),
    [actions, stateSnapshot],
  )

  React.useEffect(() => {
    if (
      !(window.browserShell.isAgentHarnessEnabled || (
        (import.meta.env as { DEV?: boolean }).DEV === true &&
        window.localStorage.getItem('browser-shell:chat-debug') === '1'
      ))
    ) {
      return
    }

    window.__browserShellChatDebug = {
      close: () => setModeForActive('closed'),
      getSnapshot: () => stateRef.current,
      openDocked,
      openDockedForHarness,
      openFullscreen,
    }

    return () => {
      if (window.__browserShellChatDebug?.openDocked === openDocked) {
        delete window.__browserShellChatDebug
      }
    }
  }, [openDocked, openDockedForHarness, openFullscreen, setModeForActive])

  return (
    <ChatHostActionsContext.Provider value={actions}>
      <ChatHostPanelStateContext.Provider value={panelStateSnapshot}>
        <ChatHostChromeStateContext.Provider value={chromeStateSnapshot}>
          <ChatHostStateContext.Provider value={stateSnapshot}>
            <ChatHostContext.Provider value={value}>{children}</ChatHostContext.Provider>
          </ChatHostStateContext.Provider>
        </ChatHostChromeStateContext.Provider>
      </ChatHostPanelStateContext.Provider>
    </ChatHostActionsContext.Provider>
  )
}

export function useBrowserShellChatHost(): BrowserShellChatHostContextValue {
  const context = React.useContext(ChatHostContext)
  if (!context) {
    throw new Error('useBrowserShellChatHost must be used within BrowserShellChatHostProvider')
  }
  return context
}

/**
 * Read the reactive chat-host state snapshot. Re-renders the consumer only
 * when one of the snapshot fields changes — does not subscribe to action
 * identity churn.
 */
export function useChatHostState(): ChatHostStateSnapshot {
  const context = React.useContext(ChatHostStateContext)
  if (!context) {
    throw new Error('useChatHostState must be used within BrowserShellChatHostProvider')
  }
  return context
}

export function useChatHostChromeState(): ChatHostChromeStateSnapshot {
  const context = React.useContext(ChatHostChromeStateContext)
  if (!context) {
    throw new Error('useChatHostChromeState must be used within BrowserShellChatHostProvider')
  }
  return context
}

/**
 * Read only the panel routing state needed by browser chrome/layout. This
 * avoids re-rendering frame chrome for unrelated conversation/input updates.
 */
export function useChatHostPanelState(): ChatHostPanelStateSnapshot {
  const context = React.useContext(ChatHostPanelStateContext)
  if (!context) {
    throw new Error('useChatHostPanelState must be used within BrowserShellChatHostProvider')
  }
  return context
}

/**
 * Read the stable chat-host action bag. Components that only invoke chat
 * actions (without rendering reactive state) should prefer this hook so
 * they don't re-render on unrelated state updates.
 */
export function useChatHostActions(): ChatHostActions {
  const context = React.useContext(ChatHostActionsContext)
  if (!context) {
    throw new Error('useChatHostActions must be used within BrowserShellChatHostProvider')
  }
  return context
}
