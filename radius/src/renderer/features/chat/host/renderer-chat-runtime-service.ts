import { browserShellTabExtrasStore } from '@renderer/features/tabs/state/tab-extras-store'
import type { BrowserShellAgentAuthStatuses } from '@shared/agent-auth/contracts'
import type { BrowserShellRuntimeSelection } from '@shared/chat/contracts'
import type { DeclaredRuntimeDefaults } from '../runtime/browser-shell-runtime-selection'
import {
  resolveBrowserShellRuntimeSelection,
  resolveRuntimeSelectionForConversation,
  resolveInitialRuntimeSelection,
} from '../runtime/browser-shell-runtime-selection'
import { debugHarnessSelection } from '../debug/harness-selection-debug-log'
import type { BrowserShellChatHostState } from './browser-shell-chat-host-state'
import { rendererChatHostStore } from './renderer-chat-host-store'
import { rendererAgentAuthStatusStore } from './renderer-agent-auth-status-store'
import { settingsPreferencesStore } from '@renderer/features/settings/state/settings-preferences-store'

interface RendererChatRuntimeStateSource {
  getSnapshot: () => BrowserShellChatHostState
  dispatch: typeof rendererChatHostStore.dispatch
}

interface RendererChatRuntimeSettingsSource {
  getSnapshot: () => { declaredChatDefaults: DeclaredRuntimeDefaults | null }
  subscribe: (listener: () => void) => () => void
}

interface RendererChatRuntimeAuthSource {
  getSnapshot: () => { statuses: BrowserShellAgentAuthStatuses | null }
  subscribe: (listener: () => void) => () => void
  start?: () => boolean
}

/**
 * Renderer-window owner of chat runtime resolution and committed selection.
 *
 * React may subscribe to its revision for compatibility rendering, but runtime
 * commands and defaults are resolved from stores at call time.
 */
export class RendererChatRuntimeService {
  private started = false
  private revision = 0
  private unsubscribers: Array<() => void> = []
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly state: RendererChatRuntimeStateSource = rendererChatHostStore,
    private readonly settings: RendererChatRuntimeSettingsSource = settingsPreferencesStore,
    private readonly auth: RendererChatRuntimeAuthSource = rendererAgentAuthStatusStore,
    private readonly tabExtras: Pick<typeof browserShellTabExtrasStore, 'getExtras' | 'updateExtras'> = browserShellTabExtrasStore,
  ) {}

  readonly getSnapshot = (): number => this.revision

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  start(): boolean {
    if (this.started) return false
    this.started = true
    this.auth.start?.()
    this.unsubscribers = [
      this.settings.subscribe(this.refresh),
      this.auth.subscribe(this.refresh),
    ]
    return true
  }

  dispose(): boolean {
    if (!this.started) return false
    this.started = false
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe()
    return true
  }

  readonly getRuntimeSelection = (
    conversationId?: string | null,
  ): BrowserShellRuntimeSelection => {
    const state = this.state.getSnapshot()
    const patch = conversationId ? state.runtimeByConversationId[conversationId] : undefined
    const status = conversationId
      ? state.runtimeStatusByConversationId[conversationId] ?? 'inheriting'
      : 'inheriting'
    return resolveRuntimeSelectionForConversation(
      patch,
      this.settings.getSnapshot().declaredChatDefaults,
      status,
      { agentAuthStatuses: this.auth.getSnapshot().statuses },
    )
  }

  readonly getRuntimeSelectionForTab = (browserTabId: number): BrowserShellRuntimeSelection => {
    const extras = this.tabExtras.getExtras(browserTabId)
    const conversationId = extras?.activeConversationId
      ?? this.state.getSnapshot().activeConversationIdByBrowserTabId[browserTabId]
    const selection = conversationId ? this.getRuntimeSelection(conversationId)
      : extras?.startChatRuntime
        ? resolveBrowserShellRuntimeSelection({ patch: extras.startChatRuntime })
        : resolveInitialRuntimeSelection(this.settings.getSnapshot().declaredChatDefaults, {
            agentExecutionMode: 'project', agentAuthStatuses: this.auth.getSnapshot().statuses,
          })
    const { revision: _sourceRevision, ...runtime } = selection
    return runtime
  }

  readonly setStartRuntimeSelection = (browserTabId: number, selection: BrowserShellRuntimeSelection): void => {
    const runtime = resolveBrowserShellRuntimeSelection({ patch: selection })
    this.tabExtras.updateExtras(browserTabId, { startChatRuntime: runtime })
  }

  readonly setRuntimeSelection = (
    conversationId: string,
    patch: Partial<BrowserShellRuntimeSelection>,
  ): void => {
    const current = this.state.getSnapshot().runtimeByConversationId[conversationId] ?? null
    debugHarnessSelection('chat-runtime-service:set-runtime-selection', {
      conversationId,
      previousProvider: current?.provider ?? null,
      previousModel: current?.model ?? null,
      previousRevision: current?.revision ?? null,
      patch,
    })
    this.state.dispatch({ kind: 'setRuntimeSelection', conversationId, patch })
  }

  readonly beginConversationTurn = (
    scopeId: string,
    conversationId: string,
    selection: BrowserShellRuntimeSelection,
    timestamp = Date.now(),
  ): void => {
    this.state.dispatch({
      kind: 'beginConversationTurn',
      scopeId,
      conversationId,
      selection: resolveBrowserShellRuntimeSelection({ patch: selection }),
      timestamp,
    })
  }

  private readonly refresh = (): void => {
    this.revision += 1
    for (const listener of this.listeners) listener()
  }
}

export const rendererChatRuntimeService = new RendererChatRuntimeService()

export function initializeWindowRendererChatRuntime(): void {
  rendererChatRuntimeService.start()
}
