import {
  parseNewtabPresentationRuntime,
  type NewtabPresentationSeed,
  type NewtabPresentationSeedStorage,
} from '../internal-pages/newtab-presentation-seed'

/**
 * Per-chat memory of the runtime a chat page last presented (model, provider,
 * effort, speed, permissions).
 *
 * A chat page boots before its host can answer. Restored tabs are created by
 * the native session restore from main-process data, before the renderer that
 * owns conversation state exists, so their URL can only carry the shared
 * new-chat default (or nothing). Without this memory the boot shell paints
 * that default and the first host snapshot then swaps in the chat's own
 * model. The page records what it presented and repaints it synchronously.
 *
 * Presentation only: the host snapshot stays the authority and replaces this
 * value as soon as it arrives.
 */
export type ChatRuntimePresentation = NewtabPresentationSeed['runtime']

const KEY_PREFIX = 'radius:chat-runtime-presentation:v1:'
const INDEX_KEY = 'radius:chat-runtime-presentation:v1:index'
export const CHAT_RUNTIME_PRESENTATION_MEMORY_LIMIT = 200

function isChatId(chatId: string | null | undefined): chatId is string {
  return typeof chatId === 'string' && chatId.length > 0 && chatId.length <= 200
}

function readIndex(storage: NewtabPresentationSeedStorage): string[] {
  try {
    const parsed = JSON.parse(storage.getItem(INDEX_KEY) ?? '[]') as unknown
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => isChatId(entry)) : []
  } catch {
    return []
  }
}

function removeItem(storage: NewtabPresentationSeedStorage, key: string): void {
  if (typeof storage.removeItem === 'function') storage.removeItem(key)
  else storage.setItem(key, '')
}

export function readChatRuntimePresentation(
  storage: NewtabPresentationSeedStorage | null | undefined,
  chatId: string | null | undefined,
): ChatRuntimePresentation | null {
  if (!storage || !isChatId(chatId)) return null
  try {
    const raw = storage.getItem(KEY_PREFIX + chatId)
    return raw ? parseNewtabPresentationRuntime(JSON.parse(raw) as unknown) : null
  } catch {
    return null
  }
}

/**
 * Returns true when the stored value changed. Either way the chat becomes the
 * most recently used one, so a chat that keeps being reopened on the same
 * model is never evicted ahead of chats nobody has opened since.
 */
export function rememberChatRuntimePresentation(
  storage: NewtabPresentationSeedStorage | null | undefined,
  chatId: string | null | undefined,
  runtime: ChatRuntimePresentation,
): boolean {
  if (!storage || !isChatId(chatId)) return false
  // Normalizing drops the host's selection revision: a remembered value must
  // never outrank a live snapshot.
  const normalized = parseNewtabPresentationRuntime(runtime)
  if (!normalized) return false
  try {
    const serialized = JSON.stringify(normalized)
    const changed = storage.getItem(KEY_PREFIX + chatId) !== serialized
    const previousIndex = readIndex(storage)
    // Already stored and already the newest: nothing to write.
    if (!changed && previousIndex.at(-1) === chatId) return false
    if (changed) storage.setItem(KEY_PREFIX + chatId, serialized)
    const index = previousIndex.filter((entry) => entry !== chatId)
    index.push(chatId)
    for (const evicted of index.splice(0, Math.max(0, index.length - CHAT_RUNTIME_PRESENTATION_MEMORY_LIMIT))) {
      removeItem(storage, KEY_PREFIX + evicted)
    }
    storage.setItem(INDEX_KEY, JSON.stringify(index))
    return changed
  } catch {
    // Private or full storage: the chat still works, it only boots on the default.
    return false
  }
}
