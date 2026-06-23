export const DRAFT_INPUT_PERSIST_DELAY_MS = 250

export interface DraftInputPersistenceIdentity {
  scopeId: string
  conversationId: string
  surfaceId?: string
}

interface CreateDraftInputPersistenceOptions {
  persist: (identity: DraftInputPersistenceIdentity, value: string) => void
  delayMs?: number
  setTimeoutFn?: typeof globalThis.setTimeout
  clearTimeoutFn?: typeof globalThis.clearTimeout
}

type TimerHandle = ReturnType<typeof globalThis.setTimeout>

function cloneIdentity(identity: DraftInputPersistenceIdentity): DraftInputPersistenceIdentity {
  return {
    scopeId: identity.scopeId,
    conversationId: identity.conversationId,
    ...(identity.surfaceId ? { surfaceId: identity.surfaceId } : {}),
  }
}

function sameIdentity(
  first: DraftInputPersistenceIdentity | null,
  second: DraftInputPersistenceIdentity | null,
): boolean {
  return Boolean(
    first &&
      second &&
      first.scopeId === second.scopeId &&
      first.conversationId === second.conversationId &&
      first.surfaceId === second.surfaceId,
  )
}

export function createDraftInputPersistence({
  persist,
  delayMs = DRAFT_INPUT_PERSIST_DELAY_MS,
  setTimeoutFn = globalThis.setTimeout,
  clearTimeoutFn = globalThis.clearTimeout,
}: CreateDraftInputPersistenceOptions) {
  let timer: TimerHandle | null = null
  let latestIdentity: DraftInputPersistenceIdentity | null = null
  let latestValue = ''
  let persistedIdentity: DraftInputPersistenceIdentity | null = null
  let persistedValue = ''

  const clearTimer = () => {
    if (timer === null) return
    clearTimeoutFn(timer)
    timer = null
  }

  const persistLatest = () => {
    clearTimer()
    if (!latestIdentity) return
    if (sameIdentity(latestIdentity, persistedIdentity) && latestValue === persistedValue) {
      return
    }

    persist(latestIdentity, latestValue)
    persistedIdentity = cloneIdentity(latestIdentity)
    persistedValue = latestValue
  }

  const setLatest = (identity: DraftInputPersistenceIdentity, value: string) => {
    latestIdentity = cloneIdentity(identity)
    latestValue = value
  }

  return {
    setBaseline(identity: DraftInputPersistenceIdentity, value: string) {
      clearTimer()
      setLatest(identity, value)
      persistedIdentity = cloneIdentity(identity)
      persistedValue = value
    },

    schedule(identity: DraftInputPersistenceIdentity, value: string) {
      setLatest(identity, value)
      clearTimer()
      timer = setTimeoutFn(persistLatest, delayMs)
    },

    commit(identity: DraftInputPersistenceIdentity, value: string) {
      setLatest(identity, value)
      persistLatest()
    },

    flush() {
      persistLatest()
    },

    dispose() {
      persistLatest()
    },
  }
}
