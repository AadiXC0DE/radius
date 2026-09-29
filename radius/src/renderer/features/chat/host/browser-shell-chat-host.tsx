import * as React from 'react'

import type { TearOutChatTransfer } from '@shared/tabs/tab-tearout'
import type { BrowserShellWorkspaceKind } from '@shared/worktrees/contracts'
import {
  getBrowserShellConversationScopeId,
  getBrowserShellConversationScopeKind,
  type BrowserShellConversationScopeKind,
} from '@shared/chat/conversation-scope'
import {
  type BrowserShellChatCapabilities,
} from '@shared/chat/capabilities'
import type {
  BrowserPageAttachmentDescriptor,
  BrowserTabContext,
  ChatAttachment,
  MentionContextDescriptor,
} from '@inspector/contracts'
import type {
  BrowserShellBrowserViewContext,
  BrowserShellChatConversationTitleUpdatedPayload,
  BrowserShellPermissionMode,
  BrowserShellRuntimeProvider as SharedBrowserShellRuntimeProvider,
  BrowserShellRuntimeSelection as SharedBrowserShellRuntimeSelection,
  BrowserShellSurfaceMode,
} from '@shared/chat/contracts'
import {
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
  parsePiCodexIntelligenceLevel,
  parsePiCodexSpeed,
} from '@shared/pi/codex-runtime-settings'
import {
  clampRuntimeIntelligenceLevelForRuntimeModel,
  clampRuntimeSpeedForRuntimeModel,
  capabilitiesForRuntimeProvider,
  credentialSourceForRuntimeModel,
  defaultModelForProvider,
  normalizeBrowserShellRuntimeProvider,
  resolveBrowserShellRuntimeSelection,
  resolveRuntimeSelectionForConversation,
} from '@renderer/features/chat/runtime/browser-shell-runtime-providers'
import { useSettingsPreferencesSnapshot } from '@renderer/features/settings/state/settings-preferences-store'
import { useAgentAuthStatuses } from '@renderer/features/chat/host/hooks/use-agent-auth-statuses'
import { debugHarnessSelection } from '@renderer/features/chat/debug/harness-selection-debug-log'
import { DEFAULT_CHAT_CHROME_TITLE } from '@renderer/features/tabs/lib/browser-tab-title'
import type { BrowserTabFaviconStatus } from '@renderer/features/tabs/lib/browser-tab-display-metadata'
import type { TabFinderTargetState } from '@renderer/features/tabs/lib/tab-finder-target'
import { browserShellTabExtrasStore } from '@renderer/features/tabs/state/tab-extras-store'
import {
  planPersistedTabStatePrune,
  recordPersistedTabStatePrune,
} from './persisted-tab-state-prune'
import {
  findConversationById,
  findConversationForTab as findConversationForTabSelector,
  scopeRootForConversation,
  toBrowserTabContext,
} from './browser-shell-chat-host-selectors'
import {
  createProjectRecord,
  getProjectForConversation,
  projectPathFromScopeId,
  projectWorkspaceTabExtras,
  scratchPersistenceRootForConversation,
  upsertProjectRecord,
  withProjectWorkspace,
  withScratchWorkspace,
} from '../lib/chat-project-domain'
import {
  createEmptyChatConversationsState,
  dedupeConversations,
  generateConversationId,
  loadInitialChatConversationsState,
  persistChatConversationsState,
  splitOpenAndHistory,
  type ActiveConversationIdentity,
  type BrowserShellChatConversation,
  type BrowserShellChatConversationLabelUpdateOptions,
  type BrowserShellChatTabExtras,
  type ChatConversationsState,
  type EnsureConversationRequest,
} from '../context/chat-conversations-state'
import type { ChatPanelMode } from '../context/chat-panel-context'
import {
  chatHostReducer,
  dismissedCurrentTabKey,
  isDismissedCurrentTabKeyForConversation,
  type ChatHostAction,
  type ChatHostReducerDeps,
} from './browser-shell-chat-host-reducer'
import {
  buildChatConversationIndexEntries,
} from './chat-conversation-index-sync'
import {
  persistenceRootForConversation,
  scratchPersistenceRootForRequest,
} from '../lib/conversation-persistence-root'

export type BrowserShellRuntimeProvider = SharedBrowserShellRuntimeProvider
export type BrowserShellRuntimeSelection = SharedBrowserShellRuntimeSelection

export type { BrowserShellPermissionMode }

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
  /** User-visible page cards attached to the turn, when the surface supplies them. */
  attachedPages?: BrowserPageAttachmentDescriptor[]
  browserUrl?: string
  capabilities: BrowserShellChatCapabilities
}

export interface BrowserShellHostBrowserTab {
  tabId: number
  browserTabId?: number
  title: string
  url: string
  favicon?: string
  active: boolean
}

function normalizeConversationLabel(label: string): string {
  return label.replace(/\s+/g, ' ').trim()
}

function logChatTitleDebug(stage: string, detail: Record<string, unknown> = {}): void {
  console.info('[browser-shell:chat-title-debug]', JSON.stringify({
    stage,
    atMs: Date.now(),
    ...detail,
  }))
}

function isGenericConversationLabel(label: string): boolean {
  const normalized = normalizeConversationLabel(label).toLowerCase()
  return !normalized ||
    normalized === DEFAULT_CHAT_CHROME_TITLE.toLowerCase() ||
    normalized === 'new chat' ||
    normalized === 'chat' ||
    /^chat \d+$/.test(normalized)
}

function shouldApplyConversationLabelUpdate(
  conversation: BrowserShellChatConversation,
  label: string,
  options: BrowserShellChatConversationLabelUpdateOptions,
): boolean {
  const source = options.source ?? 'user'
  const replacePolicy = options.replacePolicy ?? 'always'
  const currentLabel = normalizeConversationLabel(conversation.label)
  const nextLabel = normalizeConversationLabel(label)
  if (!nextLabel) return false
  if (source !== 'user' && conversation.labelSource === 'user') return false
  if (currentLabel === nextLabel && conversation.labelSource === source) return false
  if (replacePolicy === 'if-generic') {
    return isGenericConversationLabel(currentLabel) || conversation.labelSource === 'default'
  }
  return true
}

function patchConversationLabel(
  conversation: BrowserShellChatConversation,
  label: string,
  options: BrowserShellChatConversationLabelUpdateOptions,
): BrowserShellChatConversation {
  const nextLabel = normalizeConversationLabel(label)
  const nextSource = options.source ?? 'user'
  if (!shouldApplyConversationLabelUpdate(conversation, nextLabel, options)) return conversation
  return { ...conversation, label: nextLabel, labelSource: nextSource }
}

function tabExtrasSyncFieldsEqual(
  left: BrowserShellChatTabExtras | undefined,
  right: BrowserShellChatTabExtras | undefined,
): boolean {
  return (left?.profileId ?? undefined) === (right?.profileId ?? undefined) &&
    (left?.projectPath ?? undefined) === (right?.projectPath ?? undefined) &&
    (left?.projectLabel ?? undefined) === (right?.projectLabel ?? undefined) &&
    (left?.workspaceKind ?? undefined) === (right?.workspaceKind ?? undefined) &&
    (left?.workspaceId ?? undefined) === (right?.workspaceId ?? undefined) &&
    (left?.sourceProjectPath ?? undefined) === (right?.sourceProjectPath ?? undefined) &&
    (left?.browsingSessionId ?? undefined) === (right?.browsingSessionId ?? undefined) &&
    (left?.persistenceRootPath ?? undefined) === (right?.persistenceRootPath ?? undefined)
}

type RuntimeSelectionByConversationId = Record<string, Partial<BrowserShellRuntimeSelection>>

const PERSISTED_TAB_STATE_PRUNE_SETTLE_MS = 3_000
// Chromium commits localStorage writes in five-second batches. Conversations
// and their tab bindings are the state a crash or force-quit must not lose, so
// ask main to flush shortly after each persist; the debounce keeps a burst of
// state changes to one disk write.
const DURABLE_STATE_FLUSH_DEBOUNCE_MS = 250
let durableStateFlushTimer: number | null = null
function scheduleDurableStateFlush(): void {
  if (typeof window === 'undefined') return
  const flush = window.browserShell?.durableState?.flush
  if (typeof flush !== 'function') return
  if (durableStateFlushTimer !== null) window.clearTimeout(durableStateFlushTimer)
  durableStateFlushTimer = window.setTimeout(() => {
    durableStateFlushTimer = null
    void flush().catch(() => undefined)
  }, DURABLE_STATE_FLUSH_DEBOUNCE_MS)
}

function browserTabsEqual(
  left: readonly BrowserShellHostBrowserTab[],
  right: readonly BrowserShellHostBrowserTab[],
): boolean {
  return left.length === right.length &&
    left.every((tab, index) => {
      const other = right[index]
      return (
        tab.tabId === other.tabId &&
        tab.browserTabId === other.browserTabId &&
        tab.title === other.title &&
        tab.url === other.url &&
        tab.favicon === other.favicon &&
        tab.active === other.active
      )
    })
}

function browserViewContextsEqual(
  left: BrowserShellBrowserViewContext | null,
  right: BrowserShellBrowserViewContext | null,
): boolean {
  if (left === right) return true
  if (!left || !right) return false
  return left.id === right.id &&
    left.slotId === right.slotId &&
    (left.focusedBrowserTabId ?? null) === (right.focusedBrowserTabId ?? null) &&
    left.visibleBrowserTabIds.length === right.visibleBrowserTabIds.length &&
    left.visibleBrowserTabIds.every((tabId, index) => tabId === right.visibleBrowserTabIds[index])
}

function fallbackBrowserViewContextForTab(browserTabId: number): BrowserShellBrowserViewContext {
  const slotId = `browser-tab:${browserTabId}`
  return {
    id: `tab-slot:${slotId}`,
    slotId,
    focusedBrowserTabId: browserTabId,
    visibleBrowserTabIds: [browserTabId],
  }
}

function getActiveBrowserViewId(state: BrowserShellChatHostState): string | null {
  if (state.activeBrowserViewContext) return state.activeBrowserViewContext.id
  return state.activeBrowserTabId === null ? null : fallbackBrowserViewContextForTab(state.activeBrowserTabId).id
}

function isImplicitBrowserContextEligibleUrl(rawUrl: string | undefined): boolean {
  const url = rawUrl?.trim()
  return Boolean(url)
}

function isChatPageContextUrl(rawUrl: string | undefined): boolean {
  return /^radius:\/\/chat(?:[/?#]|$)/i.test(rawUrl?.trim() ?? '')
}

function chatPageConversationIdFromUrl(rawUrl: string | undefined): string | null {
  const url = rawUrl?.trim()
  if (!url || !isChatPageContextUrl(url)) return null
  try {
    return new URL(url).searchParams.get('id')?.trim() || null
  } catch {
    return null
  }
}

function isImplicitBrowserContextEligibleTab(tab: BrowserTabContext | undefined): tab is BrowserTabContext {
  return Boolean(tab && isImplicitBrowserContextEligibleUrl(tab.url))
}

function browserTabUrlFromState(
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
  const requestedUrl = browserTabUrlFromState(state, requestedTabId)
  if (!isChatPageContextUrl(requestedUrl)) return requestedTabId
  return browserViewContext.visibleBrowserTabIds.find((tabId) => {
    const tabUrl = browserTabUrlFromState(state, tabId)
    return tabId !== requestedTabId && !isChatPageContextUrl(tabUrl) && isImplicitBrowserContextEligibleUrl(tabUrl)
  }) ?? requestedTabId
}

export type ChatSurfaceKind = 'chat-page' | 'sidechat'

export interface ChatSurfaceBinding {
  surfaceId: string
  surfaceKind: ChatSurfaceKind
  conversationId: string
  browserTabId: number
  browserViewId?: string
}

function chatPageSurfaceBinding(browserTabId: number, conversationId: string): ChatSurfaceBinding {
  return {
    surfaceId: `chat-page:${browserTabId}`,
    surfaceKind: 'chat-page',
    conversationId,
    browserTabId,
  }
}

function sideChatSurfaceBinding(
  browserViewContext: BrowserShellBrowserViewContext,
  browserTabId: number,
  conversationId: string,
): ChatSurfaceBinding {
  return {
    surfaceId: `sidechat:${browserViewContext.id}`,
    surfaceKind: 'sidechat',
    conversationId,
    browserTabId,
    browserViewId: browserViewContext.id,
  }
}

function surfaceModeForIdentity(
  state: BrowserShellChatHostState,
  identity: ActiveConversationIdentity,
): BrowserShellSurfaceMode {
  const viewId = identity.browserViewContext?.id
  if (viewId && state.activeConversationIdByBrowserViewId[viewId] === identity.conversation.id) {
    return 'side'
  }
  return 'chat-page'
}

interface CreateConversationBindingOptions {
  bindToTab?: boolean
}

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
  /**
   * Current-tab attachment dismissals. A bare conversation id is the legacy
   * whole-group dismissal; `${conversationId}:tab:${tabId}` hides only one
   * visible page card and removes only that tab from implicit context. The
   * user re-attaches by `@`-mentioning the active tab via the TipTap
   * suggestion menu, which clears the entries and brings cards back.
   */
  dismissedCurrentTabByConversationId: Record<string, true>
  /**
   * Per-conversation override for the implicit current-tab payload sent in
   * `currentBrowserTab` / `browserUrl`. The page-attachment hook publishes
   * the same `{ url, title }` it puts on the visible card here so the
   * request payload matches the card 1:1 even during navigation gaps where
   * the live `browserTabs` snapshot has already advanced to the new URL.
   * Absence falls back to the live `browserTabs` entry as before.
   */
  displayedCurrentTabByConversationId: Record<string, { url: string; title: string; tabId?: string; favicon?: string }>
  conversationFaviconStatusById: Record<string, BrowserTabFaviconStatus | null | undefined>
  conversationHoverPreviewTextById: Record<string, string | null | undefined>
}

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

function createInitialHostState(): BrowserShellChatHostState {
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

function removePendingSeedMaps(prev: PendingSeedMaps, browserTabId: number): PendingSeedMaps {
  const { [browserTabId]: _removedSeed, ...pendingSeedByBrowserTabId } = prev.pendingSeedByBrowserTabId
  const { [browserTabId]: _removedSeedMentions, ...pendingSeedMentionContextsByBrowserTabId } =
    prev.pendingSeedMentionContextsByBrowserTabId
  const { [browserTabId]: _removedSeedHtml, ...pendingSeedHtmlContentByBrowserTabId } =
    prev.pendingSeedHtmlContentByBrowserTabId
  const { [browserTabId]: _removedSeedImages, ...pendingSeedImageAttachmentsByBrowserTabId } =
    prev.pendingSeedImageAttachmentsByBrowserTabId
  return {
    pendingSeedByBrowserTabId,
    pendingSeedMentionContextsByBrowserTabId,
    pendingSeedHtmlContentByBrowserTabId,
    pendingSeedImageAttachmentsByBrowserTabId,
  }
}

const REDUCER_DEPS: ChatHostReducerDeps = {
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

export function BrowserShellChatHostProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<BrowserShellChatHostState>(createInitialHostState)
  const reducerDepsRef = React.useRef(REDUCER_DEPS)
  reducerDepsRef.current = REDUCER_DEPS
  const dispatch = React.useCallback((action: ChatHostAction) => {
    setState((prev) => chatHostReducer(prev, action, reducerDepsRef.current))
  }, [])
  const stateRef = React.useRef(state)
  const tabExtrasSnapshot = React.useSyncExternalStore(
    browserShellTabExtrasStore.subscribe,
    browserShellTabExtrasStore.getSnapshot,
    browserShellTabExtrasStore.getSnapshot,
  )
  stateRef.current = { ...state, tabExtrasById: tabExtrasSnapshot }

  React.useEffect(() => {
    persistChatConversationsState({
      projectsById: state.projectsById,
      conversationsByScopeId: state.conversationsByScopeId,
      conversationHistoryByScopeId: state.conversationHistoryByScopeId,
      activeConversationIdByBrowserTabId: state.activeConversationIdByBrowserTabId,
      tabExtrasById: tabExtrasSnapshot,
      runtimeByConversationId: state.runtimeByConversationId,
      runtimeStatusByConversationId: state.runtimeStatusByConversationId,
      dismissedCurrentTabByConversationId: state.dismissedCurrentTabByConversationId,
      displayedCurrentTabByConversationId: state.displayedCurrentTabByConversationId,
    })
    scheduleDurableStateFlush()
  }, [
    state.activeConversationIdByBrowserTabId,
    state.conversationHistoryByScopeId,
    state.conversationsByScopeId,
    state.dismissedCurrentTabByConversationId,
    state.displayedCurrentTabByConversationId,
    state.projectsById,
    state.runtimeByConversationId,
    state.runtimeStatusByConversationId,
    tabExtrasSnapshot,
  ])

  const conversationIndexEntries = React.useMemo(
    () => buildChatConversationIndexEntries({
      projectsById: state.projectsById,
      conversationsByScopeId: state.conversationsByScopeId,
      conversationHistoryByScopeId: state.conversationHistoryByScopeId,
    }, tabExtrasSnapshot),
    [
      state.conversationHistoryByScopeId,
      state.conversationsByScopeId,
      state.projectsById,
      tabExtrasSnapshot,
    ],
  )
  const conversationIndexSignature = React.useMemo(
    () => JSON.stringify(conversationIndexEntries),
    [conversationIndexEntries],
  )
  const publishedConversationIndexSignatureRef = React.useRef('')
  React.useEffect(() => {
    if (conversationIndexEntries.length === 0) return
    if (publishedConversationIndexSignatureRef.current === conversationIndexSignature) return
    publishedConversationIndexSignatureRef.current = conversationIndexSignature
    void window.browserShell.upsertChatConversations({
      conversations: conversationIndexEntries,
    }).catch(() => {
      // Durable chat history is best-effort; local renderer state still opens chats.
    })
  }, [conversationIndexEntries, conversationIndexSignature])

  // Declared new-chat defaults (~/.radius/settings.toml [chat] / [agents.*]).
  // Depending on the snapshot keeps runtime resolution live: a TOML edit
  // re-renders every message-free conversation that is still inheriting.
  const declaredChatDefaults = useSettingsPreferencesSnapshot().declaredChatDefaults
  const { statuses: agentAuthStatuses } = useAgentAuthStatuses()

  const getRuntimeSelection = React.useCallback((conversationId?: string | null): BrowserShellRuntimeSelection => {
    const patch = conversationId ? stateRef.current.runtimeByConversationId[conversationId] : undefined
    const status = conversationId
      ? stateRef.current.runtimeStatusByConversationId[conversationId] ?? 'inheriting'
      : 'inheriting'
    return resolveRuntimeSelectionForConversation(patch, declaredChatDefaults, status, {
      agentAuthStatuses,
    })
  }, [agentAuthStatuses, declaredChatDefaults])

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

  const setRuntimeSelection = React.useCallback(
    (conversationId: string, patch: Partial<BrowserShellRuntimeSelection>) => {
      const current = stateRef.current.runtimeByConversationId[conversationId] ?? null
      debugHarnessSelection('chat-host:set-runtime-selection', {
        conversationId,
        previousProvider: current?.provider ?? null,
        previousModel: current?.model ?? null,
        previousRevision: current?.revision ?? null,
        patch,
      })
      dispatch({ kind: 'setRuntimeSelection', conversationId, patch })
    },
    [dispatch],
  )

  const beginConversationTurn = React.useCallback(
    (
      scopeId: string,
      conversationId: string,
      selection: BrowserShellRuntimeSelection,
      timestamp = Date.now(),
    ) => {
      dispatch({
        kind: 'beginConversationTurn',
        scopeId,
        conversationId,
        selection: resolveBrowserShellRuntimeSelection({ patch: selection }),
        timestamp,
      })
    },
    [dispatch],
  )

  const setConversationFaviconStatus = React.useCallback((
    conversationId: string,
    status: BrowserTabFaviconStatus | null | undefined,
  ) => {
    setState((prev) => {
      const currentStatus = prev.conversationFaviconStatusById[conversationId] ?? null
      const nextStatus = status ?? null
      if (currentStatus === nextStatus) return prev

      if (!nextStatus) {
        const { [conversationId]: _removed, ...rest } = prev.conversationFaviconStatusById
        return {
          ...prev,
          conversationFaviconStatusById: rest,
        }
      }

      return {
        ...prev,
        conversationFaviconStatusById: {
          ...prev.conversationFaviconStatusById,
          [conversationId]: nextStatus,
        },
      }
    })
  }, [])

  const setConversationHoverPreviewText = React.useCallback((
    conversationId: string,
    previewText: string | null | undefined,
  ) => {
    setState((prev) => {
      const currentPreviewText = prev.conversationHoverPreviewTextById[conversationId]?.trim() || null
      const nextPreviewText = previewText?.trim() || null
      if (currentPreviewText === nextPreviewText) return prev

      if (!nextPreviewText) {
        const { [conversationId]: _removed, ...rest } = prev.conversationHoverPreviewTextById
        return {
          ...prev,
          conversationHoverPreviewTextById: rest,
        }
      }

      return {
        ...prev,
        conversationHoverPreviewTextById: {
          ...prev.conversationHoverPreviewTextById,
          [conversationId]: nextPreviewText,
        },
      }
    })
  }, [])

  const createConversationWithIdForBinding = React.useCallback(
    (
      request: EnsureConversationRequest & { conversationId: string },
      options: CreateConversationBindingOptions = {},
    ): ActiveConversationIdentity => {
      const bindToTab = options.bindToTab !== false
      const binding = bindToTab
        ? chatPageSurfaceBinding(request.browserTabId, request.conversationId)
        : null
      const scopeId = getBrowserShellConversationScopeId(request)
      const now = Date.now()
      const currentState = stateRef.current
      const rawRequestProject = request.projectPath?.trim()
        ? createProjectRecord(request.projectPath, request.projectLabel, now)
        : null
      const requestProject = rawRequestProject
        ? createProjectRecord(
            rawRequestProject.rootPath,
            request.projectLabel ?? currentState.projectsById[rawRequestProject.id]?.label,
            now,
            currentState.projectsById[rawRequestProject.id],
          )
        : null
      const existingExtras = browserShellTabExtrasStore.getExtras(request.browserTabId) ?? currentState.tabExtrasById[request.browserTabId]
      const existingConversationForRequest =
        currentState.conversationsByScopeId[scopeId]?.find((candidate) => candidate.id === request.conversationId) ??
        currentState.conversationHistoryByScopeId[scopeId]?.find((candidate) => candidate.id === request.conversationId)
      const scratchRootPath = requestProject
        ? undefined
        : persistenceRootForConversation(
          existingConversationForRequest,
          null,
          request.persistenceRootPath ?? existingExtras?.persistenceRootPath,
        ) ??
          (existingConversationForRequest
            ? undefined
            : scratchPersistenceRootForRequest(request.conversationId, request, existingExtras))
      const requestLabel = normalizeConversationLabel(request.label ?? '')
      const baseConversation: BrowserShellChatConversation = {
        id: request.conversationId,
        label: requestLabel || DEFAULT_CHAT_CHROME_TITLE,
        labelSource: requestLabel ? 'seed' : 'default',
        createdAt: now,
        lastUsedAt: now,
      }
      const nextConversation = requestProject
        ? withProjectWorkspace(baseConversation, requestProject)
        : withScratchWorkspace(baseConversation, { persistenceRootPath: scratchRootPath })
      const tabPersistenceRootPath = requestProject?.rootPath ?? scratchRootPath
      if (binding) {
        browserShellTabExtrasStore.updateExtras(binding.browserTabId, {
          activeConversationId: binding.conversationId,
          profileId: request.profileId ?? existingExtras?.profileId,
          ...projectWorkspaceTabExtras(requestProject),
          browsingSessionId: request.browsingSessionId ?? existingExtras?.browsingSessionId,
          persistenceRootPath: tabPersistenceRootPath,
        })
      }

      setState((prev) => {
        const projectsById = requestProject
          ? {
              ...prev.projectsById,
              [requestProject.id]: createProjectRecord(
                requestProject.rootPath,
                requestProject.label,
                now,
                prev.projectsById[requestProject.id],
                {
                  kind: requestProject.kind,
                  workspaceId: requestProject.workspaceId,
                  sourceProjectPath: requestProject.sourceProjectPath,
                },
              ),
            }
          : prev.projectsById
        const prevConversations = prev.conversationsByScopeId[scopeId] ?? []
        const prevHistory = prev.conversationHistoryByScopeId[scopeId] ?? []
        const existingConversation =
          prevConversations.find((candidate) => candidate.id === nextConversation.id) ??
          prevHistory.find((candidate) => candidate.id === nextConversation.id)
        const mergedConversation = existingConversation
          ? {
              ...existingConversation,
              ...nextConversation,
              label: requestLabel ? nextConversation.label : existingConversation.label,
              labelSource: requestLabel ? nextConversation.labelSource : existingConversation.labelSource,
              createdAt: existingConversation.createdAt,
            }
          : nextConversation
        const project = requestProject ? projectsById[requestProject.id] : null
        const mergedScratchRootPath = project
          ? undefined
          : persistenceRootForConversation(
            existingConversation,
            null,
            request.persistenceRootPath ?? prev.tabExtrasById[request.browserTabId]?.persistenceRootPath,
          ) ??
            (existingConversation ? undefined : scratchRootPath)
        const conversation = project
          ? withProjectWorkspace(mergedConversation, project)
          : withScratchWorkspace(mergedConversation, { persistenceRootPath: mergedScratchRootPath })
        const nextPersistenceRootPath = persistenceRootForConversation(
          conversation,
          project,
          tabPersistenceRootPath,
        )
        const { open, overflow } = splitOpenAndHistory([
          conversation,
          ...prevConversations.filter((candidate) => candidate.id !== conversation.id),
        ])
        const nextHistory = dedupeConversations([
          ...overflow,
          ...prevHistory.filter((candidate) => candidate.id !== conversation.id),
        ])

        const nextState = {
          ...prev,
          projectsById,
          conversationsByScopeId: { ...prev.conversationsByScopeId, [scopeId]: open },
          conversationHistoryByScopeId: { ...prev.conversationHistoryByScopeId, [scopeId]: nextHistory },
        }

        if (!binding) return nextState

        return {
          ...nextState,
          activeConversationIdByBrowserTabId: {
            ...prev.activeConversationIdByBrowserTabId,
            [binding.browserTabId]: binding.conversationId,
          },
          tabExtrasById: {
            ...prev.tabExtrasById,
            [binding.browserTabId]: {
              ...prev.tabExtrasById[binding.browserTabId],
              activeConversationId: binding.conversationId,
              profileId: request.profileId ?? prev.tabExtrasById[binding.browserTabId]?.profileId,
              ...projectWorkspaceTabExtras(project),
              browsingSessionId:
                request.browsingSessionId ?? prev.tabExtrasById[binding.browserTabId]?.browsingSessionId,
              persistenceRootPath: nextPersistenceRootPath,
            },
          },
          activeBrowserTabId: binding.browserTabId,
        }
      })
      return { browserTabId: request.browserTabId, scopeId, conversation: nextConversation }
    },
    [],
  )

  const createConversationWithId = React.useCallback(
    (request: EnsureConversationRequest & { conversationId: string }): ActiveConversationIdentity => (
      createConversationWithIdForBinding(request, { bindToTab: true })
    ),
    [createConversationWithIdForBinding],
  )

  const createConversation = React.useCallback(
    (request: EnsureConversationRequest): ActiveConversationIdentity => {
      const conversationId = generateConversationId(request.browserTabId)
      return createConversationWithId({
        ...request,
        conversationId,
      })
    },
    [createConversationWithId],
  )

  const openConversationForSurfaceBinding = React.useCallback(
    (request: EnsureConversationRequest & { conversationId?: string }): ActiveConversationIdentity => {
      const scopeId = getBrowserShellConversationScopeId(request)
      const currentState = stateRef.current
      if (request.conversationId) {
        const found = findConversationById(currentState, request.conversationId, scopeId)
        if (found) {
          return {
            browserTabId: request.browserTabId,
            scopeId: found.scopeId,
            conversation: found.conversation,
          }
        }
        return createConversationWithIdForBinding(
          { ...request, conversationId: request.conversationId },
          { bindToTab: false },
        )
      }

      return createConversationWithIdForBinding(
        { ...request, conversationId: generateConversationId(request.browserTabId) },
        { bindToTab: false },
      )
    },
    [createConversationWithIdForBinding],
  )

  const createConversationForBrowserView = React.useCallback(
    (
      request: EnsureConversationRequest,
      browserViewContext?: BrowserShellBrowserViewContext | null,
      mode?: Exclude<ChatPanelMode, 'closed'>,
    ): ActiveConversationIdentity => {
      const currentState = stateRef.current
      const targetViewContext = browserViewContext ?? currentState.activeBrowserViewContext ?? fallbackBrowserViewContextForTab(request.browserTabId)
      const ownerTabId = preferredSideChatOwnerTabId(currentState, request.browserTabId, targetViewContext)
      const ownerExtras = browserShellTabExtrasStore.getExtras(ownerTabId) ?? currentState.tabExtrasById[ownerTabId]
      const ownerRequest: EnsureConversationRequest = {
        ...request,
        browserTabId: ownerTabId,
        profileId: request.profileId ?? ownerExtras?.profileId,
        projectPath: request.projectPath ?? ownerExtras?.projectPath,
        projectLabel: request.projectLabel ?? ownerExtras?.projectLabel,
        browsingSessionId: request.browsingSessionId ?? ownerExtras?.browsingSessionId,
        persistenceRootPath: request.persistenceRootPath ?? ownerExtras?.persistenceRootPath,
      }
      const identity = openConversationForSurfaceBinding(ownerRequest)
      const binding = sideChatSurfaceBinding(targetViewContext, ownerTabId, identity.conversation.id)
      setState((prev) => ({
        ...prev,
        activeBrowserTabId: binding.browserTabId,
        activeBrowserViewContext: targetViewContext,
        activeConversationIdByBrowserViewId: {
          ...prev.activeConversationIdByBrowserViewId,
          [targetViewContext.id]: binding.conversationId,
        },
        ...(mode ? { modeByBrowserViewId: { ...prev.modeByBrowserViewId, [targetViewContext.id]: mode } } : {}),
        modeByBrowserTabId: mode
          ? { ...prev.modeByBrowserTabId, [binding.browserTabId]: mode }
          : prev.modeByBrowserTabId,
      }))
      return { ...identity, browserTabId: binding.browserTabId, browserViewContext: targetViewContext }
    },
    [openConversationForSurfaceBinding],
  )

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
      setState((prev) => {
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

  const setActiveBrowserTabId = React.useCallback((browserTabId: number | null) => {
    setState((prev) => (
      prev.activeBrowserTabId === browserTabId
        ? prev
        : { ...prev, activeBrowserTabId: browserTabId }
    ))
  }, [])

  const setActiveBrowserViewContext = React.useCallback((context: BrowserShellBrowserViewContext | null) => {
    setState((prev) => (
      browserViewContextsEqual(prev.activeBrowserViewContext, context)
        ? prev
        : { ...prev, activeBrowserViewContext: context }
    ))
  }, [])

  const setActiveBrowserTabContext = React.useCallback((request: EnsureConversationRequest) => {
    const now = Date.now()
    const currentState = stateRef.current
    const storeExtras = browserShellTabExtrasStore.getExtras(request.browserTabId)
    const existingExtras =
      storeExtras ?? currentState.tabExtrasById[request.browserTabId]
    const rawProject = request.projectPath?.trim()
      ? createProjectRecord(request.projectPath, request.projectLabel, now)
      : null
    const project = rawProject
      ? createProjectRecord(
          rawProject.rootPath,
          request.projectLabel ?? currentState.projectsById[rawProject.id]?.label,
          now,
          currentState.projectsById[rawProject.id],
        )
      : null
    const projectExtrasPatch: Partial<BrowserShellChatTabExtras> =
      request.projectPath === undefined
        ? {
            projectPath: existingExtras?.projectPath,
            projectLabel: request.projectLabel ?? existingExtras?.projectLabel,
            workspaceKind: existingExtras?.workspaceKind,
            workspaceId: existingExtras?.workspaceId,
            sourceProjectPath: existingExtras?.sourceProjectPath,
          }
        : projectWorkspaceTabExtras(project)
    const extrasPatch: Partial<BrowserShellChatTabExtras> = {
      profileId: request.profileId ?? existingExtras?.profileId,
      ...projectExtrasPatch,
      browsingSessionId:
        request.browsingSessionId ?? existingExtras?.browsingSessionId,
      persistenceRootPath:
        request.persistenceRootPath ?? existingExtras?.persistenceRootPath,
    }
    const nextStoreExtras = { ...storeExtras, ...extrasPatch }
    if (!tabExtrasSyncFieldsEqual(storeExtras, nextStoreExtras)) {
      browserShellTabExtrasStore.updateExtras(request.browserTabId, extrasPatch)
    }
    setState((prev) => {
      const currentExtras = prev.tabExtrasById[request.browserTabId]
      const nextExtras: BrowserShellChatTabExtras = {
        ...currentExtras,
        ...extrasPatch,
      }
      const projectsById = project
        ? {
            ...prev.projectsById,
            [project.id]: createProjectRecord(
              project.rootPath,
              project.label,
              now,
              prev.projectsById[project.id],
              {
                kind: project.kind,
                workspaceId: project.workspaceId,
                sourceProjectPath: project.sourceProjectPath,
              },
            ),
          }
        : prev.projectsById
      const projectsChanged = projectsById !== prev.projectsById
      const extrasChanged = !tabExtrasSyncFieldsEqual(currentExtras, nextExtras)
      const activeChanged = prev.activeBrowserTabId !== request.browserTabId
      if (!projectsChanged && !extrasChanged && !activeChanged) return prev

      return {
        ...prev,
        projectsById,
        activeBrowserTabId: request.browserTabId,
        tabExtrasById: extrasChanged
          ? {
              ...prev.tabExtrasById,
              [request.browserTabId]: nextExtras,
            }
          : prev.tabExtrasById,
      }
    })
  }, [])

  const getSelectedConversationForTab = React.useCallback((request: EnsureConversationRequest): ActiveConversationIdentity | null => {
    const currentState = stateRef.current
    const extras = browserShellTabExtrasStore.getExtras(request.browserTabId) ?? currentState.tabExtrasById[request.browserTabId]
    const scopeRequest = {
      ...request,
      profileId: request.profileId ?? extras?.profileId,
      projectPath: request.projectPath ?? extras?.projectPath,
      browsingSessionId: request.browsingSessionId ?? extras?.browsingSessionId,
      persistenceRootPath: request.persistenceRootPath ?? extras?.persistenceRootPath,
    }
    const scopeId = getBrowserShellConversationScopeId(scopeRequest)
    const conversationId =
      currentState.activeConversationIdByBrowserTabId[request.browserTabId] ??
      extras?.activeConversationId
    if (!conversationId) return null
    const found = findConversationById(currentState, conversationId, scopeId)
    if (!found) return null
    return { browserTabId: request.browserTabId, scopeId: found.scopeId, conversation: found.conversation }
  }, [])

  const findConversationForTab = React.useCallback(
    (request: EnsureConversationRequest & { conversationId: string }): ActiveConversationIdentity | null => {
      const currentState = stateRef.current
      const extras = browserShellTabExtrasStore.getExtras(request.browserTabId) ?? currentState.tabExtrasById[request.browserTabId]
      return findConversationForTabSelector(currentState, request, extras)
    },
    [],
  )

  const selectConversationForTab = React.useCallback(
    (request: EnsureConversationRequest & { conversationId: string }): ActiveConversationIdentity | null => {
      const currentState = stateRef.current
      const extras = browserShellTabExtrasStore.getExtras(request.browserTabId) ?? currentState.tabExtrasById[request.browserTabId]
      const scopeRequest = {
        ...request,
        profileId: request.profileId ?? extras?.profileId,
        projectPath: request.projectPath ?? extras?.projectPath,
        browsingSessionId: request.browsingSessionId ?? extras?.browsingSessionId,
        persistenceRootPath: request.persistenceRootPath ?? extras?.persistenceRootPath,
      }
      const scopeId = getBrowserShellConversationScopeId(scopeRequest)
      const found = findConversationById(currentState, request.conversationId, scopeId)
      if (!found) return null
      const project = getProjectForConversation(found.conversation, currentState.projectsById)
      const persistenceRootPath = persistenceRootForConversation(
        found.conversation,
        project,
        request.persistenceRootPath ?? extras?.persistenceRootPath,
      )
      const extrasPatch: Partial<BrowserShellChatTabExtras> = {
        activeConversationId: found.conversation.id,
        ...projectWorkspaceTabExtras(project),
        persistenceRootPath,
      }
      const binding = chatPageSurfaceBinding(request.browserTabId, found.conversation.id)
      browserShellTabExtrasStore.updateExtras(binding.browserTabId, extrasPatch)
      setState((prev) => ({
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
      }))
      return { browserTabId: binding.browserTabId, scopeId: found.scopeId, conversation: found.conversation }
    },
    [],
  )

  const openConversationForSurface = React.useCallback(
    (request: EnsureConversationRequest & { conversationId?: string }): ActiveConversationIdentity => {
      if (request.conversationId) {
        const selected = selectConversationForTab({ ...request, conversationId: request.conversationId })
        if (selected) return selected
        return createConversationWithId({ ...request, conversationId: request.conversationId })
      }
      const selected = getSelectedConversationForTab(request)
      return selected ?? createConversation(request)
    },
    [createConversation, createConversationWithId, getSelectedConversationForTab, selectConversationForTab],
  )

  const syncBrowserTabs = React.useCallback((tabs: BrowserShellHostBrowserTab[]) => {
    setState((prev) => (
      browserTabsEqual(prev.browserTabs, tabs)
        ? prev
        : { ...prev, browserTabs: tabs }
    ))
  }, [])

  // Persisted per-tab state is keyed by browser tab id and shared across
  // windows. Once this window's tab list has arrived, ask main for every live
  // tab id in every window and drop keys nothing owns any more. Runs once per
  // host mount, after a settle so restore adoption in other windows has
  // started; every drop is recorded (see persisted-tab-state-prune).
  const hasBrowserTabs = state.browserTabs.length > 0
  const prunedPersistedTabStateRef = React.useRef(false)
  React.useEffect(() => {
    if (!hasBrowserTabs || prunedPersistedTabStateRef.current) return
    const liveBrowserTabIds = window.browserShell?.tabIdentity?.liveBrowserTabIds
    if (typeof liveBrowserTabIds !== 'function') return
    prunedPersistedTabStateRef.current = true
    let cancelled = false
    const timer = window.setTimeout(() => {
      void liveBrowserTabIds().then((response) => {
        if (cancelled || !response || !Array.isArray(response.ids)) return
        const extrasTabIds = Object.keys(browserShellTabExtrasStore.getSnapshot()).map(Number)
        const activeConversationTabIds = Object.keys(stateRef.current.activeConversationIdByBrowserTabId).map(Number)
        const plan = planPersistedTabStatePrune({
          extrasTabIds,
          activeConversationTabIds,
          liveTabIds: response.ids,
          windowCount: response.windowCount,
        })
        const withState = new Set([...extrasTabIds, ...activeConversationTabIds])
        recordPersistedTabStatePrune({
          ...plan,
          at: Date.now(),
          liveWithoutState: response.ids.filter((id) => !withState.has(id)),
        })
        if (plan.drop.length === 0) return
        for (const entry of plan.drop) {
          if (entry.hadExtras) browserShellTabExtrasStore.removeExtras(entry.browserTabId)
        }
        setState((prev) => {
          const activeConversationIdByBrowserTabId = { ...prev.activeConversationIdByBrowserTabId }
          let changed = false
          for (const entry of plan.drop) {
            if (entry.browserTabId in activeConversationIdByBrowserTabId) {
              delete activeConversationIdByBrowserTabId[entry.browserTabId]
              changed = true
            }
          }
          return changed ? { ...prev, activeConversationIdByBrowserTabId } : prev
        })
      }).catch(() => {
        // Best effort: a failed query leaves persisted state untouched.
      })
    }, PERSISTED_TAB_STATE_PRUNE_SETTLE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [hasBrowserTabs])

  const openPanelForTab = React.useCallback(
    (
      mode: Exclude<ChatPanelMode, 'closed'>,
      seedPrompt?: string,
      browserTabId?: number | null,
      browserViewContext?: BrowserShellBrowserViewContext | null,
    ) => {
      const normalizedSeed = seedPrompt && seedPrompt.trim().length > 0 ? seedPrompt : null
      const currentState = stateRef.current
      const requestedViewContext = browserViewContext ?? null
      const targetTabId = browserTabId ??
        requestedViewContext?.focusedBrowserTabId ??
        requestedViewContext?.visibleBrowserTabIds[0] ??
        currentState.activeBrowserTabId
      if (targetTabId === null || targetTabId === undefined) return
      const activeViewContainsTarget = currentState.activeBrowserViewContext?.visibleBrowserTabIds.includes(targetTabId) === true ||
        currentState.activeBrowserViewContext?.focusedBrowserTabId === targetTabId
      const targetViewContext = requestedViewContext ??
        (activeViewContainsTarget ? currentState.activeBrowserViewContext : null) ??
        fallbackBrowserViewContextForTab(targetTabId)
      const ownerTabId = preferredSideChatOwnerTabId(currentState, targetTabId, targetViewContext)
      const extras = browserShellTabExtrasStore.getExtras(ownerTabId) ?? currentState.tabExtrasById[ownerTabId]
      const request = {
        browserTabId: ownerTabId,
        profileId: extras?.profileId,
        projectPath: extras?.projectPath,
        projectLabel: extras?.projectLabel,
        browsingSessionId: extras?.browsingSessionId,
        persistenceRootPath: extras?.persistenceRootPath,
        label: DEFAULT_CHAT_CHROME_TITLE,
      }
      const triggeringTabUrl = browserTabUrlFromState(currentState, targetTabId)
      const existingViewConversationId = currentState.activeConversationIdByBrowserViewId[targetViewContext.id]
      const triggeringChatConversationId = chatPageConversationIdFromUrl(triggeringTabUrl)
      const reusableViewConversationId = existingViewConversationId === triggeringChatConversationId
        ? undefined
        : existingViewConversationId
      const identity = openConversationForSurfaceBinding({
        ...request,
        ...(reusableViewConversationId ? { conversationId: reusableViewConversationId } : {}),
      })
      const binding = sideChatSurfaceBinding(targetViewContext, ownerTabId, identity.conversation.id)
      setState((prev) => ({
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
    },
    [openConversationForSurfaceBinding],
  )

  const openFullscreen = React.useCallback((
    seedPrompt?: string,
    browserTabId?: number | null,
    browserViewContext?: BrowserShellBrowserViewContext | null,
  ) => {
    openPanelForTab('fullscreen', seedPrompt, browserTabId, browserViewContext)
  }, [openPanelForTab])

  const openDocked = React.useCallback((
    seedPrompt?: string,
    browserTabId?: number | null,
    browserViewContext?: BrowserShellBrowserViewContext | null,
  ) => {
    openPanelForTab('docked', seedPrompt, browserTabId, browserViewContext)
  }, [openPanelForTab])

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
    setState((prev) => ({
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
    setState((prev) => {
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
    setState((prev) => {
      if (prev.activeBrowserTabId === null) return prev
      if (!prev.pendingSeedByBrowserTabId[prev.activeBrowserTabId]) return prev
      return {
        ...prev,
        ...clearPendingSeedMaps(prev, prev.activeBrowserTabId),
      }
    })
  }, [])

  const clearPendingSeedForBrowserTab = React.useCallback((browserTabId: number) => {
    setState((prev) => {
      if (!prev.pendingSeedByBrowserTabId[browserTabId]) return prev
      return {
        ...prev,
        ...clearPendingSeedMaps(prev, browserTabId),
      }
    })
  }, [])

  const setPendingSeedForBrowserTab = React.useCallback((
    browserTabId: number,
    seedPrompt: string | null | undefined,
    mentionContexts: MentionContextDescriptor[] = [],
    htmlContent?: string,
    imageAttachments: ChatAttachment[] = [],
  ) => {
    const normalizedSeed = seedPrompt && seedPrompt.trim().length > 0 ? seedPrompt.trim() : null
    const normalizedHtmlContent = htmlContent?.trim() || undefined
    setState((prev) => ({
      ...prev,
      ...(normalizedSeed
        ? setPendingSeedMaps(prev, browserTabId, {
            prompt: normalizedSeed,
            mentionContexts,
            htmlContent: normalizedHtmlContent,
            imageAttachments,
          })
        : clearPendingSeedMaps(prev, browserTabId)),
    }))
  }, [])

  const removeBrowserTab = React.useCallback((browserTabId: number) => {
    browserShellTabExtrasStore.removeExtras(browserTabId)
    setState((prev) => {
      const { [browserTabId]: _removed, ...rest } = prev.activeConversationIdByBrowserTabId
      const { [browserTabId]: _removedExtras, ...restExtras } = prev.tabExtrasById
      const { [browserTabId]: _removedMode, ...restModes } = prev.modeByBrowserTabId
      const activeBrowserViewContext = prev.activeBrowserViewContext
        ? (() => {
            const visibleBrowserTabIds = prev.activeBrowserViewContext.visibleBrowserTabIds.filter((tabId) => tabId !== browserTabId)
            if (visibleBrowserTabIds.length === 0) return null
            return {
              ...prev.activeBrowserViewContext,
              focusedBrowserTabId:
                prev.activeBrowserViewContext.focusedBrowserTabId === browserTabId
                  ? visibleBrowserTabIds[0] ?? null
                  : prev.activeBrowserViewContext.focusedBrowserTabId ?? null,
              visibleBrowserTabIds,
            }
          })()
        : null
      return {
        ...prev,
        activeConversationIdByBrowserTabId: rest,
        tabExtrasById: restExtras,
        modeByBrowserTabId: restModes,
        ...removePendingSeedMaps(prev, browserTabId),
        activeBrowserTabId: prev.activeBrowserTabId === browserTabId ? null : prev.activeBrowserTabId,
        activeBrowserViewContext,
      }
    })
  }, [])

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
    setState((prev) => {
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
    setState((prev) => {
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
    setState((prev) => {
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
    setState((prev) => {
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

  const updateConversationLabel = React.useCallback((
    scopeId: string,
    conversationId: string,
    label: string,
    options: BrowserShellChatConversationLabelUpdateOptions = {},
  ) => {
    const normalizedLabel = normalizeConversationLabel(label)
    if (!normalizedLabel) return
    setState((prev) => ({
      ...prev,
      conversationsByScopeId: {
        ...prev.conversationsByScopeId,
        [scopeId]: (prev.conversationsByScopeId[scopeId] ?? []).map((conversation) =>
          conversation.id === conversationId
            ? patchConversationLabel(conversation, normalizedLabel, options)
            : conversation,
        ),
      },
      conversationHistoryByScopeId: {
        ...prev.conversationHistoryByScopeId,
        [scopeId]: (prev.conversationHistoryByScopeId[scopeId] ?? []).map((conversation) =>
          conversation.id === conversationId
            ? patchConversationLabel(conversation, normalizedLabel, options)
            : conversation,
        ),
      },
    }))
  }, [])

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
    setState((prev) => {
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

  const markConversationMessageActivity = React.useCallback((
    scopeId: string,
    conversationId: string,
    timestamp = Date.now(),
  ) => {
    const mark = (conversation: BrowserShellChatConversation) =>
      conversation.id === conversationId
        ? { ...conversation, lastMessageAt: timestamp, lastUsedAt: Math.max(conversation.lastUsedAt, timestamp) }
        : conversation

    setState((prev) => ({
      ...prev,
      conversationsByScopeId: {
        ...prev.conversationsByScopeId,
        [scopeId]: (prev.conversationsByScopeId[scopeId] ?? []).map(mark),
      },
      conversationHistoryByScopeId: {
        ...prev.conversationHistoryByScopeId,
        [scopeId]: (prev.conversationHistoryByScopeId[scopeId] ?? []).map(mark),
      },
    }))
  }, [])

  const updateConversationInputState = React.useCallback(
    (scopeId: string, conversationId: string, inputState: Partial<NonNullable<BrowserShellChatConversation['inputState']>>) => {
      const hasInputValue = typeof inputState.inputValue === 'string'
      const hasInputHtmlValue = Object.prototype.hasOwnProperty.call(inputState, 'inputHtmlValue')
      if (!hasInputValue && !hasInputHtmlValue) return

      const applyInputStatePatch = (
        current: BrowserShellChatConversation['inputState'],
      ): NonNullable<BrowserShellChatConversation['inputState']> => {
        const nextInputState = {
          inputValue: current?.inputValue ?? '',
          ...(current?.inputHtmlValue ? { inputHtmlValue: current.inputHtmlValue } : {}),
        }
        if (hasInputValue) {
          nextInputState.inputValue = inputState.inputValue ?? ''
        }
        if (hasInputHtmlValue) {
          if (inputState.inputHtmlValue) {
            nextInputState.inputHtmlValue = inputState.inputHtmlValue
          } else {
            delete nextInputState.inputHtmlValue
          }
        }
        return nextInputState
      }
      setState((prev) => ({
        ...prev,
        conversationsByScopeId: {
          ...prev.conversationsByScopeId,
          [scopeId]: (prev.conversationsByScopeId[scopeId] ?? []).map((conversation) =>
            conversation.id === conversationId
              ? { ...conversation, inputState: applyInputStatePatch(conversation.inputState) }
              : conversation,
          ),
        },
      }))
    },
    [],
  )

  const reorderConversationsForScope = React.useCallback((scopeId: string, conversations: BrowserShellChatConversation[]) => {
    setState((prev) => ({
      ...prev,
      conversationsByScopeId: { ...prev.conversationsByScopeId, [scopeId]: dedupeConversations(conversations) },
    }))
  }, [])

  const clearAllChatTabs = React.useCallback(() => {
    setState((prev) => ({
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

  const updateBrowserTabExtras = React.useCallback((browserTabId: number, extras: Partial<BrowserShellChatTabExtras>) => {
    const project = extras.projectPath?.trim()
      ? createProjectRecord(extras.projectPath, extras.projectLabel, Date.now(), undefined, {
          kind: extras.workspaceKind,
          workspaceId: extras.workspaceId,
          sourceProjectPath: extras.sourceProjectPath,
        })
      : null
    browserShellTabExtrasStore.updateExtras(browserTabId, extras)
    setState((prev) => ({
      ...prev,
      projectsById: project
        ? {
            ...prev.projectsById,
            [project.id]: createProjectRecord(project.rootPath, project.label, Date.now(), prev.projectsById[project.id], {
              kind: extras.workspaceKind,
              workspaceId: extras.workspaceId,
              sourceProjectPath: extras.sourceProjectPath,
            }),
          }
        : prev.projectsById,
      tabExtrasById: {
        ...prev.tabExtrasById,
        [browserTabId]: { ...prev.tabExtrasById[browserTabId], ...extras },
      },
    }))
  }, [])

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
    setState((prev) => {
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

  const migrateActiveConversationToScope = React.useCallback((browserTabId: number, sourceScopeId: string, targetScopeId: string) => {
    const conversationId = stateRef.current.activeConversationIdByBrowserTabId[browserTabId]
    const conversation = stateRef.current.conversationsByScopeId[sourceScopeId]?.find(
      (candidate) => candidate.id === conversationId,
    )
    if (!conversation) return
    setState((prev) => {
      const targetProjectPath = projectPathFromScopeId(targetScopeId)
      const project = targetProjectPath
        ? upsertProjectRecord(
            prev.projectsById,
            targetProjectPath,
            prev.tabExtrasById[browserTabId]?.projectLabel,
            Date.now(),
          )
        : null
      const projectsById = project
        ? { ...prev.projectsById, [project.id]: project }
        : prev.projectsById
      const scratchRootPath = project
        ? undefined
        : persistenceRootForConversation(conversation, null, prev.tabExtrasById[browserTabId]?.persistenceRootPath) ??
          scratchPersistenceRootForConversation(conversation.id, {
            profileId: prev.tabExtrasById[browserTabId]?.profileId,
            browsingSessionId: prev.tabExtrasById[browserTabId]?.browsingSessionId,
          })
      const nextConversation = project
        ? withProjectWorkspace(conversation, project)
        : withScratchWorkspace(conversation, { persistenceRootPath: scratchRootPath })
      return {
        ...prev,
        projectsById,
        conversationsByScopeId: {
          ...prev.conversationsByScopeId,
          [sourceScopeId]: (prev.conversationsByScopeId[sourceScopeId] ?? []).filter(
            (candidate) => candidate.id !== conversation.id,
          ),
          [targetScopeId]: dedupeConversations([
            nextConversation,
            ...(prev.conversationsByScopeId[targetScopeId] ?? []),
          ]),
        },
      }
    })
  }, [])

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
      setState((prev) => ({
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

  const detachProjectFromBrowserTab = React.useCallback(
    (browserTabId: number) => {
      const extras = browserShellTabExtrasStore.getExtras(browserTabId) ?? stateRef.current.tabExtrasById[browserTabId]
      const sourceScopeId = getBrowserShellConversationScopeId({
        browserTabId,
        profileId: extras?.profileId,
        projectPath: extras?.projectPath,
        browsingSessionId: extras?.browsingSessionId,
      })
      const targetScopeId = getBrowserShellConversationScopeId({
        browserTabId,
        profileId: extras?.profileId,
        browsingSessionId: extras?.browsingSessionId,
      })
      const conversationId = stateRef.current.activeConversationIdByBrowserTabId[browserTabId] ?? extras?.activeConversationId
      const persistenceRootPath = conversationId
        ? scratchPersistenceRootForConversation(conversationId, {
            profileId: extras?.profileId,
            browsingSessionId: extras?.browsingSessionId,
          })
        : extras?.persistenceRootPath
      updateBrowserTabExtras(browserTabId, {
        projectPath: undefined,
        projectLabel: undefined,
        persistenceRootPath,
        workspaceKind: undefined,
        workspaceId: undefined,
        sourceProjectPath: undefined,
      })
      migrateActiveConversationToScope(browserTabId, sourceScopeId, targetScopeId)
      if (conversationId) {
        setRuntimeSelection(conversationId, { agentExecutionMode: 'no-project-browsing' })
      }
    },
    [migrateActiveConversationToScope, setRuntimeSelection, updateBrowserTabExtras],
  )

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

  const resolveChatContext = React.useCallback(
    (
      identity: ActiveConversationIdentity | null | undefined,
      options?: { browserTabs?: readonly BrowserShellHostBrowserTab[] },
    ): BrowserShellChatContext | null => {
      if (!identity) return null
      const extras = browserShellTabExtrasStore.getExtras(identity.browserTabId) ?? stateRef.current.tabExtrasById[identity.browserTabId]
      const project = getProjectForConversation(identity.conversation, stateRef.current.projectsById)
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
      const openBrowserTabs = (options?.browserTabs ?? stateRef.current.browserTabs).map(toBrowserTabContext)
      const matchedTab = openBrowserTabs.find((tab) => tab.tabId === String(identity.browserTabId))
      const browserViewContext = identity.browserViewContext ?? stateRef.current.activeBrowserViewContext ?? undefined
      const visibleTabIdSet = new Set((browserViewContext?.visibleBrowserTabIds ?? []).map(String))
      const visibleBrowserTabs = openBrowserTabs.filter((tab) => visibleTabIdSet.has(String(tab.tabId)))
      const focusedVisibleTab = browserViewContext?.focusedBrowserTabId === undefined || browserViewContext.focusedBrowserTabId === null
        ? undefined
        : visibleBrowserTabs.find((tab) => tab.tabId === String(browserViewContext.focusedBrowserTabId))
      // The implicit current-tab attachments can be dismissed via each
      // PageReferenceCard X above the composer. While a card is dismissed we
      // drop that tab from the implicit request payload, but keep
      // `openBrowserTabs` intact so explicit `@`-mentions still resolve.
      const dismissedMap = stateRef.current.dismissedCurrentTabByConversationId
      const dismissedGroup = Boolean(dismissedMap[identity.conversation.id])
      const isBrowserTabDismissed = (tab: BrowserTabContext | undefined): boolean => {
        if (!tab) return false
        const numericTabId = Number(tab.tabId)
        return Number.isFinite(numericTabId) && Boolean(dismissedMap[dismissedCurrentTabKey(identity.conversation.id, numericTabId)])
      }
      // Prefer the page-attachment hook's published "what the card shows"
      // snapshot so the request payload mirrors the visible card 1:1 even
      // during navigation gaps (where `matchedTab` has already advanced to
      // the new URL while the card is still rendering the previous page).
      const overrideTab = stateRef.current.displayedCurrentTabByConversationId[identity.conversation.id]
      const overrideBrowserTab = overrideTab
        ? (() => {
            const tabId = overrideTab.tabId ?? String(identity.browserTabId)
            // The displayed-tab override is conversation-scoped and can lag a
            // browser-view change by one React effect. Never let a stale card
            // snapshot from the previous visible split (for example Figma +
            // Drive) outrank the current browser view after the user switches
            // the sidechat to a different page.
            if (browserViewContext && !visibleTabIdSet.has(tabId)) return undefined
            const known = openBrowserTabs.find((tab) => tab.tabId === tabId)
            const favicon = overrideTab.favicon ?? known?.favicon
            // Keep the fork-native / WebContents identity from the open-tab
            // snapshot: the card snapshot only knows the renderer handle, and
            // the browser harness seeds its target from `browserTabId`.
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
      const implicitVisibleBrowserTabs = dismissedGroup
        ? undefined
        : eligibleVisibleTabs
      // `currentBrowserTab.url` mirrors the visible card, which deliberately
      // lags navigation (sticky snapshot until the new page's title lands).
      // `browserUrl` is the harness-facing URL and follows the live tab, so a
      // start page that redirected or has not committed yet still corroborates
      // the tab the context names (Mind2Web first-call misses: ups.com →
      // /us/en/home, craigslist.org → geo subdomain, Cloudflare interstitials).
      const liveCurrentTab = currentBrowserTab
        ? openBrowserTabs.find((tab) => tab.tabId === currentBrowserTab.tabId)
        : undefined
      const runtime = getRuntimeSelection(identity.conversation.id)
      const agentExecutionMode = project ? 'project' : runtime.agentExecutionMode
      const surfaceMode = surfaceModeForIdentity(stateRef.current, identity)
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
        runtime: {
          ...runtime,
          agentExecutionMode,
        },
        surfaceMode,
        currentBrowserTab,
        visibleBrowserTabs: implicitVisibleBrowserTabs,
        browserViewContext,
        openBrowserTabs,
        browserUrl: liveCurrentTab?.url || currentBrowserTab?.url,
        capabilities: capabilitiesForRuntimeProvider(runtime.provider),
      }
    },
    [getRuntimeSelection],
  )

  const activeChatContext = React.useMemo(
    () => resolveChatContext(activeConversation, { browserTabs: state.browserTabs }),
    [activeConversation, resolveChatContext, state.browserTabs],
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
      mode,
    }),
    [activeBrowserViewId, mode, state.activeBrowserTabId],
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
