import * as React from 'react'

import type { BrowserTabFaviconStatus } from '@renderer/features/tabs/lib/browser-tab-display-metadata'

interface UseFaviconStreamingTransitionArgs {
  conversationId: string
  isStreaming: boolean
  setStatus: (conversationId: string, status: BrowserTabFaviconStatus) => void
}

/**
 * Forward streaming → done edge transitions to the conversation
 * favicon store. Lives in a hook (rather than inline in the chat
 * surface) so the previous-value-via-ref bookkeeping stays in one
 * place and the surface component reads as composition instead of
 * effect plumbing.
 *
 * Edge semantics:
 *   - Whenever `isStreaming` is `true`, write `'streaming'`.
 *   - When `isStreaming` flips from `true` to `false` *for the same*
 *     conversation, write `'done'`.
 *   - A conversation switch while `isStreaming` is `false` does not
 *     trigger a `'done'` write — that would mark a tab whose run
 *     completed long ago.
 */
export function useFaviconStreamingTransition({
  conversationId,
  isStreaming,
  setStatus,
}: UseFaviconStreamingTransitionArgs): void {
  const previousRef = React.useRef<{ conversationId: string; isStreaming: boolean } | null>(null)

  React.useEffect(() => {
    const previous = previousRef.current
    if (isStreaming) {
      setStatus(conversationId, 'streaming')
    } else if (previous?.conversationId === conversationId && previous.isStreaming) {
      setStatus(conversationId, 'done')
    }
    previousRef.current = { conversationId, isStreaming }
  }, [conversationId, isStreaming, setStatus])
}
