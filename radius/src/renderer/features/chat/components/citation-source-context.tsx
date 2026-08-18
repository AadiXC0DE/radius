import * as React from 'react'

import type { CitationSourceSnapshot } from './citation-hydration-helpers'

/**
 * React context that surfaces the current conversation's citation
 * sources. Provided by the chat host (one provider per active conversation),
 * consumed by the assistant text renderer.
 *
 * v1: the host owns the snapshot; for streaming sources we'll later swap
 * in a subscribe pattern so chip metadata refreshes without a re-render
 * of the whole message tree.
 */
const CitationSourceContext = React.createContext<readonly CitationSourceSnapshot[]>([])

export interface CitationSourceProviderProps {
  sources: readonly CitationSourceSnapshot[]
  children: React.ReactNode
}

export const CitationSourceProvider: React.FC<CitationSourceProviderProps> = ({ sources, children }) => (
  <CitationSourceContext.Provider value={sources}>{children}</CitationSourceContext.Provider>
)

export function useCitationSources(): readonly CitationSourceSnapshot[] {
  return React.useContext(CitationSourceContext)
}
