import {
  persistChatConversationsState,
} from '../context/chat-conversations-state'
import { browserShellTabExtrasStore } from '@renderer/features/tabs/state/tab-extras-store'
import {
  rendererProjectTabBindingService,
  type ProjectTabBindingEvent,
} from '@renderer/features/tabs/runtime/project-tab-binding-service'
import {
  applyProjectTabBindingEventToChatHostState,
  chatHostReducer,
  type ChatHostAction,
  type ChatHostReducerDeps,
} from './browser-shell-chat-host-reducer'
import {
  buildChatConversationIndexEntries,
} from './chat-conversation-index-sync'
import {
  CHAT_HOST_REDUCER_DEPS,
  createInitialBrowserShellChatHostState,
  type BrowserShellChatHostState,
} from './browser-shell-chat-host-state'

export interface RendererChatHostPersistenceHost {
  persist: (state: BrowserShellChatHostState) => void
  publishConversationIndex: (
    entries: ReturnType<typeof buildChatConversationIndexEntries>,
  ) => Promise<void>
}

interface RendererChatHostProjectBindingSource {
  subscribe: (listener: (event: ProjectTabBindingEvent) => void) => () => void
}

interface RendererChatHostTabExtrasSource {
  getSnapshot: typeof browserShellTabExtrasStore.getSnapshot
  subscribe: typeof browserShellTabExtrasStore.subscribe
}

function createWindowRendererChatHostPersistenceHost(): RendererChatHostPersistenceHost {
  return {
    persist: persistChatConversationsState,
    publishConversationIndex: async (conversations) => {
      await window.browserShell.upsertChatConversations({ conversations })
    },
  }
}

export type RendererChatHostStateUpdate =
  | BrowserShellChatHostState
  | ((previous: BrowserShellChatHostState) => BrowserShellChatHostState)

/** Renderer-window owner of chat/project state and persistence side effects. */
export class RendererChatHostStore {
  private snapshot: BrowserShellChatHostState
  private started = false
  private unsubscribeProjectBindings: (() => void) | null = null
  private unsubscribeTabExtras: (() => void) | null = null
  private publishedConversationIndexSignature = ''
  private readonly listeners = new Set<() => void>()

  constructor(
    initialState: BrowserShellChatHostState = createInitialBrowserShellChatHostState(),
    private readonly reducerDeps: ChatHostReducerDeps = CHAT_HOST_REDUCER_DEPS,
    private readonly projectBindings: RendererChatHostProjectBindingSource =
      rendererProjectTabBindingService,
    private readonly tabExtras: RendererChatHostTabExtrasSource = browserShellTabExtrasStore,
    private readonly persistence: RendererChatHostPersistenceHost =
      createWindowRendererChatHostPersistenceHost(),
  ) {
    this.snapshot = initialState
  }

  readonly getSnapshot = (): BrowserShellChatHostState => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly setState = (update: RendererChatHostStateUpdate): boolean => {
    const next = typeof update === 'function' ? update(this.snapshot) : update
    if (next === this.snapshot) return false
    this.snapshot = next
    for (const listener of this.listeners) listener()
    if (this.started) this.publishSideEffects()
    return true
  }

  readonly dispatch = (action: ChatHostAction): boolean => (
    this.setState((previous) => chatHostReducer(previous, action, this.reducerDeps))
  )

  start(): boolean {
    if (this.started) return false
    this.started = true
    this.unsubscribeProjectBindings = this.projectBindings.subscribe((event) => {
      this.setState((previous) => applyProjectTabBindingEventToChatHostState(
        previous,
        event,
        this.reducerDeps,
      ))
    })
    this.unsubscribeTabExtras = this.tabExtras.subscribe(this.publishSideEffects)
    this.publishSideEffects()
    return true
  }

  dispose(): boolean {
    if (!this.started) return false
    this.started = false
    this.unsubscribeProjectBindings?.()
    this.unsubscribeProjectBindings = null
    this.unsubscribeTabExtras?.()
    this.unsubscribeTabExtras = null
    return true
  }

  private readonly publishSideEffects = (): void => {
    const tabExtrasById = this.tabExtras.getSnapshot()
    this.persistence.persist({
      ...this.snapshot,
      tabExtrasById,
    })
    const entries = buildChatConversationIndexEntries(this.snapshot, tabExtrasById)
    if (entries.length === 0) return
    const signature = JSON.stringify(entries)
    if (signature === this.publishedConversationIndexSignature) return
    this.publishedConversationIndexSignature = signature
    void this.persistence.publishConversationIndex(entries).catch(() => {
      // Durable chat history is best-effort; local renderer state still opens chats.
    })
  }
}

export const rendererChatHostStore = new RendererChatHostStore()

export function initializeWindowRendererChatHost(): void {
  rendererChatHostStore.start()
}
