import * as React from 'react'
import { motion } from 'framer-motion'
import '@xterm/xterm/css/xterm.css'
import './project-terminal-dock.css'

import {
  MAX_TERMINAL_HEIGHT_PX,
  MIN_TERMINAL_HEIGHT_PX,
} from './terminal-constants'
import { buildTerminalDockTabsKey } from './terminal-session-keys'
import { TerminalTabsHeader } from './terminal-tabs-header'
import { TerminalViewport } from './terminal-viewport'
import type { TerminalTab } from './terminal-types'
import { useTerminalResizeHeight } from './use-terminal-resize-height'
import { useTerminalTabReorder } from './use-terminal-tab-reorder'
import { useTerminalTabs } from './use-terminal-tabs'
import { useTerminalXtermViews } from './use-terminal-xterm-views'

interface ProjectTerminalDockProps {
  allowHomeDirectory?: boolean
  /** Required in the browser shell; omitted on the standalone newtab page. */
  browserTabId?: number
  conversationId: string
  height: number
  isOpen: boolean
  onClose: () => void
  onHeightChange: (height: number) => void
  onPopOutTerminal?: (instanceId: string) => void
  projectLabel?: string | null
  projectPath?: string | null
  scopeId: string
}

export function ProjectTerminalDock({
  allowHomeDirectory = false,
  browserTabId,
  conversationId,
  height,
  isOpen,
  onClose,
  onHeightChange,
  onPopOutTerminal,
  projectLabel,
  projectPath,
  scopeId,
}: ProjectTerminalDockProps) {
  const [isResizeHandleHovered, setIsResizeHandleHovered] = React.useState(false)
  const tabsKey = buildTerminalDockTabsKey({ scopeId, conversationId, projectPath })
  const {
    activeInstanceId,
    closeTerminalTab,
    handleNewTerminal,
    setActiveInstanceId,
    setTabs,
    tabs,
  } = useTerminalTabs({ tabsKey, onClose })
  const {
    focusTerminalInstance,
    getTerminalContainerRef,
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
  const { isDragging: isResizingTerminal, onPointerDown: onResizePointerDown } = useTerminalResizeHeight({
    height,
    onHeightChange,
  })

  const handleCloseTerminalTab = React.useCallback((tab: TerminalTab) => {
    closeTerminalTab(tab, stopTerminalInstance)
  }, [closeTerminalTab, stopTerminalInstance])

  const handleFocusTerminal = React.useCallback(() => {
    window.requestAnimationFrame(() => {
      focusTerminalInstance(activeInstanceId)
    })
  }, [activeInstanceId, focusTerminalInstance])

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

  if (!isOpen) return null

  return (
    <motion.section
      aria-label="Project terminal"
      className={`absolute inset-x-0 bottom-0 z-30 flex flex-col overflow-hidden border-t border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950 ${
        isOpen ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
      style={{ height }}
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
      {isOpen ? (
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
        layoutGroupId={`${scopeId}-${conversationId}-project-terminal-tabs`}
        onCloseTerminalTab={handleCloseTerminalTab}
        onMinimizeTerminal={onClose}
        onNewTerminal={handleNewTerminal}
        onPopOutTerminal={onPopOutTerminal ?? (() => {})}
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
        getTerminalContainerRef={getTerminalContainerRef}
        tabs={tabs}
      />
    </motion.section>
  )
}
