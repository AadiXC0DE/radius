'use client'

import * as React from 'react'
import { ChevronDown } from 'lucide-react'

import type { ChatInputReviewFile } from '../composer/composerTypes'

type ReviewActionsPanelProps = {
  onUndoAll?: () => void
  onKeepAll?: () => void
  onStop?: () => void
  fileCount?: number
  files?: ChatInputReviewFile[]
  isProcessing?: boolean
  isStreaming?: boolean
}

export function ReviewActionsPanel({
  onUndoAll,
  onKeepAll,
  onStop,
  fileCount,
  files = [],
  isProcessing = false,
  isStreaming = false,
}: ReviewActionsPanelProps) {
  const [isExpanded, setIsExpanded] = React.useState(false)
  const [dots, setDots] = React.useState('')

  React.useEffect(() => {
    if (!isStreaming) {
      setDots('')
      return
    }

    const interval = setInterval(() => {
      setDots((previous) => {
        if (previous.length >= 3) return ''
        return previous + '.'
      })
    }, 400)

    return () => clearInterval(interval)
  }, [isStreaming])

  const hasFiles = files.length > 0
  if (!hasFiles && !isStreaming) {
    return null
  }

  const resolvedFileCount = typeof fileCount === 'number' ? fileCount : files.length
  const actionsDisabled = isProcessing || isStreaming

  const generatingLabel = (
    <span className="text-[13px] font-normal text-(--browser-chrome-icon)">
      <span>Generating</span>
      <span className="inline-block w-[18px] text-left">{dots}</span>
    </span>
  )

  return (
    <div
      className="pointer-events-auto z-[1] mx-[5px] -mb-px flex flex-col rounded-t-lg border-t border-l border-r bg-(--chat-surface-elevated)"
      style={{
        borderTop: '0.5px solid var(--chat-surface-border)',
        borderLeft: '0.5px solid var(--chat-surface-border)',
        borderRight: '0.5px solid var(--chat-surface-border)',
      }}
    >
      <div className="px-3 py-[3px]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            {isStreaming ? (
              hasFiles ? (
                <button
                  onClick={() => setIsExpanded((previous) => !previous)}
                  className="flex cursor-pointer items-center gap-1.5 border-none bg-transparent p-0"
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-(--browser-chrome-icon) transition-transform duration-200 ${
                      isExpanded ? 'rotate-0' : '-rotate-90'
                    }`}
                  />
                  {generatingLabel}
                </button>
              ) : (
                generatingLabel
              )
            ) : hasFiles ? (
              <button
                onClick={() => setIsExpanded((previous) => !previous)}
                className="flex cursor-pointer items-center gap-1.5 border-none bg-transparent p-0"
              >
                <ChevronDown
                  className={`h-3.5 w-3.5 text-(--browser-chrome-icon) transition-transform duration-200 ${
                    isExpanded ? 'rotate-0' : '-rotate-90'
                  }`}
                />
                <span className="text-[13px] font-normal text-(--browser-chrome-icon)">
                  {resolvedFileCount} {resolvedFileCount === 1 ? 'File' : 'Files'}
                </span>
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-0">
            {isStreaming ? (
              typeof onStop === 'function' ? (
                <button
                  onClick={onStop}
                  className="flex min-w-[52px] cursor-pointer items-center justify-center gap-1.5 rounded-md border-none bg-transparent py-0.5 pl-1.5 pr-0 text-xs font-normal text-(--browser-chrome-icon) transition-colors hover:text-(--browser-chrome-icon-hover) hover:underline hover:underline-offset-2"
                >
                  Stop
                  <span className="text-[11px] opacity-50">^C</span>
                </button>
              ) : null
            ) : (
              <>
                <button
                  onClick={onUndoAll}
                  disabled={actionsDisabled}
                  className={`flex min-w-[56px] shrink-0 items-center justify-center rounded-md border-none bg-transparent px-1.5 py-0.5 text-xs font-normal text-(--browser-chrome-icon) transition-colors hover:text-(--browser-chrome-icon-hover) hover:underline hover:underline-offset-2 active:underline active:underline-offset-2 focus-visible:underline focus-visible:underline-offset-2 ${
                    actionsDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                  }`}
                >
                  Undo All
                </button>
                <button
                  onClick={onKeepAll}
                  disabled={actionsDisabled}
                  className={`flex min-w-[54px] shrink-0 items-center justify-center rounded-md border-none bg-transparent py-0.5 pl-1.5 pr-0 text-xs font-normal text-(--chat-message-text) transition-colors hover:text-(--browser-chrome-icon-hover) hover:underline hover:underline-offset-2 active:underline active:underline-offset-2 focus-visible:underline focus-visible:underline-offset-2 ${
                    actionsDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                  }`}
                >
                  Keep All
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {hasFiles ? (
        <div
          className={`grid transition-[grid-template-rows] duration-200 ease-out ${
            isExpanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
          }`}
        >
          <div className="overflow-hidden">
            <div className="flex max-h-[200px] flex-col gap-1 overflow-y-auto px-3 pb-2 pt-1">
              {files.map((file, index) => (
                <div
                  key={`${file.id}-${index}`}
                  className="flex items-center gap-2 rounded-md bg-(--chat-surface-muted) px-2 py-1 text-[12px]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <div className="flex h-4 w-4 flex-shrink-0 items-center justify-center">
                      {file.icon}
                    </div>
                    <span className="overflow-hidden text-ellipsis whitespace-nowrap text-[12px] font-medium text-(--chat-message-text)">
                      {file.name}
                    </span>
                    <div className="flex items-center gap-1 text-[11px] font-semibold tabular-nums">
                      {file.additions ? <span className="text-emerald-500">+{file.additions}</span> : null}
                      {file.deletions ? <span className="text-red-500">-{file.deletions}</span> : null}
                    </div>
                  </div>
                  {file.openAction}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
