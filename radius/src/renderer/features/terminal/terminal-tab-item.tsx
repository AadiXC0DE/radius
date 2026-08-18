import * as React from 'react'
import { motion } from 'framer-motion'
import { SquareTerminal, X } from 'lucide-react'

import type { TerminalTab, TerminalTabDragVisual } from './terminal-types'

interface TerminalTabItemProps {
  tab: TerminalTab
  title: string
  isActive: boolean
  dragVisual: TerminalTabDragVisual | null
  tabOrderKey: string
  onCloseTerminalTab: (tab: TerminalTab) => void
  onSelectTerminal: (instanceId: string) => void
  onTabPointerCancel: () => void
  onTabPointerDown: (tab: TerminalTab, event: React.PointerEvent<HTMLDivElement>) => void
  onTabPointerMove: (event: Pick<PointerEvent, 'clientX'>) => void
  onTabPointerUp: () => void
  setTabElementRef: (instanceId: string, element: HTMLDivElement | null) => void
}

export function TerminalTabItem({
  tab,
  title,
  isActive,
  dragVisual,
  tabOrderKey,
  onCloseTerminalTab,
  onSelectTerminal,
  onTabPointerCancel,
  onTabPointerDown,
  onTabPointerMove,
  onTabPointerUp,
  setTabElementRef,
}: TerminalTabItemProps) {
  const isDragged = dragVisual?.instanceId === tab.instanceId
  const tabTitle = tab.ordinal === 1 ? title : `${title} ${tab.ordinal}`

  return (
    <motion.div
      layout={isDragged ? false : 'position'}
      layoutDependency={tabOrderKey}
      transition={{ layout: { type: 'spring', stiffness: 520, damping: 42, mass: 0.7 } }}
      ref={(element) => setTabElementRef(tab.instanceId, element)}
      className={`project-terminal-tab group relative flex h-7 w-fit max-w-[280px] cursor-default select-none items-center gap-2 overflow-hidden rounded-lg pl-2 pr-2.5 ${
        isDragged ? 'z-20' : ''
      } ${
        isActive
          ? 'bg-neutral-100 text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100'
          : 'bg-transparent text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100'
      }`}
      style={isDragged ? { x: dragVisual.offsetX } : undefined}
      role="tab"
      aria-selected={isActive}
      data-active={isActive ? 'true' : 'false'}
      onClick={() => onSelectTerminal(tab.instanceId)}
      onPointerDown={(event) => onTabPointerDown(tab, event)}
      onPointerMove={(event) => onTabPointerMove(event.nativeEvent)}
      onPointerUp={onTabPointerUp}
      onPointerCancel={onTabPointerCancel}
    >
      <SquareTerminal className="size-3.5 shrink-0 text-current" />
      <div className="project-terminal-tab__title min-w-0 truncate text-[12px] font-medium leading-none text-current">{tabTitle}</div>
      <div className="project-terminal-tab__close-anchor">
        <button
          type="button"
          className="project-terminal-tab__close flex size-5 items-center justify-center rounded-md text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
          aria-label="Close terminal tab"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            onCloseTerminalTab(tab)
          }}
        >
          <X className="size-3.5" />
        </button>
      </div>
    </motion.div>
  )
}
