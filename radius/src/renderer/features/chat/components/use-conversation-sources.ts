import * as React from 'react'

import type { CitationSourceSnapshot } from './citation-hydration-helpers'

/**
 * Pull citation sources for the given conversation id from main and
 * keep them in renderer state. Polls on a small interval so chips
 * appear shortly after a tool returns; switching to a push channel
 * (`onSourcesChanged`) is a cheap follow-up if polling proves noisy.
 */
const POLL_INTERVAL_MS = 1500

export function useConversationSources(
  conversationId: string | null | undefined,
): readonly CitationSourceSnapshot[] {
  const [sources, setSources] = React.useState<readonly CitationSourceSnapshot[]>([])

  React.useEffect(() => {
    if (!conversationId) {
      setSources([])
      return
    }
    const fetcher = window.browserShell?.contentFetch?.getSources
    if (typeof fetcher !== 'function') {
      setSources([])
      return
    }
    let cancelled = false
    const refresh = async (): Promise<void> => {
      try {
        const response = await fetcher({ conversationId })
        if (cancelled || response.conversationId !== conversationId) return
        setSources(response.sources)
      } catch {
        // Swallow — failed source lookup shouldn't break message rendering.
      }
    }
    void refresh()
    const handle = setInterval(refresh, POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      clearInterval(handle)
    }
  }, [conversationId])

  return sources
}
