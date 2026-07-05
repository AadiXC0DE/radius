import { useEffect, useState } from 'react'
import type {
  KeyboardEventHandler,
  MouseEventHandler,
  PointerEventHandler,
} from 'react'
import { Square } from 'lucide-react'

import {
  requestTerminalTabCommandInterrupt,
  useTerminalTabCommandRunning,
} from '@renderer/features/terminal/terminal-tab-command-store'
import { useTerminalTabCliAppId } from '@renderer/features/terminal/terminal-tab-display-store'

interface TabTerminalCommandIndicatorProps {
  className: string
  tabId: number
}

const TERMINAL_COMMAND_INDICATOR_DELAY_MS = 3000

export function TabTerminalCommandIndicator({
  className,
  tabId,
}: TabTerminalCommandIndicatorProps) {
  const commandRunning = useTerminalTabCommandRunning(tabId)
  // A known CLI app (Claude Code, ...) owns the tab's title and favicon
  // while it runs; the stop square would just cover them up.
  const cliAppId = useTerminalTabCliAppId(tabId)
  const [delayElapsed, setDelayElapsed] = useState(false)
  const commandVisible = commandRunning && delayElapsed && cliAppId === null
  const label = 'Stop running terminal command'

  useEffect(() => {
    if (!commandRunning) {
      setDelayElapsed(false)
      return
    }

    const timeoutId = window.setTimeout(() => {
      setDelayElapsed(true)
    }, TERMINAL_COMMAND_INDICATOR_DELAY_MS)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [commandRunning])

  const handlePointerDown: PointerEventHandler<HTMLButtonElement> = (event) => {
    if (!commandVisible) return
    event.preventDefault()
    event.stopPropagation()
  }
  const handleClick: MouseEventHandler<HTMLButtonElement> = (event) => {
    if (!commandVisible) return
    event.preventDefault()
    event.stopPropagation()
    requestTerminalTabCommandInterrupt(tabId)
  }
  const handleKeyDown: KeyboardEventHandler<HTMLButtonElement> = (event) => {
    if (!commandVisible) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.stopPropagation()
  }

  return (
    <button
      type="button"
      className={`tab-audio-indicator-root tab-terminal-command-indicator ${className}`}
      data-audible={commandVisible ? 'true' : 'false'}
      data-interactive="true"
      data-muted="false"
      onClick={commandVisible ? handleClick : undefined}
      onKeyDown={commandVisible ? handleKeyDown : undefined}
      onPointerDown={commandVisible ? handlePointerDown : undefined}
      aria-label={commandVisible ? label : undefined}
      aria-hidden={commandVisible ? undefined : true}
      disabled={!commandVisible}
      tabIndex={commandVisible ? undefined : -1}
      title={commandVisible ? label : undefined}
    >
      <Square
        className="tab-audio-indicator__icon tab-terminal-command-indicator__icon"
        aria-hidden="true"
        fill="currentColor"
        focusable="false"
        strokeWidth={2.4}
      />
    </button>
  )
}
