import * as React from 'react'

import { useBrowserShortcut } from '@renderer/lib/shortcuts/use-browser-shortcut'

const DEFAULT_PROJECT_TERMINAL_HEIGHT_PX = 240

interface ProjectTerminalToggleDetail {
  browserTabId?: number
  projectPath?: string | null
  projectLabel?: string | null
}

interface UseChatProjectTerminalDockArgs {
  activeBrowserTabId: number
  isFullscreen: boolean
  onTerminalClosed?: () => void
  projectPath?: string | null
}

export function useChatProjectTerminalDock({
  activeBrowserTabId,
  isFullscreen,
  onTerminalClosed,
  projectPath,
}: UseChatProjectTerminalDockArgs) {
  const conversationProjectPath = projectPath?.trim() || ''
  const [isTerminalOpen, setIsTerminalOpen] = React.useState(false)
  const [terminalHeightPx, setTerminalHeightPx] = React.useState(DEFAULT_PROJECT_TERMINAL_HEIGHT_PX)
  const isTerminalOpenRef = React.useRef(false)

  React.useEffect(() => {
    isTerminalOpenRef.current = isTerminalOpen
  }, [isTerminalOpen])

  const setTerminalOpen = React.useCallback((next: boolean) => {
    const wasOpen = isTerminalOpenRef.current
    isTerminalOpenRef.current = next
    setIsTerminalOpen(next)
    if (wasOpen && !next) onTerminalClosed?.()
  }, [onTerminalClosed])

  const isTerminalAvailable = isFullscreen
  const toggleTerminal = React.useCallback(() => {
    if (!isTerminalAvailable) return
    setTerminalOpen(!isTerminalOpenRef.current)
  }, [isTerminalAvailable, setTerminalOpen])
  useBrowserShortcut('terminal.toggle', toggleTerminal)

  React.useEffect(() => {
    const handleToggleTerminal = (event: Event) => {
      if (!isFullscreen) return
      const detail = event instanceof CustomEvent
        ? (event.detail as ProjectTerminalToggleDetail | null)
        : null
      if (detail?.browserTabId !== activeBrowserTabId) return

      const requestedProjectPath = typeof detail.projectPath === 'string' ? detail.projectPath.trim() : ''
      if (conversationProjectPath) {
        if (!requestedProjectPath || requestedProjectPath !== conversationProjectPath) return
      } else if (requestedProjectPath) {
        return
      }

      setTerminalOpen(!isTerminalOpenRef.current)
    }

    window.addEventListener('browser-shell:project-terminal-toggle', handleToggleTerminal)
    return () => {
      window.removeEventListener('browser-shell:project-terminal-toggle', handleToggleTerminal)
    }
  }, [
    activeBrowserTabId,
    conversationProjectPath,
    isFullscreen,
    setTerminalOpen,
  ])

  const closeTerminal = React.useCallback(() => {
    setTerminalOpen(false)
  }, [setTerminalOpen])

  return {
    closeTerminal,
    isTerminalOpen,
    setTerminalHeightPx,
    terminalHeightPx,
  }
}
