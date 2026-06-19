import { Volume2 } from 'lucide-react'

const AUDIO_ICON_SIZE = 13
const AUDIO_ICON_STROKE_WIDTH = 1.8

type TabAudioIndicatorProps = {
  audible: boolean
  className: string
}

export function TabAudioIndicator({ audible, className }: TabAudioIndicatorProps) {
  return (
    <span
      className={className}
      data-audible={audible ? 'true' : 'false'}
      role={audible ? 'img' : undefined}
      aria-label={audible ? 'Playing audio' : undefined}
      aria-hidden={audible ? undefined : true}
      title={audible ? 'Playing audio' : undefined}
    >
      <Volume2 size={AUDIO_ICON_SIZE} strokeWidth={AUDIO_ICON_STROKE_WIDTH} aria-hidden="true" />
    </span>
  )
}
