import * as React from 'react'

import type {
  BrowserShellChatBackgroundTask,
  BrowserShellChatBackgroundTasksGetResponse,
  BrowserShellChatBackgroundTasksSnapshot,
} from '@shared/chat/contracts'
import {
  createExternalStore,
  type ExternalStore,
} from '@renderer/shared/state/create-external-store'

export interface ChatBackgroundTasksSource {
  getTasks: (conversationId: string) => Promise<BrowserShellChatBackgroundTasksGetResponse>
  subscribe: (listener: (snapshot: BrowserShellChatBackgroundTasksSnapshot) => void) => () => void
}

export interface ChatBackgroundTasksRegistry {
  getStore: (conversationId: string) => ExternalStore<BrowserShellChatBackgroundTasksSnapshot>
}

const EMPTY_TASKS: BrowserShellChatBackgroundTask[] = []
const EMPTY_STORE = createExternalStore<BrowserShellChatBackgroundTasksSnapshot>({
  initial: { conversationId: '', tasks: EMPTY_TASKS },
})

/**
 * Build a renderer-local cache over the main-process background-task registry.
 * The bridge owns the data; React only subscribes to a synchronous projection
 * of it. Each renderer process creates one registry and reuses a store per
 * conversation so remounts can synchronously render the last known snapshot.
 */
export function createChatBackgroundTasksRegistry(
  source: ChatBackgroundTasksSource,
): ChatBackgroundTasksRegistry {
  const stores = new Map<string, ExternalStore<BrowserShellChatBackgroundTasksSnapshot>>()

  const getStore = (conversationId: string): ExternalStore<BrowserShellChatBackgroundTasksSnapshot> => {
    const existing = stores.get(conversationId)
    if (existing) return existing

    let store: ExternalStore<BrowserShellChatBackgroundTasksSnapshot>
    store = createExternalStore<BrowserShellChatBackgroundTasksSnapshot>({
      initial: { conversationId, tasks: [] },
      onActivate: () => {
        let disposed = false
        let receivedChange = false
        const unsubscribe = source.subscribe((snapshot) => {
          if (disposed || snapshot.conversationId !== conversationId) return
          receivedChange = true
          store.setState(snapshot)
        })

        void source.getTasks(conversationId).then((response) => {
          if (
            disposed
            || receivedChange
            || !response.ok
            || response.conversationId !== conversationId
          ) {
            return
          }
          store.setState({ conversationId, tasks: response.tasks })
        }).catch(() => {
          if (!disposed && !receivedChange) {
            store.setState({ conversationId, tasks: [] })
          }
        })

        return () => {
          disposed = true
          unsubscribe()
        }
      },
    })
    stores.set(conversationId, store)
    return store
  }

  return { getStore }
}

export function useChatBackgroundTasks(
  conversationId: string | null,
  registry: ChatBackgroundTasksRegistry,
): BrowserShellChatBackgroundTask[] {
  const store = conversationId ? registry.getStore(conversationId) : EMPTY_STORE
  const snapshot = React.useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  )
  return conversationId && snapshot.conversationId === conversationId
    ? snapshot.tasks
    : EMPTY_TASKS
}
