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
  projectPath?: string | null
}

export function useChatProjectTerminalDock({
  activeBrowserTabId,
  isFullscreen,
  projectPath,
}: UseChatProjectTerminalDockArgs) {
  const conversationProjectPath = projectPath?.trim() || ''
  const [isTerminalOpen, setIsTerminalOpen] = React.useState(false)
  const [terminalHeightPx, setTerminalHeightPx] = React.useState(DEFAULT_PROJECT_TERMINAL_HEIGHT_PX)

  const isTerminalAvailable = isFullscreen
  const toggleTerminal = React.useCallback(() => {
    if (!isTerminalAvailable) return
    setIsTerminalOpen((current) => !current)
  }, [isTerminalAvailable])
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

      setIsTerminalOpen((current) => !current)
    }

    window.addEventListener('browser-shell:project-terminal-toggle', handleToggleTerminal)
    return () => {
      window.removeEventListener('browser-shell:project-terminal-toggle', handleToggleTerminal)
    }
  }, [
    activeBrowserTabId,
    conversationProjectPath,
    isFullscreen,
  ])

  const closeTerminal = React.useCallback(() => {
    setIsTerminalOpen(false)
  }, [])

  return {
    closeTerminal,
    isTerminalOpen,
    setTerminalHeightPx,
    terminalHeightPx,
  }
}
