import * as React from 'react'

export type ChatVirtualRowGeometry = {
  beginDisclosureTransition: () => void
  syncDisclosureState: (disclosure: HTMLElement, nextOpen: boolean) => void
  cullingSuspended: boolean
  /** The same numeric reservation used by the pending response's skeleton. */
  projectionPlaceholderHeight?: number
  /** Fallback ink only; excludes item padding, steering bubbles and actions. */
  projectionPlaceholderContentHeight?: number
}

export const ChatVirtualRowGeometryContext = React.createContext<ChatVirtualRowGeometry | null>(null)
