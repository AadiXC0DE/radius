import * as React from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ChevronDown, ChevronRight, CircleCheck, CircleX } from 'lucide-react'
import type { Components } from 'react-markdown'

import { normalizeCodeFencesShared } from '../../helpers/markdownHelpers'
import { BoundedStreamView } from '../../components/BoundedStreamView'
import { GradientSpinner } from '../../components/GradientSpinner'

export type TaskToolContentEntry = {
  type: 'thinking' | 'tool' | 'text'
  content: string
  startedAtMs?: number
  completedAtMs?: number
}

type ContentGroup = {
  type: 'thinking' | 'tools' | 'text'
  entries: TaskToolContentEntry[]
}

export interface TaskToolPresentationProps {
  description: string
  active: boolean
  wasCancelled: boolean
  activityText: string
  contentHistory?: TaskToolContentEntry[]
  shimmerStyle?: React.CSSProperties
  markdownComponents?: Partial<Components>
  emptyStateLabel?: React.ReactNode
}

function formatDurationShort(ms: number): string {
  if (ms < 1000) {
    const fractionalSeconds = Math.max(0.1, ms / 1000)
    return `${fractionalSeconds.toFixed(1).replace(/\.0$/, '')}s`
  }
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return remainder ? `${minutes}m ${remainder}s` : `${minutes}m`
}

function groupContentHistory(entries: TaskToolContentEntry[]): ContentGroup[] {
  const groups: ContentGroup[] = []

  for (const entry of entries) {
    const lastGroup = groups[groups.length - 1]
    if (entry.type === 'tool') {
      if (lastGroup?.type === 'tools') {
        lastGroup.entries.push(entry)
      } else {
        groups.push({ type: 'tools', entries: [entry] })
      }
    } else {
      groups.push({ type: entry.type, entries: [entry] })
    }
  }

  return groups
}

function generateToolGroupSummary(entries: TaskToolContentEntry[]): string {
  if (entries.length === 0) return ''

  let filesRead = 0
  let searches = 0
  let commands = 0
  let skills = 0
  let other = 0

  for (const entry of entries) {
    const content = entry.content.toLowerCase()
    if (content.includes('skill')) skills += 1
    else if (content.includes('read') || content.includes('reading')) filesRead += 1
    else if (content.includes('grep') || content.includes('search') || content.includes('searching')) searches += 1
    else if (content.includes('running') || content.includes('command') || content.includes('bash') || content.includes('listed')) commands += 1
    else other += 1
  }

  const parts: string[] = []
  if (filesRead > 0) parts.push(`${filesRead} ${filesRead === 1 ? 'file' : 'files'}`)
  if (skills > 0) parts.push(`${skills} ${skills === 1 ? 'skill' : 'skills'}`)
  if (searches > 0) parts.push(`${searches} ${searches === 1 ? 'search' : 'searches'}`)
  if (commands > 0) parts.push(`${commands} ${commands === 1 ? 'command' : 'commands'}`)
  if (other > 0) parts.push(`${other} ${other === 1 ? 'action' : 'actions'}`)

  if (parts.length === 0) return `${entries.length} ${entries.length === 1 ? 'action' : 'actions'}`
  if (parts.length === 1) return parts[0]
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`
  return `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`
}

export function TaskToolPresentation({
  description,
  active,
  wasCancelled,
  activityText,
  contentHistory,
  shimmerStyle,
  markdownComponents,
  emptyStateLabel = 'No activity recorded.',
}: TaskToolPresentationProps) {
  const [isHovered, setIsHovered] = React.useState(false)
  const [isIconHovered, setIsIconHovered] = React.useState(false)
  const [isExpanded, setIsExpanded] = React.useState(false)
  const contentRef = React.useRef<HTMLDivElement>(null)
  const maxHeightRef = React.useRef<number>(0)

  React.useEffect(() => {
    if (!isExpanded || !contentRef.current) {
      maxHeightRef.current = 0
      return
    }

    const element = contentRef.current
    const baseMinHeight = 96
    const maxHeight = 192

    const updateHeight = () => {
      const currentMinHeight = element.style.minHeight
      element.style.minHeight = ''
      const scrollHeight = element.scrollHeight
      element.style.minHeight = currentMinHeight
      const cappedHeight = Math.min(scrollHeight, maxHeight)

      if (cappedHeight > maxHeightRef.current) {
        maxHeightRef.current = cappedHeight
        element.style.minHeight = `${Math.max(baseMinHeight, cappedHeight)}px`
      }
    }

    element.style.minHeight = `${baseMinHeight}px`
    requestAnimationFrame(updateHeight)

    const observer = new MutationObserver(() => {
      requestAnimationFrame(updateHeight)
    })
    observer.observe(element, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    })

    return () => observer.disconnect()
  }, [isExpanded])

  const hasContent = Boolean(contentHistory && contentHistory.length > 0)
  const groupedContent = React.useMemo(() => {
    if (!contentHistory || contentHistory.length === 0) return []
    return groupContentHistory(contentHistory)
  }, [contentHistory])

  const isLoading = active && (description === 'Loading...' || description === 'Running task')

  const renderIcon = () => {
    if (isExpanded) {
      return (
        <span
          onClick={(event) => {
            event.stopPropagation()
            setIsExpanded(false)
          }}
          onMouseEnter={() => setIsIconHovered(true)}
          onMouseLeave={() => setIsIconHovered(false)}
          className="shrink-0 cursor-pointer"
        >
          <ChevronDown className={`size-3.5 transition-colors ${isIconHovered ? 'text-(--browser-chrome-icon-hover)' : 'text-(--browser-chrome-icon)'}`} />
        </span>
      )
    }

    if (isHovered) {
      return (
        <span
          onClick={(event) => {
            event.stopPropagation()
            setIsExpanded(true)
          }}
          onMouseEnter={() => setIsIconHovered(true)}
          onMouseLeave={() => setIsIconHovered(false)}
          className="shrink-0 cursor-pointer"
        >
          <ChevronRight className={`size-3.5 transition-colors ${isIconHovered ? 'text-(--browser-chrome-icon-hover)' : 'text-(--browser-chrome-icon)'}`} />
        </span>
      )
    }

    if (active) {
      return <GradientSpinner size={14} className="shrink-0 text-(--chat-browser-accent)" />
    }
    if (wasCancelled) {
      return <CircleX className="size-3.5 shrink-0 text-(--browser-chrome-icon)" />
    }
    return <CircleCheck className="size-3.5 shrink-0 text-(--chat-browser-status-success)" />
  }

  return (
    <div
      className="overflow-hidden rounded-lg border border-(--chat-surface-border) bg-(--chat-surface-elevated) text-xs"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => {
        setIsHovered(false)
        setIsIconHovered(false)
      }}
    >
      <header className="flex flex-col gap-0.5 bg-(--chat-surface-muted) px-2.5 py-2">
        <div className="flex items-center gap-2">
          {renderIcon()}
          <span
            className="font-medium text-(--browser-chrome-icon)"
            style={isLoading ? shimmerStyle : undefined}
          >
            {description}
          </span>
        </div>
        <div className="truncate pl-5.5 text-[10px] text-(--browser-chrome-icon)">{activityText}</div>
      </header>

      {isExpanded ? (
        <div className="border-t border-(--chat-surface-border) bg-(--chat-canvas)">
          <div ref={contentRef} className="max-h-48 space-y-2 overflow-y-auto px-2.5 pb-2 pt-1">
            {hasContent ? (
              groupedContent.map((group, groupIndex) => {
                if (group.type === 'thinking') {
                  const entry = group.entries[0]
                  const durationMs =
                    entry.startedAtMs && entry.completedAtMs
                      ? entry.completedAtMs - entry.startedAtMs
                      : undefined
                  const durationLabel = durationMs !== undefined ? formatDurationShort(durationMs) : undefined
                  const isLastGroup = groupIndex === groupedContent.length - 1
                  const showShimmer = active && isLastGroup
                  const isGroupActive = active && isLastGroup

                  return (
                    <details
                      key={`thinking-${groupIndex}`}
                      open={isGroupActive}
                      className="group border border-transparent bg-transparent"
                      style={{ backgroundColor: 'transparent' }}
                    >
                      <summary
                        className="flex cursor-pointer list-none items-center bg-transparent text-(--browser-chrome-icon) hover:bg-transparent focus:outline-none"
                        style={{ backgroundColor: 'transparent' }}
                      >
                        <span className="flex items-center gap-1.5 text-(--browser-chrome-icon)" style={showShimmer ? shimmerStyle : undefined}>
                          <span>{isGroupActive ? 'Thinking' : 'Thought'}</span>
                          {durationLabel && !isGroupActive ? (
                            <span>for {durationLabel}</span>
                          ) : null}
                        </span>
                      </summary>
                      <div className="ml-1 mt-1 border-l border-(--chat-surface-border) pl-4">
                        <BoundedStreamView active={isGroupActive} maxHeight={128} className="text-xs text-(--browser-chrome-icon) scrollbar-hide">
                          {entry.content}
                        </BoundedStreamView>
                      </div>
                    </details>
                  )
                }

                if (group.type === 'tools') {
                  const toolSummary = generateToolGroupSummary(group.entries)
                  const isLastGroup = groupIndex === groupedContent.length - 1
                  const showShimmer = active && isLastGroup
                  const isGroupActive = active && isLastGroup

                  return (
                    <details
                      key={`tools-${groupIndex}`}
                      open={isGroupActive}
                      className="group border border-transparent bg-transparent"
                      style={{ backgroundColor: 'transparent' }}
                    >
                      <summary
                        className="flex cursor-pointer list-none items-center bg-transparent text-(--browser-chrome-icon) hover:bg-transparent focus:outline-none"
                        style={{ backgroundColor: 'transparent' }}
                      >
                        <span className="flex items-center gap-1.5 text-(--browser-chrome-icon)" style={showShimmer ? shimmerStyle : undefined}>
                          <span>{isGroupActive ? 'Exploring' : 'Explored'}</span>
                          <span>{toolSummary}</span>
                        </span>
                      </summary>
                      <div className="ml-1 mt-1 border-l border-(--chat-surface-border) pl-4">
                        <BoundedStreamView active={isGroupActive} maxHeight={128} className="space-y-0.5 scrollbar-hide">
                          {group.entries.map((entry, entryIndex) => (
                            <div key={entryIndex} className="text-xs font-medium text-(--chat-message-text)">
                              {entry.content}
                            </div>
                          ))}
                        </BoundedStreamView>
                      </div>
                    </details>
                  )
                }

                const entry = group.entries[0]
                const normalizedContent = normalizeCodeFencesShared(entry.content)
                return (
                  <div key={groupIndex} className="text-(--chat-message-text)">
                    <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                      {normalizedContent}
                    </ReactMarkdown>
                  </div>
                )
              })
            ) : (
              <div className="italic text-[11px] text-(--browser-chrome-icon)">
                {emptyStateLabel}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
