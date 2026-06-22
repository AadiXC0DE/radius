import * as React from 'react'

import type { ActiveConversationIdentity } from '../../context/chat-conversations-context'
import {
  createDraftInputPersistence,
  type DraftInputPersistenceIdentity,
} from './draft-input-persistence'

type UpdateInputState = (
  scopeId: string,
  conversationId: string,
  patch: { inputValue?: string },
) => void

interface UseDraftInputResult {
  input: string
  setInput: (next: string) => void
  commitInput: (next: string) => void
  flushInput: () => void
}

function sameIdentity(
  first: DraftInputPersistenceIdentity,
  second: DraftInputPersistenceIdentity,
): boolean {
  return first.scopeId === second.scopeId &&
    first.conversationId === second.conversationId &&
    first.surfaceId === second.surfaceId
}

const surfaceDraftInputByKey = new Map<string, string>()

function surfaceDraftInputKey(identity: DraftInputPersistenceIdentity): string | null {
  return identity.surfaceId
    ? `${identity.surfaceId}:${identity.scopeId}:${identity.conversationId}`
    : null
}

function readInitialInputValue(identity: DraftInputPersistenceIdentity, persistedValue: string): string {
  const surfaceKey = surfaceDraftInputKey(identity)
  return surfaceKey ? surfaceDraftInputByKey.get(surfaceKey) ?? persistedValue : persistedValue
}

/**
 * Bridge between the per-conversation persisted draft input value and
 * the controlled `<ChatInput value=... onChange=...>` state. When a
 * `surfaceId` is provided, unsent input is keyed to that mounted surface
 * instead of the portable conversation transcript.
 *
 * Keystrokes stay local to the composer. Conversation context is only
 * updated on the debounce boundary, or synchronously when the draft has
 * to be durable before a send, blur, conversation switch, or unmount.
 */
export function useDraftInput(
  activeConversation: ActiveConversationIdentity,
  updateInputState: UpdateInputState,
  surfaceId?: string,
): UseDraftInputResult {
  const conversationId = activeConversation.conversation.id
  const scopeId = activeConversation.scopeId
  const persistedValue = activeConversation.conversation.inputState?.inputValue ?? ''
  const initialIdentity = React.useMemo<DraftInputPersistenceIdentity>(
    () => ({ scopeId, conversationId, ...(surfaceId ? { surfaceId } : {}) }),
    [conversationId, scopeId, surfaceId],
  )
  const initialInputValue = React.useMemo(
    () => readInitialInputValue(initialIdentity, persistedValue),
    [initialIdentity, persistedValue],
  )
  const updateInputStateRef = React.useRef(updateInputState)
  const identityRef = React.useRef<DraftInputPersistenceIdentity>(initialIdentity)
  const [input, setInputState] = React.useState(() => initialInputValue)
  const persistenceRef = React.useRef<ReturnType<typeof createDraftInputPersistence> | null>(null)

  React.useEffect(() => {
    updateInputStateRef.current = updateInputState
  }, [updateInputState])

  if (!persistenceRef.current) {
    persistenceRef.current = createDraftInputPersistence({
      persist: (identity, value) => {
        const surfaceKey = surfaceDraftInputKey(identity)
        if (surfaceKey) {
          surfaceDraftInputByKey.set(surfaceKey, value)
          return
        }
        updateInputStateRef.current(identity.scopeId, identity.conversationId, { inputValue: value })
      },
    })
    persistenceRef.current.setBaseline(initialIdentity, initialInputValue)
  }

  React.useLayoutEffect(() => {
    const currentIdentity = identityRef.current
    if (sameIdentity(currentIdentity, initialIdentity)) {
      return
    }

    persistenceRef.current?.flush()
    identityRef.current = initialIdentity
    persistenceRef.current?.setBaseline(initialIdentity, initialInputValue)
    setInputState(initialInputValue)
  }, [initialIdentity, initialInputValue])

  React.useEffect(() => {
    return () => {
      persistenceRef.current?.dispose()
    }
  }, [])

  const setInput = React.useCallback((next: string) => {
    setInputState(next)
    persistenceRef.current?.schedule(identityRef.current, next)
  }, [])

  const commitInput = React.useCallback((next: string) => {
    setInputState(next)
    persistenceRef.current?.commit(identityRef.current, next)
  }, [])

  const flushInput = React.useCallback(() => {
    persistenceRef.current?.flush()
  }, [])

  return {
    input,
    setInput,
    commitInput,
    flushInput,
  }
}
