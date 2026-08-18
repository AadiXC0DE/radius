import * as React from 'react'

import type { BrowserShellChatAuthFallbackPayload } from '@shared/chat/contracts'

interface StoredFallback {
  key: string
  payload: BrowserShellChatAuthFallbackPayload
}

function makeKey(conversationId: string, runtimeProvider: string): string {
  return `${conversationId}:${runtimeProvider}`
}

/**
 * Subscribe to chat-auth fallback notifications scoped to a single
 * conversation, and surface only the payload that belongs to the
 * current `(conversationId, runtimeProvider)` pair.
 *
 * The host emits `onChatAuthFallback` for every fallback condition
 * across all conversations; this hook tags each stored payload with
 * the key it was captured under and derives `payload` at render time,
 * so switching conversations or providers naturally hides a stale
 * banner without a reset effect.
 */
export function useChatAuthFallback(
  conversationId: string,
  runtimeProvider: string,
): readonly [
  BrowserShellChatAuthFallbackPayload | null,
  () => void,
] {
  const [stored, setStored] = React.useState<StoredFallback | null>(null)
  const currentKey = makeKey(conversationId, runtimeProvider)

  React.useEffect(() => {
    return window.browserShell.onChatAuthFallback((next) => {
      if (next.sourceChatId !== conversationId) return
      setStored({ key: makeKey(conversationId, runtimeProvider), payload: next })
    })
  }, [conversationId, runtimeProvider])

  const payload = stored?.key === currentKey ? stored.payload : null
  const dismiss = React.useCallback(() => setStored(null), [])

  return [payload, dismiss] as const
}
