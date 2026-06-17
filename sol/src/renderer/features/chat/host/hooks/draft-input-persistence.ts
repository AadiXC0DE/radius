export const DRAFT_INPUT_PERSIST_DELAY_MS = 250

export interface DraftInputPersistenceIdentity {
  scopeId: string
  conversationId: string
}

export interface DraftInputPersistenceValue {
  inputValue: string
  inputHtmlValue?: string
}

interface CreateDraftInputPersistenceOptions {
  persist: (identity: DraftInputPersistenceIdentity, value: DraftInputPersistenceValue) => void
  delayMs?: number
  setTimeoutFn?: typeof globalThis.setTimeout
  clearTimeoutFn?: typeof globalThis.clearTimeout
}

type TimerHandle = ReturnType<typeof globalThis.setTimeout>

function cloneIdentity(identity: DraftInputPersistenceIdentity): DraftInputPersistenceIdentity {
  return {
    scopeId: identity.scopeId,
    conversationId: identity.conversationId,
  }
}

function cloneValue(value: DraftInputPersistenceValue): DraftInputPersistenceValue {
  return {
    inputValue: value.inputValue,
    ...(value.inputHtmlValue ? { inputHtmlValue: value.inputHtmlValue } : {}),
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
      first.conversationId === second.conversationId,
  )
}

function sameValue(
  first: DraftInputPersistenceValue,
  second: DraftInputPersistenceValue,
): boolean {
  return first.inputValue === second.inputValue &&
    (first.inputHtmlValue ?? undefined) === (second.inputHtmlValue ?? undefined)
}

export function createDraftInputPersistence({
  persist,
  delayMs = DRAFT_INPUT_PERSIST_DELAY_MS,
  setTimeoutFn = globalThis.setTimeout,
  clearTimeoutFn = globalThis.clearTimeout,
}: CreateDraftInputPersistenceOptions) {
  let timer: TimerHandle | null = null
  let latestIdentity: DraftInputPersistenceIdentity | null = null
  let latestValue: DraftInputPersistenceValue = { inputValue: '' }
  let persistedIdentity: DraftInputPersistenceIdentity | null = null
  let persistedValue: DraftInputPersistenceValue = { inputValue: '' }

  const clearTimer = () => {
    if (timer === null) return
    clearTimeoutFn(timer)
    timer = null
  }

  const persistLatest = () => {
    clearTimer()
    if (!latestIdentity) return
    if (sameIdentity(latestIdentity, persistedIdentity) && sameValue(latestValue, persistedValue)) {
      return
    }

    persist(latestIdentity, cloneValue(latestValue))
    persistedIdentity = cloneIdentity(latestIdentity)
    persistedValue = cloneValue(latestValue)
  }

  const setLatest = (identity: DraftInputPersistenceIdentity, value: DraftInputPersistenceValue) => {
    latestIdentity = cloneIdentity(identity)
    latestValue = cloneValue(value)
  }

  return {
    setBaseline(identity: DraftInputPersistenceIdentity, value: DraftInputPersistenceValue) {
      clearTimer()
      setLatest(identity, value)
      persistedIdentity = cloneIdentity(identity)
      persistedValue = cloneValue(value)
    },

    schedule(identity: DraftInputPersistenceIdentity, value: DraftInputPersistenceValue) {
      setLatest(identity, value)
      clearTimer()
      timer = setTimeoutFn(persistLatest, delayMs)
    },

    commit(identity: DraftInputPersistenceIdentity, value: DraftInputPersistenceValue) {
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
