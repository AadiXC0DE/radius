import * as React from 'react'

import {
  evictTerminalDockState,
  getTerminalDockUi,
  updateTerminalDockUi,
  useTerminalDockUi,
} from '@renderer/features/terminal/terminal-dock-store'
import { buildTerminalDockUiKey } from '@renderer/features/terminal/terminal-session-keys'
import { registerTabDestroyedCleanup } from '@renderer/features/tabs/state/tab-destroyed-cleanup'

const DEFAULT_PROJECT_TERMINAL_HEIGHT_PX = 240

interface ProjectTerminalToggleDetail {
  browserTabId?: number
  focusIfOpen?: boolean
  projectPath?: string | null
  projectLabel?: string | null
}

interface UseChatProjectTerminalDockArgs {
  activeBrowserTabId: number
  conversationId: string
  isFullscreen: boolean
  onTerminalClosed?: () => void
  onRequestTerminalFocus?: () => void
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
  onRequestTerminalFocus,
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
  const onRequestTerminalFocusRef = React.useRef(onRequestTerminalFocus)
  const terminalFocusedRef = React.useRef(false)

  React.useEffect(() => {
    onTerminalClosedRef.current = onTerminalClosed
  }, [onTerminalClosed])

  React.useEffect(() => {
    onRequestTerminalFocusRef.current = onRequestTerminalFocus
  }, [onRequestTerminalFocus])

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
    if (!next) terminalFocusedRef.current = false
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
  const requestTerminalFocus = React.useCallback(() => {
    const focus = () => onRequestTerminalFocusRef.current?.()
    window.requestAnimationFrame(() => {
      focus()
      window.setTimeout(focus, 0)
      window.setTimeout(focus, 80)
    })
  }, [])
  const toggleTerminal = React.useCallback((options: { focusIfOpen?: boolean } = {}) => {
    if (!isTerminalAvailable) return
    const isOpen = getTerminalDockUi(dockUiKey, DEFAULT_PROJECT_TERMINAL_HEIGHT_PX).isOpen
    if (isOpen) {
      if (options.focusIfOpen === true && !terminalFocusedRef.current) {
        requestTerminalFocus()
        return
      }
      setTerminalOpen(false)
      return
    }
    setTerminalOpen(true)
    requestTerminalFocus()
  }, [dockUiKey, isTerminalAvailable, requestTerminalFocus, setTerminalOpen])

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

      toggleTerminal({ focusIfOpen: detail?.focusIfOpen === true })
    }

    window.addEventListener('browser-shell:project-terminal-toggle', handleToggleTerminal)
    return () => {
      window.removeEventListener('browser-shell:project-terminal-toggle', handleToggleTerminal)
    }
  }, [
    activeBrowserTabId,
    conversationProjectPath,
    isFullscreen,
    toggleTerminal,
  ])

  const closeTerminal = React.useCallback(() => {
    setTerminalOpen(false)
  }, [setTerminalOpen])

  const handleTerminalFocusChange = React.useCallback((focused: boolean) => {
    terminalFocusedRef.current = focused
  }, [])

  return {
    closeTerminal,
    handleTerminalFocusChange,
    // The dock is a fullscreen-only affordance; the stored open state
    // sticks around so returning to fullscreen restores it.
    isTerminalOpen: isTerminalOpen && isFullscreen,
    setTerminalHeightPx,
    terminalHeightPx,
  }
}
