import * as React from 'react'

import type { ActiveConversationIdentity } from '../../context/chat-conversations-context'
import {
  createDraftInputPersistence,
  type DraftInputPersistenceValue,
  type DraftInputPersistenceIdentity,
} from './draft-input-persistence'

type UpdateInputState = (
  scopeId: string,
  conversationId: string,
  patch: { inputValue?: string; inputHtmlValue?: string | undefined },
) => void

interface UseDraftInputResult {
  input: string
  inputHtmlValue?: string
  setInput: (next: string) => void
  setInputContent: (next: { text: string; html?: string }) => void
  commitInput: (next: string) => void
  commitInputContent: (next: { text: string; html?: string }) => void
  flushInput: () => void
}

export const MAX_DRAFT_INPUT_HTML_VALUE_LENGTH = 100_000

function sameIdentity(
  first: DraftInputPersistenceIdentity,
  second: DraftInputPersistenceIdentity,
): boolean {
  return first.scopeId === second.scopeId &&
    first.conversationId === second.conversationId &&
    first.surfaceId === second.surfaceId
}

const surfaceDraftInputByKey = new Map<string, DraftInputPersistenceValue>()

function surfaceDraftInputKey(identity: DraftInputPersistenceIdentity): string | null {
  return identity.surfaceId
    ? `${identity.surfaceId}:${identity.scopeId}:${identity.conversationId}`
    : null
}

function readInitialDraftValue(
  identity: DraftInputPersistenceIdentity,
  persistedValue: DraftInputPersistenceValue,
): DraftInputPersistenceValue {
  const surfaceKey = surfaceDraftInputKey(identity)
  return surfaceKey ? surfaceDraftInputByKey.get(surfaceKey) ?? persistedValue : persistedValue
}

export function normalizeDraftInputHtmlValue(
  html: string | null | undefined,
  text: string,
): string | undefined {
  const trimmedText = text.trim()
  const trimmedHtml = html?.trim()
  if (!trimmedText || !trimmedHtml || trimmedHtml === '<p></p>') return undefined
  if (trimmedHtml.length > MAX_DRAFT_INPUT_HTML_VALUE_LENGTH) return undefined
  return trimmedHtml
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
  const persistedHtmlValue = normalizeDraftInputHtmlValue(
    activeConversation.conversation.inputState?.inputHtmlValue,
    persistedValue,
  )
  const initialIdentity = React.useMemo<DraftInputPersistenceIdentity>(
    () => ({ scopeId, conversationId, ...(surfaceId ? { surfaceId } : {}) }),
    [conversationId, scopeId, surfaceId],
  )
  const persistedDraftValue = React.useMemo<DraftInputPersistenceValue>(
    () => ({
      inputValue: persistedValue,
      ...(persistedHtmlValue ? { inputHtmlValue: persistedHtmlValue } : {}),
    }),
    [persistedHtmlValue, persistedValue],
  )
  const initialDraftValue = React.useMemo<DraftInputPersistenceValue>(
    () => readInitialDraftValue(initialIdentity, persistedDraftValue),
    [initialIdentity, persistedDraftValue],
  )
  const updateInputStateRef = React.useRef(updateInputState)
  const identityRef = React.useRef<DraftInputPersistenceIdentity>(initialIdentity)
  const [input, setInputState] = React.useState(() => initialDraftValue.inputValue)
  const [inputHtmlValue, setInputHtmlValueState] = React.useState<string | undefined>(() => initialDraftValue.inputHtmlValue)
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
        updateInputStateRef.current(identity.scopeId, identity.conversationId, value)
      },
    })
    persistenceRef.current.setBaseline(initialIdentity, initialDraftValue)
  }

  React.useLayoutEffect(() => {
    const currentIdentity = identityRef.current
    if (sameIdentity(currentIdentity, initialIdentity)) {
      return
    }

    persistenceRef.current?.flush()
    identityRef.current = initialIdentity
    persistenceRef.current?.setBaseline(initialIdentity, initialDraftValue)
    setInputState(initialDraftValue.inputValue)
    setInputHtmlValueState(initialDraftValue.inputHtmlValue)
  }, [initialDraftValue, initialIdentity])

  React.useEffect(() => {
    return () => {
      persistenceRef.current?.dispose()
    }
  }, [])

  const setInput = React.useCallback((next: string) => {
    setInputState(next)
    setInputHtmlValueState(undefined)
    persistenceRef.current?.schedule(identityRef.current, {
      inputValue: next,
      inputHtmlValue: undefined,
    })
  }, [])

  const setInputContent = React.useCallback((next: { text: string; html?: string }) => {
    const htmlValue = normalizeDraftInputHtmlValue(next.html, next.text)
    setInputState(next.text)
    setInputHtmlValueState(htmlValue)
    persistenceRef.current?.schedule(identityRef.current, {
      inputValue: next.text,
      inputHtmlValue: htmlValue,
    })
  }, [])

  const commitInput = React.useCallback((next: string) => {
    setInputState(next)
    setInputHtmlValueState(undefined)
    persistenceRef.current?.commit(identityRef.current, {
      inputValue: next,
      inputHtmlValue: undefined,
    })
  }, [])

  const commitInputContent = React.useCallback((next: { text: string; html?: string }) => {
    const htmlValue = normalizeDraftInputHtmlValue(next.html, next.text)
    setInputState(next.text)
    setInputHtmlValueState(htmlValue)
    persistenceRef.current?.commit(identityRef.current, {
      inputValue: next.text,
      inputHtmlValue: htmlValue,
    })
  }, [])

  const flushInput = React.useCallback(() => {
    persistenceRef.current?.flush()
  }, [])

  return {
    input,
    inputHtmlValue,
    setInput,
    setInputContent,
    commitInput,
    commitInputContent,
    flushInput,
  }
}
