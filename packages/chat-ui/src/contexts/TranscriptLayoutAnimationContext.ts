import * as React from 'react'

export interface TranscriptLayoutAnimation {
  /** Called after the drawer's height is written, before the frame is painted. */
  update: () => void
  finish: () => void
}

export const TranscriptLayoutAnimationContext = React.createContext<
  (() => TranscriptLayoutAnimation) | undefined
>(undefined)
