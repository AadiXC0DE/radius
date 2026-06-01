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
  return first.scopeId === second.scopeId && first.conversationId === second.conversationId
}

/**
 * Bridge between the per-conversation persisted draft input value and
 * the controlled `<ChatInput value=... onChange=...>` state.
 *
 * Keystrokes stay local to the composer. Conversation context is only
 * updated on the debounce boundary, or synchronously when the draft has
 * to be durable before a send, blur, conversation switch, or unmount.
 */
export function useDraftInput(
  activeConversation: ActiveConversationIdentity,
  updateInputState: UpdateInputState,
): UseDraftInputResult {
  const conversationId = activeConversation.conversation.id
  const scopeId = activeConversation.scopeId
  const persistedValue = activeConversation.conversation.inputState?.inputValue ?? ''
  const initialIdentity = React.useMemo<DraftInputPersistenceIdentity>(
    () => ({ scopeId, conversationId }),
    [conversationId, scopeId],
  )
  const updateInputStateRef = React.useRef(updateInputState)
  const identityRef = React.useRef<DraftInputPersistenceIdentity>(initialIdentity)
  const [input, setInputState] = React.useState(() => persistedValue)
  const persistenceRef = React.useRef<ReturnType<typeof createDraftInputPersistence> | null>(null)

  React.useEffect(() => {
    updateInputStateRef.current = updateInputState
  }, [updateInputState])

  if (!persistenceRef.current) {
    persistenceRef.current = createDraftInputPersistence({
      persist: (identity, value) => {
        updateInputStateRef.current(identity.scopeId, identity.conversationId, { inputValue: value })
      },
    })
    persistenceRef.current.setBaseline(initialIdentity, persistedValue)
  }

  React.useLayoutEffect(() => {
    const currentIdentity = identityRef.current
    if (sameIdentity(currentIdentity, initialIdentity)) {
      return
    }

    persistenceRef.current?.flush()
    identityRef.current = initialIdentity
    persistenceRef.current?.setBaseline(initialIdentity, persistedValue)
    setInputState(persistedValue)
  }, [initialIdentity, persistedValue])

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
