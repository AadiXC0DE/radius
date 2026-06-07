import * as React from 'react'

import { useBrowserShortcut } from '@renderer/lib/shortcuts/use-browser-shortcut'

const DEFAULT_PROJECT_TERMINAL_HEIGHT_PX = 240
const DEFAULT_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX = 420

export const MIN_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX = 340
export const MAX_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX = 800

interface ProjectGitDiffToggleDetail {
  action?: 'toggle' | 'open'
  browserTabId?: number
  initialFilePath?: string | null
  projectPath?: string | null
  projectLabel?: string | null
}

interface ProjectTerminalToggleDetail {
  browserTabId?: number
  projectPath?: string | null
  projectLabel?: string | null
}

interface ProjectGitDiffDrawerState {
  open: boolean
  initialFilePath: string | null
  projectPath: string | null
  projectLabel: string | null
}

interface UseChatProjectDocksArgs {
  activeBrowserTabId: number
  isFullscreen: boolean
  projectPath?: string | null
}

export function useChatProjectDocks({
  activeBrowserTabId,
  isFullscreen,
  projectPath,
}: UseChatProjectDocksArgs) {
  const conversationProjectPath = projectPath?.trim() || ''
  const [isTerminalOpen, setIsTerminalOpen] = React.useState(false)
  const [terminalHeightPx, setTerminalHeightPx] = React.useState(DEFAULT_PROJECT_TERMINAL_HEIGHT_PX)
  const [diffDrawerWidthPx, setDiffDrawerWidthPx] = React.useState(DEFAULT_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX)
  const [diffDrawer, setDiffDrawer] = React.useState<ProjectGitDiffDrawerState>({
    open: false,
    initialFilePath: null,
    projectPath: null,
    projectLabel: null,
  })

  React.useEffect(() => {
    if (conversationProjectPath) {
      setDiffDrawer((current) => {
        if (!current.open || current.projectPath === conversationProjectPath) return current
        return { open: false, initialFilePath: null, projectPath: null, projectLabel: null }
      })
      return
    }

    setDiffDrawer((current) => {
      if (!current.open && !current.projectPath) return current
      return { open: false, initialFilePath: null, projectPath: null, projectLabel: null }
    })
  }, [conversationProjectPath])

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

  const closeDiffDrawer = React.useCallback(() => {
    setDiffDrawer({ open: false, initialFilePath: null, projectPath: null, projectLabel: null })
  }, [])

  React.useEffect(() => {
    const handleToggleDiffDrawer = (event: Event) => {
      if (!isFullscreen) return
      const detail = event instanceof CustomEvent
        ? (event.detail as ProjectGitDiffToggleDetail | null)
        : null
      if (detail?.browserTabId !== activeBrowserTabId) return

      const requestedProjectPath = typeof detail.projectPath === 'string' ? detail.projectPath.trim() : ''
      if (!requestedProjectPath || !conversationProjectPath || requestedProjectPath !== conversationProjectPath) return

      const projectLabel = typeof detail.projectLabel === 'string' ? detail.projectLabel : null
      const initialFilePath = typeof detail.initialFilePath === 'string' && detail.initialFilePath.trim()
        ? detail.initialFilePath.trim()
        : null
      setDiffDrawer((current) => {
        const shouldClose = detail.action !== 'open' && current.open && current.projectPath === requestedProjectPath
        if (shouldClose) return { open: false, initialFilePath: null, projectPath: null, projectLabel: null }
        return {
          open: true,
          initialFilePath,
          projectPath: requestedProjectPath,
          projectLabel,
        }
      })
    }

    window.addEventListener('browser-shell:project-git-diff-toggle', handleToggleDiffDrawer)
    return () => {
      window.removeEventListener('browser-shell:project-git-diff-toggle', handleToggleDiffDrawer)
    }
  }, [
    activeBrowserTabId,
    conversationProjectPath,
    isFullscreen,
  ])

  return {
    closeDiffDrawer,
    closeTerminal,
    diffDrawer,
    diffDrawerWidthPx,
    isTerminalOpen,
    setDiffDrawerWidthPx,
    setTerminalHeightPx,
    terminalHeightPx,
  }
}
