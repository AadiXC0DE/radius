import { useEffect, useRef, useState } from 'react'
import { Volume2 } from 'lucide-react'

const AUDIO_SILENCE_GRACE_MS = 3000
const AUDIO_FADE_MS = 180
const AUDIO_ICON_SIZE = 13
const AUDIO_ICON_STROKE_WIDTH = 1.8

type AudioActivityState = 'active' | 'holding' | 'fading'

type TabAudioIndicatorProps = {
  audible: boolean
  className: string
}

export function TabAudioIndicator({ audible, className }: TabAudioIndicatorProps) {
  const [rendered, setRendered] = useState(audible)
  const [activityState, setActivityState] = useState<AudioActivityState>(audible ? 'active' : 'fading')
  const silenceTimeoutRef = useRef<number | null>(null)
  const fadeTimeoutRef = useRef<number | null>(null)

  useEffect(() => {
    const clearTimers = () => {
      if (silenceTimeoutRef.current !== null) {
        window.clearTimeout(silenceTimeoutRef.current)
        silenceTimeoutRef.current = null
      }
      if (fadeTimeoutRef.current !== null) {
        window.clearTimeout(fadeTimeoutRef.current)
        fadeTimeoutRef.current = null
      }
    }

    clearTimers()

    if (audible) {
      setRendered(true)
      setActivityState('active')
      return clearTimers
    }

    if (!rendered) {
      setActivityState('fading')
      return clearTimers
    }

    setActivityState('holding')
    silenceTimeoutRef.current = window.setTimeout(() => {
      setActivityState('fading')
      fadeTimeoutRef.current = window.setTimeout(() => {
        setRendered(false)
      }, AUDIO_FADE_MS)
    }, AUDIO_SILENCE_GRACE_MS)

    return clearTimers
  }, [audible, rendered])

  if (!rendered) return null

  return (
    <span
      className={className}
      data-audio-activity={activityState}
      role="img"
      aria-label="Playing audio"
      title="Playing audio"
    >
      <Volume2 size={AUDIO_ICON_SIZE} strokeWidth={AUDIO_ICON_STROKE_WIDTH} aria-hidden="true" />
    </span>
  )
}
