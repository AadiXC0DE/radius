/**
 * Pure reducer for the small, conversation-keyed slices of
 * `BrowserShellChatHostState` introduced in this diff. Lives in its own
 * module so the dispatch semantics (idempotence, normalization) can be unit
 * tested without standing up React.
 *
 * The reducer is deliberately scoped to the new state slices —
 * `dismissedCurrentTabByConversationId`, `displayedCurrentTabByConversationId`,
 * and `runtimeByConversationId`. The conversation-list mutations
 * (createConversation, removeConversation, etc.) interleave with the
 * `browserShellTabExtrasStore` and remain inline in the provider for now;
 * they are tracked as future work in the maintainability plan.
 */

import type {
  BrowserShellChatHostState,
} from './browser-shell-chat-host'
import type {
  BrowserShellRuntimeProvider,
  BrowserShellRuntimeSelection,
} from '@shared/chat/contracts'
import { PI_RUNTIME_PROVIDER_ID } from '@shared/chat/contracts'
import type {
  PiCodexIntelligenceLevel,
  PiCodexSpeed,
} from '@shared/pi/codex-runtime-settings'
import { normalizeBrowserShellChatMode } from '../runtime/browser-shell-runtime-selection'

/**
 * Runtime-provider helpers needed by the reducer. Injected so the reducer
 * can be unit tested without loading the catalog module (which renders
 * provider icons via JSX and thus pulls React into the test runner).
 */
export interface ChatHostReducerDeps {
  normalizeRuntimeProvider: (
    provider?: BrowserShellRuntimeProvider,
  ) => BrowserShellRuntimeProvider
  defaultModelForProvider: (provider: BrowserShellRuntimeProvider) => string
  defaultIntelligenceLevel: PiCodexIntelligenceLevel
  defaultSpeed: PiCodexSpeed
  credentialSourceForRuntimeModel: (
    provider: BrowserShellRuntimeProvider,
    model?: string | null,
  ) => string | undefined
  normalizeIntelligenceLevel: (level?: string | null, model?: string | null) => PiCodexIntelligenceLevel
  normalizeSpeed: (speed?: string | null, model?: string | null) => PiCodexSpeed
}

export function dismissedCurrentTabKey(
  conversationId: string,
  browserTabId?: number | null,
): string {
  return browserTabId == null ? conversationId : `${conversationId}:tab:${browserTabId}`
}

export function isDismissedCurrentTabKeyForConversation(
  key: string,
  conversationId: string,
): boolean {
  return key === conversationId || key.startsWith(`${conversationId}:tab:`)
}

export type ChatHostAction =
  | { kind: 'dismissCurrentTab'; conversationId: string; browserTabId?: number | null }
  | { kind: 'restoreCurrentTab'; conversationId: string; browserTabId?: number | null }
  | {
      kind: 'setDisplayedCurrentTab'
      conversationId: string
      snapshot: { url: string; title: string; tabId?: string; favicon?: string } | null
    }
  | {
      kind: 'setRuntimeSelection'
      conversationId: string
      patch: Partial<BrowserShellRuntimeSelection>
      /**
       * Whether this selection reflects user intent and should seed future
       * chats. Automated repairs (e.g. normalizing a disabled provider) pass
       * false so they never overwrite the remembered selection.
       */
      recordLastUsed?: boolean
    }

const LAST_USED_RUNTIME_FIELDS = [
  'provider',
  'model',
  'credentialSource',
  'intelligenceLevel',
  'speed',
] as const

/**
 * Apply a `ChatHostAction` to the current state. Returns the same reference
 * when the action is a no-op (idempotent dismissals, identical snapshots,
 * etc.) so React can skip downstream renders via referential equality.
 */
export function chatHostReducer(
  state: BrowserShellChatHostState,
  action: ChatHostAction,
  deps: ChatHostReducerDeps,
): BrowserShellChatHostState {
  switch (action.kind) {
    case 'dismissCurrentTab': {
      const key = dismissedCurrentTabKey(action.conversationId, action.browserTabId)
      if (state.dismissedCurrentTabByConversationId[key]) return state
      return {
        ...state,
        dismissedCurrentTabByConversationId: {
          ...state.dismissedCurrentTabByConversationId,
          [key]: true,
        },
      }
    }
    case 'restoreCurrentTab': {
      if (action.browserTabId != null) {
        const key = dismissedCurrentTabKey(action.conversationId, action.browserTabId)
        if (!state.dismissedCurrentTabByConversationId[key]) return state
        const { [key]: _removed, ...rest } = state.dismissedCurrentTabByConversationId
        return { ...state, dismissedCurrentTabByConversationId: rest }
      }

      let changed = false
      const rest: Record<string, true> = {}
      for (const [key, value] of Object.entries(state.dismissedCurrentTabByConversationId)) {
        if (isDismissedCurrentTabKeyForConversation(key, action.conversationId)) {
          changed = true
          continue
        }
        rest[key] = value
      }
      if (!changed) return state
      return { ...state, dismissedCurrentTabByConversationId: rest }
    }
    case 'setDisplayedCurrentTab': {
      const current = state.displayedCurrentTabByConversationId[action.conversationId]
      if (action.snapshot === null) {
        if (!current) return state
        const { [action.conversationId]: _removed, ...rest } =
          state.displayedCurrentTabByConversationId
        return { ...state, displayedCurrentTabByConversationId: rest }
      }
      if (
        current
        && current.url === action.snapshot.url
        && current.title === action.snapshot.title
        && (current.tabId ?? undefined) === (action.snapshot.tabId ?? undefined)
        && (current.favicon ?? undefined) === (action.snapshot.favicon ?? undefined)
      ) {
        return state
      }
      return {
        ...state,
        displayedCurrentTabByConversationId: {
          ...state.displayedCurrentTabByConversationId,
          [action.conversationId]: {
            url: action.snapshot.url,
            title: action.snapshot.title,
            ...(action.snapshot.tabId ? { tabId: action.snapshot.tabId } : {}),
            ...(action.snapshot.favicon ? { favicon: action.snapshot.favicon } : {}),
          },
        },
      }
    }
    case 'setRuntimeSelection': {
      const current = state.runtimeByConversationId[action.conversationId] ?? {}
      const provider = deps.normalizeRuntimeProvider(action.patch.provider ?? current.provider)
      const providerChanged = Boolean(current.provider) && provider !== current.provider
      const model = action.patch.model ?? (providerChanged ? deps.defaultModelForProvider(provider) : current.model)
      const modelForNormalization = model ?? deps.defaultModelForProvider(provider)
      const intelligenceLevel = deps.normalizeIntelligenceLevel(
        action.patch.intelligenceLevel ?? current.intelligenceLevel ?? deps.defaultIntelligenceLevel,
        modelForNormalization,
      )
      const speed = deps.normalizeSpeed(
        action.patch.speed ?? current.speed ?? deps.defaultSpeed,
        modelForNormalization,
      )
      const requestedChatMode = action.patch.chatMode ?? current.chatMode
      const chatMode = normalizeBrowserShellChatMode(requestedChatMode, provider)
      const catalogCredentialSource = deps.credentialSourceForRuntimeModel(provider, modelForNormalization)
      const credentialSource = provider === PI_RUNTIME_PROVIDER_ID
        ? undefined
        : catalogCredentialSource
          ?? action.patch.credentialSource
          ?? (providerChanged ? undefined : current.credentialSource)
      const revision = (typeof current.revision === 'number' ? current.revision : 0) + 1
      const merged: Partial<BrowserShellRuntimeSelection> = {
        ...current,
        ...action.patch,
        provider,
        ...(model ? { model } : {}),
        ...(credentialSource ? { credentialSource } : { credentialSource: undefined }),
        intelligenceLevel,
        speed,
        chatMode,
        revision,
      }
      const recordLastUsed = action.recordLastUsed !== false
        && LAST_USED_RUNTIME_FIELDS.some((field) => action.patch[field] !== undefined)
      return {
        ...state,
        runtimeSelectionRevision: (state.runtimeSelectionRevision ?? 0) + 1,
        runtimeByConversationId: {
          ...state.runtimeByConversationId,
          [action.conversationId]: merged,
        },
        ...(recordLastUsed
          ? {
              lastUsedRuntimeSelection: Object.fromEntries(
                LAST_USED_RUNTIME_FIELDS
                  .map((field) => [field, merged[field]] as const)
                  .filter(([, value]) => value !== undefined),
              ) as Partial<BrowserShellRuntimeSelection>,
            }
          : {}),
      }
    }
  }
}
