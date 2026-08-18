import type {
  KeyboardEventHandler,
  MouseEventHandler,
  PointerEventHandler,
} from 'react'

type TabAudioIndicatorProps = {
  audible: boolean
  muted?: boolean
  className: string
  onClick?: MouseEventHandler<HTMLButtonElement>
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>
  onPointerDown?: PointerEventHandler<HTMLButtonElement>
}

function TabAudioOnIcon() {
  return (
    <svg
      className="tab-audio-indicator__icon tab-audio-indicator__icon--on"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 256 256"
      aria-hidden="true"
      focusable="false"
    >
      <rect width="256" height="256" fill="none" />
      <path
        d="M160,32.25V223.69a8.29,8.29,0,0,1-3.91,7.18,8,8,0,0,1-9-.56l-65.57-51A4,4,0,0,0,79,178.5H32a16,16,0,0,1-16-16v-69a16,16,0,0,1,16-16H79a4,4,0,0,0,2.46-.84l65.57-51a8,8,0,0,1,13,6.32ZM207.91,63.08a8,8,0,0,0-11.84,10.76,80,80,0,0,1,0,108.32,8,8,0,1,0,11.84,10.76,96,96,0,0,0,0-129.84Zm-32.1,32.43a8,8,0,1,0-11.62,11,32,32,0,0,1,0,42.94,8,8,0,0,0,11.62,11,48,48,0,0,0,0-64.88Z"
        fill="currentColor"
      />
    </svg>
  )
}

function TabAudioOffIcon() {
  return (
    <svg
      className="tab-audio-indicator__icon tab-audio-indicator__icon--off"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 256 256"
      aria-hidden="true"
      focusable="false"
    >
      <rect width="256" height="256" fill="none" />
      <path
        d="M160,32V224L88,168H40a8,8,0,0,1-8-8V96a8,8,0,0,1,8-8H88ZM200,96a8,8,0,0,0-8,8v48a8,8,0,0,0,16,0V104A8,8,0,0,0,200,96Zm32-16a8,8,0,0,0-8,8v80a8,8,0,0,0,16,0V88A8,8,0,0,0,232,80Z"
        fill="currentColor"
      />
      <rect
        x="128"
        y="7.72"
        width="16"
        height="226.56"
        rx="8"
        fill="currentColor"
        transform="rotate(-45 136 121)"
      />
    </svg>
  )
}

function TabAudioIndicatorIcons() {
  return (
    <>
      <TabAudioOnIcon />
      <TabAudioOffIcon />
    </>
  )
}

export function TabAudioIndicator({
  audible,
  muted = false,
  className,
  onClick,
  onKeyDown,
  onPointerDown,
}: TabAudioIndicatorProps) {
  const hasAudioState = audible || muted
  const interactive = typeof onClick === 'function'
  const label = interactive
    ? muted ? 'Unmute tab' : audible ? 'Mute tab' : undefined
    : muted ? 'Audio muted' : audible ? 'Playing audio' : undefined

  if (interactive) {
    return (
      <button
        type="button"
        className={`tab-audio-indicator-root ${className}`}
        data-audible={audible ? 'true' : 'false'}
        data-interactive="true"
        data-muted={muted ? 'true' : 'false'}
        onClick={hasAudioState ? onClick : undefined}
        onKeyDown={hasAudioState ? onKeyDown : undefined}
        onPointerDown={hasAudioState ? onPointerDown : undefined}
        aria-label={label ?? 'Tab audio'}
        aria-pressed={hasAudioState ? muted : undefined}
        disabled={!hasAudioState}
        tabIndex={hasAudioState ? undefined : -1}
        title={label}
      >
        <TabAudioIndicatorIcons />
      </button>
    )
  }

  return (
    <span
      className={`tab-audio-indicator-root ${className}`}
      data-audible={audible ? 'true' : 'false'}
      data-interactive="false"
      data-muted={muted ? 'true' : 'false'}
      role={hasAudioState ? 'img' : undefined}
      aria-label={label}
      aria-hidden={hasAudioState ? undefined : true}
      title={label}
    >
      <TabAudioIndicatorIcons />
    </span>
  )
}
