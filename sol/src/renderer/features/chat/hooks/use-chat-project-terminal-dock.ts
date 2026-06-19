import * as React from 'react'

import {
  evictTerminalDockState,
  getTerminalDockUi,
  updateTerminalDockUi,
  useTerminalDockUi,
} from '@renderer/features/terminal/terminal-dock-store'
import { buildTerminalDockUiKey } from '@renderer/features/terminal/terminal-session-keys'
import { registerTabDestroyedCleanup } from '@renderer/features/tabs/state/tab-destroyed-cleanup'
import { useBrowserShortcut } from '@renderer/lib/shortcuts/use-browser-shortcut'

const DEFAULT_PROJECT_TERMINAL_HEIGHT_PX = 240

interface ProjectTerminalToggleDetail {
  browserTabId?: number
  projectPath?: string | null
  projectLabel?: string | null
}

interface UseChatProjectTerminalDockArgs {
  activeBrowserTabId: number
  conversationId: string
  isFullscreen: boolean
  onTerminalClosed?: () => void
  projectPath?: string | null
  scopeId: string
}

/**
 * Dock open/height state lives in the persistent terminal dock store
 * (keyed by scope:conversation), not component state: the chat surface
 * unmounts on every browser-tab switch, and an open terminal must
 * still be open — and visible again — when the user switches back.
 * The store entry is evicted when the owning browser tab closes.
 */
export function useChatProjectTerminalDock({
  activeBrowserTabId,
  conversationId,
  isFullscreen,
  onTerminalClosed,
  projectPath,
  scopeId,
}: UseChatProjectTerminalDockArgs) {
  const conversationProjectPath = projectPath?.trim() || ''
  const dockUiKey = buildTerminalDockUiKey({ scopeId, conversationId })
  const { isOpen: isTerminalOpen, heightPx: terminalHeightPx } = useTerminalDockUi(
    dockUiKey,
    DEFAULT_PROJECT_TERMINAL_HEIGHT_PX,
  )
  const onTerminalClosedRef = React.useRef(onTerminalClosed)

  React.useEffect(() => {
    onTerminalClosedRef.current = onTerminalClosed
  }, [onTerminalClosed])

  React.useEffect(() => {
    registerTabDestroyedCleanup(
      activeBrowserTabId,
      `terminal-dock:${dockUiKey}`,
      () => evictTerminalDockState(dockUiKey),
    )
  }, [activeBrowserTabId, dockUiKey])

  const setTerminalOpen = React.useCallback((next: boolean) => {
    const wasOpen = getTerminalDockUi(dockUiKey, DEFAULT_PROJECT_TERMINAL_HEIGHT_PX).isOpen
    if (wasOpen === next) return
    updateTerminalDockUi(
      dockUiKey,
      (current) => ({ ...current, isOpen: next }),
      DEFAULT_PROJECT_TERMINAL_HEIGHT_PX,
    )
    if (wasOpen && !next) onTerminalClosedRef.current?.()
  }, [dockUiKey])

  const setTerminalHeightPx = React.useCallback((next: number) => {
    updateTerminalDockUi(
      dockUiKey,
      (current) => ({ ...current, heightPx: next }),
      DEFAULT_PROJECT_TERMINAL_HEIGHT_PX,
    )
  }, [dockUiKey])

  const isTerminalAvailable = isFullscreen
  const toggleTerminal = React.useCallback(() => {
    if (!isTerminalAvailable) return
    setTerminalOpen(!getTerminalDockUi(dockUiKey, DEFAULT_PROJECT_TERMINAL_HEIGHT_PX).isOpen)
  }, [dockUiKey, isTerminalAvailable, setTerminalOpen])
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

      setTerminalOpen(!getTerminalDockUi(dockUiKey, DEFAULT_PROJECT_TERMINAL_HEIGHT_PX).isOpen)
    }

    window.addEventListener('browser-shell:project-terminal-toggle', handleToggleTerminal)
    return () => {
      window.removeEventListener('browser-shell:project-terminal-toggle', handleToggleTerminal)
    }
  }, [
    activeBrowserTabId,
    conversationProjectPath,
    dockUiKey,
    isFullscreen,
    setTerminalOpen,
  ])

  const closeTerminal = React.useCallback(() => {
    setTerminalOpen(false)
  }, [setTerminalOpen])

  return {
    closeTerminal,
    // The dock is a fullscreen-only affordance; the stored open state
    // sticks around so returning to fullscreen restores it.
    isTerminalOpen: isTerminalOpen && isFullscreen,
    setTerminalHeightPx,
    terminalHeightPx,
  }
}
