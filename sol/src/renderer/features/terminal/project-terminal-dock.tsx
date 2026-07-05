import * as React from 'react'
import { motion } from 'framer-motion'
import '@xterm/xterm/css/xterm.css'
import './project-terminal-dock.css'

import { isClaudeCodeTerminalSnapshot } from '@shared/terminal/claude-code'
import type { BrowserShellTerminalSnapshot } from '@shared/terminal/contracts'

import {
  MAX_TERMINAL_HEIGHT_PX,
  MIN_TERMINAL_HEIGHT_PX,
} from './terminal-constants'
import {
  resetTerminalDockTabs,
} from './terminal-dock-store'
import {
  buildTerminalDockTabsKey,
} from './terminal-session-keys'
import {
  clearFocusedTerminalShortcutScope,
  setFocusedTerminalShortcutScope,
  type TerminalShortcutAction,
} from './terminal-shortcut-scope'
import { createTerminalInstanceId } from './terminal-tabs-state'
import { TerminalTabsHeader } from './terminal-tabs-header'
import { TerminalViewport } from './terminal-viewport'
import {
  publishTerminalTabCommandRunning,
  registerTerminalTabCommandInterruptHandler,
} from './terminal-tab-command-store'
import {
  publishTerminalTabDisplayState,
  type TerminalTabDisplayState,
} from './terminal-tab-display-store'
import type { TerminalTab } from './terminal-types'
import { useTerminalResizeHeight } from './use-terminal-resize-height'
import { useTerminalTabReorder } from './use-terminal-tab-reorder'
import { useTerminalTabs } from './use-terminal-tabs'
import { useTerminalXtermViews } from './use-terminal-xterm-views'

export interface ProjectTerminalDockHandle {
  closeActiveTerminalTab: () => void
  focusTerminal: () => void
  interruptActiveTerminalCommand: () => void
  newTerminal: () => void
}

export interface ProjectTerminalSplitOptions {
  terminalTabs?: {
    tabs: TerminalTab[]
    activeInstanceId: string
    nextOrdinal: number
  }
  transferTerminalTabs?: boolean
}

interface ProjectTerminalDockProps {
  allowHomeDirectory?: boolean
  /** Required in the browser shell; omitted on the standalone newtab page. */
  browserTabId?: number
  conversationId: string
  height: number
  isOpen: boolean
  onClose: () => void
  onHeightChange: (height: number) => void
  onOpenTerminalInSplit?: (instanceId: string, options?: ProjectTerminalSplitOptions) => void
  onResizeStateChange?: (isResizing: boolean) => void
  onTerminalFocusChange?: (focused: boolean) => void
  projectLabel?: string | null
  projectPath?: string | null
  scopeId: string
}

export const ProjectTerminalDock = React.forwardRef<ProjectTerminalDockHandle, ProjectTerminalDockProps>(function ProjectTerminalDock({
  allowHomeDirectory = false,
  browserTabId,
  conversationId,
  height,
  isOpen,
  onClose,
  onHeightChange,
  onOpenTerminalInSplit,
  onResizeStateChange,
  onTerminalFocusChange,
  projectLabel,
  projectPath,
  scopeId,
}, ref) {
  const shortcutScopeId = React.useId()
  const [isFullscreen, setIsFullscreen] = React.useState(false)
  const [isResizeHandleHovered, setIsResizeHandleHovered] = React.useState(false)
  const commandRunningByInstanceIdRef = React.useRef<Record<string, boolean>>({})
  const displayByInstanceIdRef = React.useRef<Record<string, TerminalTabDisplayState>>({})
  const lastPublishedDisplayRef = React.useRef<TerminalTabDisplayState | null>(null)
  const publishDisplayRef = React.useRef<() => void>(() => {})
  const terminalInstanceIdsRef = React.useRef<Set<string> | null>(null)
  const onTerminalFocusChangeRef = React.useRef(onTerminalFocusChange)
  const runTerminalShortcutRef = React.useRef<(action: TerminalShortcutAction) => void>(() => {})
  const tabsKey = buildTerminalDockTabsKey({ scopeId, conversationId, projectPath })
  const {
    activeInstanceId,
    closeTerminalTab,
    handleNewTerminal,
    nextOrdinal,
    setActiveInstanceId,
    setTabs,
    tabs,
  } = useTerminalTabs({ tabsKey, onClose })
  const terminalInstanceIds = React.useMemo(
    () => new Set(tabs.map((tab) => tab.instanceId)),
    [tabs],
  )
  terminalInstanceIdsRef.current = terminalInstanceIds
  const handleTerminalSnapshotChange = React.useCallback((
    snapshot: BrowserShellTerminalSnapshot | null,
    instanceId: string,
  ) => {
    if (!terminalInstanceIdsRef.current?.has(instanceId)) {
      if (displayByInstanceIdRef.current[instanceId] !== undefined) {
        const nextDisplay = { ...displayByInstanceIdRef.current }
        delete nextDisplay[instanceId]
        displayByInstanceIdRef.current = nextDisplay
        publishDisplayRef.current()
      }
      const current = commandRunningByInstanceIdRef.current
      if (current[instanceId] !== undefined) {
        const next = { ...current }
        delete next[instanceId]
        commandRunningByInstanceIdRef.current = next
        publishTerminalTabCommandRunning(browserTabId, Object.values(next).some(Boolean))
      }
      return
    }

    const display: TerminalTabDisplayState = {
      title: snapshot?.title?.trim() || null,
      claudeCode: isClaudeCodeTerminalSnapshot(snapshot),
    }
    const currentDisplay = displayByInstanceIdRef.current[instanceId]
    if (
      !currentDisplay ||
      currentDisplay.title !== display.title ||
      currentDisplay.claudeCode !== display.claudeCode
    ) {
      displayByInstanceIdRef.current = {
        ...displayByInstanceIdRef.current,
        [instanceId]: display,
      }
      publishDisplayRef.current()
    }

    const commandRunning = snapshot?.commandRunning === true
    const current = commandRunningByInstanceIdRef.current
    if (current[instanceId] === commandRunning) return

    const next = {
      ...current,
      [instanceId]: commandRunning,
    }
    commandRunningByInstanceIdRef.current = next
    publishTerminalTabCommandRunning(browserTabId, Object.values(next).some(Boolean))
  }, [browserTabId])
  const {
    focusTerminalInstance,
    getTerminalContainerRef,
    interruptTerminalInstance,
    stopTerminalInstance,
  } = useTerminalXtermViews({
    activeInstanceId,
    allowHomeDirectory,
    browserTabId,
    conversationId,
    isOpen,
    projectLabel,
    projectPath,
    retentionScope: 'dock',
    scopeId,
    onSnapshotChange: handleTerminalSnapshotChange,
  })
  const {
    finishTabReorder,
    handleTerminalTabPointerDown,
    handleTerminalTabPointerMove,
    isReorderingTabs,
    setTabElementRef,
    tabDragVisual,
    tabOrderKey,
  } = useTerminalTabReorder({
    setActiveInstanceId,
    setTabs,
    tabs,
  })
  const handleResizeStart = React.useCallback(() => {
    onResizeStateChange?.(true)
  }, [onResizeStateChange])
  const handleResizeEnd = React.useCallback(() => {
    onResizeStateChange?.(false)
  }, [onResizeStateChange])
  const { isDragging: isResizingTerminal, onPointerDown: onResizePointerDown } = useTerminalResizeHeight({
    height,
    onHeightChange,
    onResizeEnd: handleResizeEnd,
    onResizeStart: handleResizeStart,
  })

  const handleCloseTerminalTab = React.useCallback((tab: TerminalTab) => {
    closeTerminalTab(tab, stopTerminalInstance)
  }, [closeTerminalTab, stopTerminalInstance])

  const closeActiveTerminalTab = React.useCallback(() => {
    const activeTab = tabs.find((tab) => tab.instanceId === activeInstanceId)
    if (!activeTab) return
    handleCloseTerminalTab(activeTab)
  }, [activeInstanceId, handleCloseTerminalTab, tabs])

  const interruptActiveTerminalCommand = React.useCallback(() => {
    const commandRunningByInstanceId = commandRunningByInstanceIdRef.current
    const targetInstanceId = commandRunningByInstanceId[activeInstanceId] === true
      ? activeInstanceId
      : Object.entries(commandRunningByInstanceId).find(([, running]) => running)?.[0]
    if (!targetInstanceId) return
    interruptTerminalInstance(targetInstanceId)
  }, [activeInstanceId, interruptTerminalInstance])

  runTerminalShortcutRef.current = (action) => {
    if (action === 'new-tab') {
      handleNewTerminal()
      return
    }
    closeActiveTerminalTab()
  }

  const handleFocusTerminal = React.useCallback(() => {
    window.requestAnimationFrame(() => {
      focusTerminalInstance(activeInstanceId)
    })
  }, [activeInstanceId, focusTerminalInstance])

  React.useImperativeHandle(ref, () => ({
    closeActiveTerminalTab,
    focusTerminal: handleFocusTerminal,
    interruptActiveTerminalCommand,
    newTerminal: handleNewTerminal,
  }), [closeActiveTerminalTab, handleFocusTerminal, handleNewTerminal, interruptActiveTerminalCommand])

  // The dock owns the tab's title/favicon only while it covers the page;
  // as a bottom dock the chat content stays the tab's identity.
  publishDisplayRef.current = () => {
    const display = (isFullscreen && isOpen
      ? displayByInstanceIdRef.current[activeInstanceId]
      : null) ?? { title: null, claudeCode: false }
    const last = lastPublishedDisplayRef.current
    if (last && last.title === display.title && last.claudeCode === display.claudeCode) return
    lastPublishedDisplayRef.current = display
    publishTerminalTabDisplayState(browserTabId, display)
  }

  React.useEffect(() => {
    publishDisplayRef.current()
  }, [activeInstanceId, browserTabId, isFullscreen, isOpen])

  React.useEffect(() => {
    publishTerminalTabCommandRunning(
      browserTabId,
      Object.values(commandRunningByInstanceIdRef.current).some(Boolean),
    )
    return () => {
      publishTerminalTabCommandRunning(browserTabId, false)
      lastPublishedDisplayRef.current = null
      publishTerminalTabDisplayState(browserTabId, { title: null, claudeCode: false })
    }
  }, [browserTabId])

  React.useEffect(() => {
    if (typeof window !== 'undefined' && window.contentViewPage) return undefined
    return registerTerminalTabCommandInterruptHandler(browserTabId, () => {
      interruptActiveTerminalCommand()
      return true
    })
  }, [browserTabId, interruptActiveTerminalCommand])

  React.useEffect(() => {
    onTerminalFocusChangeRef.current = onTerminalFocusChange
  }, [onTerminalFocusChange])

  const handleTerminalFocusChange = React.useCallback((focused: boolean) => {
    if (focused) {
      setFocusedTerminalShortcutScope({
        id: shortcutScopeId,
        run: (action) => runTerminalShortcutRef.current(action),
      })
    } else {
      clearFocusedTerminalShortcutScope(shortcutScopeId)
    }
    onTerminalFocusChangeRef.current?.(focused)
  }, [shortcutScopeId])

  const handleToggleFullscreen = React.useCallback(() => {
    setIsResizeHandleHovered(false)
    setIsFullscreen((current) => !current)
    handleFocusTerminal()
  }, [handleFocusTerminal])

  const handleOpenTerminalInSplit = React.useCallback((terminalInstanceId: string) => {
    if (!onOpenTerminalInSplit) return
    onOpenTerminalInSplit(terminalInstanceId, {
      terminalTabs: {
        tabs: tabs.map((tab) => ({ ...tab })),
        activeInstanceId: terminalInstanceId,
        nextOrdinal,
      },
      transferTerminalTabs: true,
    })
    resetTerminalDockTabs(tabsKey, createTerminalInstanceId())
    commandRunningByInstanceIdRef.current = {}
    publishTerminalTabCommandRunning(browserTabId, false)
    displayByInstanceIdRef.current = {}
    publishDisplayRef.current()
    onClose()
  }, [
    browserTabId,
    nextOrdinal,
    onClose,
    onOpenTerminalInSplit,
    tabs,
    tabsKey,
  ])

  React.useEffect(() => {
    if (!isResizingTerminal && !isResizeHandleHovered && !isReorderingTabs) return undefined
    const previous = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect
    const previousWebkitUserSelect = document.body.style.webkitUserSelect
    document.body.style.cursor = isResizingTerminal || isResizeHandleHovered ? 'row-resize' : previous
    document.body.style.userSelect = 'none'
    document.body.style.webkitUserSelect = 'none'
    return () => {
      document.body.style.cursor = previous
      document.body.style.userSelect = previousUserSelect
      document.body.style.webkitUserSelect = previousWebkitUserSelect
    }
  }, [isReorderingTabs, isResizeHandleHovered, isResizingTerminal])

  const title = projectLabel?.trim() || (projectPath ? projectPath.split('/').filter(Boolean).at(-1) ?? 'Project' : 'Project')
  const canStartTerminal = Boolean(projectPath?.trim() || allowHomeDirectory)

  React.useEffect(() => {
    if (isOpen) return
    setIsFullscreen(false)
    handleTerminalFocusChange(false)
  }, [handleTerminalFocusChange, isOpen])

  React.useEffect(() => {
    return () => {
      clearFocusedTerminalShortcutScope(shortcutScopeId)
      onTerminalFocusChangeRef.current?.(false)
    }
  }, [shortcutScopeId])

  if (!isOpen) return null

  return (
    <motion.section
      aria-label="Project terminal"
      className={`absolute inset-x-0 bottom-0 flex flex-col overflow-hidden border-t border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950 ${
        isFullscreen ? 'top-0 z-[60]' : 'z-30'
      } ${
        isOpen ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
      style={isFullscreen ? { height: 'auto' } : { height }}
      initial={false}
      animate={{
        opacity: isOpen ? 1 : 0,
        y: isOpen ? 0 : 28,
        pointerEvents: isOpen ? 'auto' : 'none',
      }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      onPointerDownCapture={handleFocusTerminal}
      onFocusCapture={handleFocusTerminal}
    >
      {isOpen && !isFullscreen ? (
        <div
          role="separator"
          aria-label="Resize terminal"
          aria-orientation="horizontal"
          aria-valuemin={MIN_TERMINAL_HEIGHT_PX}
          aria-valuemax={MAX_TERMINAL_HEIGHT_PX}
          aria-valuenow={height}
          className="project-terminal-resize-handle group absolute inset-x-0 -top-2 z-10 h-4 cursor-row-resize"
          data-dragging={isResizingTerminal ? 'true' : 'false'}
          onPointerDown={(event) => {
            event.preventDefault()
            onResizePointerDown(event)
          }}
          onPointerEnter={() => setIsResizeHandleHovered(true)}
          onPointerLeave={() => setIsResizeHandleHovered(false)}
        >
          <div className="pointer-events-none absolute project-terminal-resize-affordance" />
        </div>
      ) : null}
      <TerminalTabsHeader
        activeInstanceId={activeInstanceId}
        isFullscreen={isFullscreen}
        layoutGroupId={`${scopeId}-${conversationId}-project-terminal-tabs`}
        onCloseTerminalTab={handleCloseTerminalTab}
        onFullscreenTerminal={handleToggleFullscreen}
        onMinimizeTerminal={onClose}
        onNewTerminal={handleNewTerminal}
        onOpenTerminalInSplit={handleOpenTerminalInSplit}
        onSelectTerminal={setActiveInstanceId}
        onTabPointerCancel={finishTabReorder}
        onTabPointerDown={handleTerminalTabPointerDown}
        onTabPointerMove={handleTerminalTabPointerMove}
        onTabPointerUp={finishTabReorder}
        canStartTerminal={canStartTerminal}
        setTabElementRef={setTabElementRef}
        tabDragVisual={tabDragVisual}
        tabOrderKey={tabOrderKey}
        tabs={tabs}
        title={title}
      />
      <TerminalViewport
        activeInstanceId={activeInstanceId}
        canStartTerminal={canStartTerminal}
        onFocusTerminal={handleFocusTerminal}
        onTerminalFocusChange={handleTerminalFocusChange}
        getTerminalContainerRef={getTerminalContainerRef}
        tabs={tabs}
      />
    </motion.section>
  )
})
