import {
  normalizeChatPageContextSeed,
  readChatPageContextSeedFromUrl,
  stripChatPageContextSeedFromUrl,
  type ChatPageContextSeed,
} from '@shared/chat/chat-page-context'
import { parseChatPageUrl } from '@shared/chat/chat-url'

const HISTORY_KEY = 'radiusChatPageContext'
type BootstrapSnapshot = {
  seed: ChatPageContextSeed | undefined
  fresh: boolean
  dismissedPageContextId: string | null
}

/** Shared by plain-DOM boot and React. Never put page context in the shared
 * profile/newtab cache: it belongs to this document and history entry only. */
export function createChatPageContextBootstrap(rawUrl: string, history?: Pick<History, 'state' | 'replaceState'>) {
  const urlSeed = readChatPageContextSeedFromUrl(rawUrl)
  const stored = history?.state?.[HISTORY_KEY]
  const storedSeed = normalizeChatPageContextSeed(stored?.seed)
  const seed = urlSeed ?? (storedSeed?.chatId === parseChatPageUrl(rawUrl) ? storedSeed : undefined)
  let snapshot: BootstrapSnapshot = {
    seed,
    fresh: Boolean(urlSeed),
    dismissedPageContextId: !urlSeed && seed && stored?.dismissedPageContextId === seed.page.id
      ? stored.dismissedPageContextId : null,
  }
  const listeners = new Set<() => void>()
  const persist = (cleanUrl?: string) => {
    if (!history || !seed) return
    try {
      history.replaceState({ ...history.state, [HISTORY_KEY]: {
        seed, dismissedPageContextId: snapshot.dismissedPageContextId,
      } }, '', cleanUrl)
    } catch {
      // A restricted history API must not delay first paint or disable removal.
    }
  }
  persist(stripChatPageContextSeedFromUrl(rawUrl))
  return {
    read: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    dismiss: (id: string) => {
      if (id !== seed?.page.id || snapshot.dismissedPageContextId === id) return
      snapshot = { ...snapshot, dismissedPageContextId: id }
      persist()
      for (const listener of listeners) listener()
    },
    restore: (id: string) => {
      if (id !== seed?.page.id || snapshot.dismissedPageContextId !== id) return
      snapshot = { ...snapshot, dismissedPageContextId: null }
      persist()
      for (const listener of listeners) listener()
    },
  }
}

export const chatPageContextBootstrap = createChatPageContextBootstrap(
  typeof window === 'undefined' ? '' : window.location.href,
  typeof window === 'undefined' ? undefined : window.history,
)
