import { createContext } from 'react'

// Optional presentation clock for passive replay. Live conversations continue
// to own their normal timers and disclosure animations when no provider exists.
export const TranscriptPlaybackContext = createContext<{
  elapsedMs: number
  disclosureOpenFraction: number
  /** Text prefixes already paced by an external replay clock (supports seek/pause). */
  textIsPlaybackControlled?: boolean
} | null>(null)
