import * as React from 'react'
import { LayoutGroup, motion } from 'framer-motion'
import { Maximize2, Minimize2, Plus, SquareTerminal, X } from 'lucide-react'

import Tooltip from '@renderer/components/native-tooltip'
import { SplitTabIcon } from '@renderer/features/tabs/components/tabs-split-icon'

import type {
  TerminalTab,
  TerminalTabDragVisual,
} from './terminal-types'

interface TerminalTabsHeaderProps {
  activeInstanceId: string
  canStartTerminal: boolean
  layoutGroupId: string
  isFullscreen?: boolean
  onCloseTerminalTab: (tab: TerminalTab) => void
  onFullscreenTerminal: (instanceId: string) => void
  onMinimizeTerminal: () => void
  onNewTerminal: () => void
  onOpenTerminalInSplit: (instanceId: string) => void
  onSelectTerminal: (instanceId: string) => void
  onTabPointerCancel: () => void
  onTabPointerDown: (tab: TerminalTab, event: React.PointerEvent<HTMLDivElement>) => void
  onTabPointerMove: (event: Pick<PointerEvent, 'clientX'>) => void
  onTabPointerUp: () => void
  setTabElementRef: (instanceId: string, element: HTMLDivElement | null) => void
  showFullscreenButton?: boolean
  showMinimizeButton?: boolean
  showSplitButton?: boolean
  tabDragVisual: TerminalTabDragVisual | null
  tabOrderKey: string
  tabs: readonly TerminalTab[]
  title: string
}

export function TerminalTabsHeader({
  activeInstanceId,
  canStartTerminal,
  isFullscreen = false,
  layoutGroupId,
  onCloseTerminalTab,
  onFullscreenTerminal,
  onMinimizeTerminal,
  onNewTerminal,
  onOpenTerminalInSplit,
  onSelectTerminal,
  onTabPointerCancel,
  onTabPointerDown,
  onTabPointerMove,
  onTabPointerUp,
  setTabElementRef,
  showFullscreenButton = true,
  showMinimizeButton = true,
  showSplitButton = true,
  tabDragVisual,
  tabOrderKey,
  tabs,
  title,
}: TerminalTabsHeaderProps) {
  const showActions = showFullscreenButton || showSplitButton || showMinimizeButton

  return (
    <header className="flex h-10 shrink-0 items-center gap-1.5 bg-white px-1.5 dark:bg-neutral-950">
      <div className="flex min-w-0 items-center gap-1.5" role="tablist" aria-label="Project terminals">
        <LayoutGroup id={layoutGroupId}>
          {tabs.map((tab) => {
            const isActiveTab = tab.instanceId === activeInstanceId
            const isDraggedTab = tabDragVisual?.instanceId === tab.instanceId
            const tabTitle = tab.ordinal === 1 ? title : `${title} ${tab.ordinal}`
            return (
              <motion.div
                key={tab.instanceId}
                layout={isDraggedTab ? false : 'position'}
                layoutDependency={tabOrderKey}
                transition={{ layout: { type: 'spring', stiffness: 520, damping: 42, mass: 0.7 } }}
                ref={(element) => setTabElementRef(tab.instanceId, element)}
                className={`group flex h-7 w-fit max-w-[280px] cursor-default select-none items-center gap-2 rounded-lg pl-2 pr-2.5 ${
                  isDraggedTab ? 'relative z-20' : ''
                } ${
                  isActiveTab
                    ? 'bg-neutral-100 text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100'
                    : 'bg-transparent text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100'
                }`}
                style={isDraggedTab ? { x: tabDragVisual.offsetX } : undefined}
                role="tab"
                aria-selected={isActiveTab}
                onClick={() => onSelectTerminal(tab.instanceId)}
                onPointerDown={(event) => onTabPointerDown(tab, event)}
                onPointerMove={(event) => onTabPointerMove(event.nativeEvent)}
                onPointerUp={onTabPointerUp}
                onPointerCancel={onTabPointerCancel}
              >
                <div className="relative size-3.5 shrink-0">
                  <SquareTerminal className="absolute inset-0 size-3.5 text-current group-hover:hidden group-focus-within:hidden" />
                  <Tooltip title={tabs.length <= 1 ? 'Close' : 'Close terminal'}>
                    <button
                      type="button"
                      className="absolute -inset-0.5 hidden items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 group-hover:flex group-focus-within:flex dark:text-neutral-400 dark:hover:bg-neutral-700 dark:hover:text-neutral-100"
                      aria-label="Close terminal tab"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation()
                        onCloseTerminalTab(tab)
                      }}
                    >
                      <X className="size-3.5" />
                    </button>
                  </Tooltip>
                </div>
                <div className="min-w-0 truncate text-[12px] font-medium leading-none text-current">{tabTitle}</div>
              </motion.div>
            )
          })}
        </LayoutGroup>
      </div>
      <Tooltip title="New terminal">
        <button
          type="button"
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-40 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
          aria-label="New terminal"
          onClick={onNewTerminal}
          disabled={!canStartTerminal}
        >
          <Plus className="size-4" />
        </button>
      </Tooltip>
      {showActions ? (
        <div className="ml-auto flex items-center gap-1">
          {showFullscreenButton ? (
            <Tooltip title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}>
              <button
                type="button"
                className="flex size-7 shrink-0 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                onClick={() => onFullscreenTerminal(activeInstanceId)}
              >
                {isFullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
              </button>
            </Tooltip>
          ) : null}
          {showSplitButton ? (
            <Tooltip title="Open in split tab">
              <button
                type="button"
                className="flex size-7 shrink-0 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                aria-label="Open in split tab"
                onClick={() => onOpenTerminalInSplit(activeInstanceId)}
              >
                <SplitTabIcon className="size-4" />
              </button>
            </Tooltip>
          ) : null}
          {showMinimizeButton ? (
            <Tooltip title="Minimize terminal">
              <button
                type="button"
                className="flex size-7 shrink-0 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                aria-label="Minimize terminal"
                onClick={onMinimizeTerminal}
              >
                <X className="size-4" />
              </button>
            </Tooltip>
          ) : null}
        </div>
      ) : null}
    </header>
  )
}
