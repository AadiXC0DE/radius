'use client'

import * as React from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Terminal } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import type { LucideIcon } from 'lucide-react'

export type CommandSuggestionItem = {
  id: string
  description?: string
  icon?: LucideIcon
  content?: string
  isSkill?: boolean
  prompt?: string
  author?: string
  name?: string
}

type CommandSuggestionListProps = {
  items: CommandSuggestionItem[]
  onSelect: (item: CommandSuggestionItem) => void
  onEmptyAction?: () => void
  emptyLabel?: string
  emptyActionLabel?: string
  previewPlacement?: 'auto' | 'right' | 'left'
  width?: 'default' | 'compact'
  previewWidth?: 'default' | 'compact'
}

export type CommandSuggestionListRef = {
  onKeyDown: (props: { event: KeyboardEvent }) => boolean
}

type TooltipPosition = {
  bottom: number
  left?: number
  right?: number
  width: number
  openRight: boolean
}

const TOOLTIP_WIDTH = {
  default: 240,
  compact: 200,
} as const
const GAP = 4
const VIEWPORT_PADDING = 12

export const CommandSuggestionList = React.forwardRef<CommandSuggestionListRef, CommandSuggestionListProps>(
  function CommandSuggestionList(
    {
      items,
      onSelect,
      onEmptyAction,
      emptyLabel = 'No skills found',
      emptyActionLabel = 'Add skills',
      previewPlacement = 'auto',
      width = 'default',
      previewWidth = 'default',
    },
    ref,
  ) {
    const [selectedIndex, setSelectedIndex] = React.useState(0)
    const [highlightedIndex, setHighlightedIndex] = React.useState(-1)
    const [tooltipPos, setTooltipPos] = React.useState<TooltipPosition | null>(null)
    const itemRefs = React.useRef<(HTMLButtonElement | null)[]>([])
    const containerRef = React.useRef<HTMLDivElement | null>(null)

    const itemCount = items.length

    const selectItem = (index: number) => {
      const item = items[index]
      if (item) {
        onSelect(item)
      }
    }

    const upHandler = () => {
      if (!itemCount) return
      const newIndex = (selectedIndex + itemCount - 1) % itemCount
      setSelectedIndex(newIndex)
      setHighlightedIndex(newIndex)
    }

    const downHandler = () => {
      if (!itemCount) return
      const newIndex = (selectedIndex + 1) % itemCount
      setSelectedIndex(newIndex)
      setHighlightedIndex(newIndex)
    }

    const enterHandler = () => {
      if (!itemCount) {
        onEmptyAction?.()
        return
      }
      selectItem(selectedIndex)
    }

    React.useEffect(() => {
      setSelectedIndex(0)
      setHighlightedIndex(-1)
    }, [items])

    React.useEffect(() => {
      if (highlightedIndex >= 0 && itemRefs.current[highlightedIndex]) {
        itemRefs.current[highlightedIndex]?.scrollIntoView({ block: 'nearest' })
      }
    }, [highlightedIndex])

    React.useImperativeHandle(ref, () => ({
      onKeyDown: ({ event }: { event: KeyboardEvent }) => {
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          event.stopPropagation()
          upHandler()
          return true
        }

        if (event.key === 'ArrowDown') {
          event.preventDefault()
          event.stopPropagation()
          downHandler()
          return true
        }

        if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault()
          event.stopPropagation()
          enterHandler()
          return true
        }

        return false
      },
    }))

    const activeIndex = highlightedIndex >= 0 ? highlightedIndex : selectedIndex
    const activeCommand = items[activeIndex]
    const widthClassName = width === 'compact' ? 'w-[160px]' : 'w-[200px]'
    const tooltipWidth = TOOLTIP_WIDTH[previewWidth]

    React.useEffect(() => {
      if (!containerRef.current) return

      requestAnimationFrame(() => {
        if (!containerRef.current) return
        const containerRect = containerRef.current.getBoundingClientRect()

        const spaceOnRight = window.innerWidth - containerRect.right - GAP - VIEWPORT_PADDING
        const spaceOnLeft = containerRect.left - GAP - VIEWPORT_PADDING
        const shouldOpenRight = previewPlacement === 'right' ||
          (previewPlacement === 'auto' && (spaceOnRight >= tooltipWidth || spaceOnRight >= spaceOnLeft))

        let left: number | undefined
        let right: number | undefined
        const availableWidth = shouldOpenRight ? spaceOnRight : spaceOnLeft
        const width = Math.max(0, Math.min(tooltipWidth, availableWidth))
        if (previewPlacement === 'left' || !shouldOpenRight) {
          right = window.innerWidth - (containerRect.left - GAP)
        } else {
          left = containerRect.right + GAP
        }

        const bottom = window.innerHeight - containerRect.bottom
        setTooltipPos({ bottom, left, right, width, openRight: shouldOpenRight })
      })
    }, [items, previewPlacement, tooltipWidth])

    return (
      <div
        ref={containerRef}
        className={`scrollbar-transparent relative flex max-h-[300px] ${widthClassName} flex-col overflow-auto rounded-lg border border-neutral-200/80 bg-white p-1 shadow-lg dark:border-neutral-700/80 dark:bg-neutral-900`}
        onMouseLeave={() => setHighlightedIndex(-1)}
      >
        {itemCount ? (
          items.map((item, index) => {
            const isHighlighted = highlightedIndex >= 0 ? index === highlightedIndex : index === selectedIndex
            const Icon = item.icon ?? Terminal

            return (
              <button
                type="button"
                key={item.id}
                ref={(element) => {
                  itemRefs.current[index] = element
                }}
                onClick={() => selectItem(index)}
                onMouseEnter={() => {
                  setHighlightedIndex(index)
                  setSelectedIndex(index)
                }}
                className={`flex w-full items-center gap-1.5 rounded px-2 py-[5px] text-left transition-colors ${
                  isHighlighted ? 'bg-neutral-100 dark:bg-neutral-800' : ''
                }`}
              >
                <div className="flex h-4 w-4 shrink-0 items-center justify-center">
                  <Icon className="h-3 w-3 text-neutral-500 dark:text-neutral-400" />
                </div>
                <span className="truncate text-[13px] text-neutral-700 dark:text-neutral-200">/{item.id}</span>
              </button>
            )
          })
        ) : (
          <div className="flex flex-col gap-1">
            <div className="px-2 py-[5px] text-[13px] text-neutral-400 dark:text-neutral-500">{emptyLabel}</div>
            {onEmptyAction ? (
              <button
                type="button"
                onClick={onEmptyAction}
                className="flex w-full items-center justify-between rounded bg-neutral-100 px-2 py-[5px] text-left transition-colors dark:bg-neutral-800"
              >
                <span className="text-[13px] text-neutral-700 dark:text-neutral-200">{emptyActionLabel}</span>
                <ChevronRight className="h-3.5 w-3.5 text-neutral-400 dark:text-neutral-500" />
              </button>
            ) : null}
          </div>
        )}

        {activeCommand && tooltipPos && (activeCommand.isSkill || activeCommand.prompt || activeCommand.content)
          ? createPortal(
              <div
                className="fixed max-h-[160px] overflow-y-auto rounded-lg border border-neutral-200/50 bg-white p-3 shadow-lg scrollbar-thin scrollbar-thumb-neutral-300 dark:border-neutral-700/50 dark:bg-neutral-900 dark:scrollbar-thumb-neutral-600"
                style={{
                  bottom: tooltipPos.bottom,
                  width: tooltipPos.width,
                  ...(tooltipPos.openRight ? { left: tooltipPos.left } : { right: tooltipPos.right }),
                  zIndex: 100000,
                }}
              >
                {activeCommand.isSkill ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">
                        {activeCommand.name || activeCommand.id}
                      </span>
                    </div>
                    {activeCommand.description ? (
                      <p className="text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
                        {activeCommand.description}
                      </p>
                    ) : null}
                    {activeCommand.author ? (
                      <div className="flex items-center gap-1.5 border-t border-neutral-100 pt-1 dark:border-neutral-800">
                        <span className="text-[10px] text-neutral-400 dark:text-neutral-500">by</span>
                        <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                          {activeCommand.author}
                        </span>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="prose prose-sm prose-neutral max-w-none dark:prose-invert [&>*:first-child]:mt-0 [&>code]:text-[10px] [&>h1]:mb-2 [&>h1]:mt-0 [&>h1]:text-sm [&>h1]:font-semibold [&>h2]:mb-1.5 [&>h2]:mt-3 [&>h2]:text-xs [&>h2]:font-semibold [&>h3]:mb-1 [&>h3]:mt-2 [&>h3]:text-xs [&>h3]:font-medium [&>li]:my-0.5 [&>ol]:my-1.5 [&>ol]:pl-4 [&>ol]:text-xs [&>p]:my-1.5 [&>p]:text-xs [&>p]:leading-relaxed [&>pre]:my-2 [&>pre]:rounded [&>pre]:p-2 [&>pre]:text-[10px] [&>ul]:my-1.5 [&>ul]:pl-4 [&>ul]:text-xs">
                    <ReactMarkdown>{activeCommand.prompt || activeCommand.content || ''}</ReactMarkdown>
                  </div>
                )}
              </div>,
              document.body,
            )
          : null}
      </div>
    )
  },
)
