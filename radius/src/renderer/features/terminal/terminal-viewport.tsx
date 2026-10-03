import React from 'react'

import { dragEventContainsFiles, isDragEventInsideCurrentTarget } from '@renderer/shared/lib/drag-event-files'
import {
  buildDroppedPathsPasteText,
  buildDroppedFilesPasteText,
  getDroppedFilesFromDataTransfer,
  getNativeDroppedFilePaths,
} from './terminal-drop-paste'
import type { TerminalTab } from './terminal-types'

interface TerminalViewportProps {
  activeInstanceId: string
  canStartTerminal: boolean
  getTerminalContainerRef: (instanceId: string) => (container: HTMLDivElement | null) => void
  onFocusTerminal: () => void
  onPasteText?: (instanceId: string, text: string) => void
  onTerminalFocusChange?: (focused: boolean) => void
  tabs: readonly TerminalTab[]
}

export function TerminalViewport({
  activeInstanceId,
  canStartTerminal,
  getTerminalContainerRef,
  onFocusTerminal,
  onPasteText,
  onTerminalFocusChange,
  tabs,
}: TerminalViewportProps) {
  const [isDragOver, setIsDragOver] = React.useState(false)
  const acceptsFileDrops = canStartTerminal && Boolean(onPasteText)

  React.useEffect(() => {
    if (!acceptsFileDrops) setIsDragOver(false)
  }, [acceptsFileDrops])

  const handleDragEnterOrOver = (event: React.DragEvent<HTMLDivElement>) => {
    const containsFiles = dragEventContainsFiles(event.dataTransfer)
    if (!acceptsFileDrops || !containsFiles) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'copy'
    setIsDragOver(true)
  }

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    const containsFiles = dragEventContainsFiles(event.dataTransfer)
    if (!acceptsFileDrops || !containsFiles) return
    event.preventDefault()
    event.stopPropagation()
    if (isDragEventInsideCurrentTarget(event)) return
    setIsDragOver(false)
  }

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    const containsFiles = dragEventContainsFiles(event.dataTransfer)
    if (!acceptsFileDrops || !containsFiles) return
    event.preventDefault()
    event.stopPropagation()
    setIsDragOver(false)
    const nativePaths = getNativeDroppedFilePaths(event.dataTransfer)
    const pasteText = buildDroppedPathsPasteText(nativePaths)
      ?? buildDroppedFilesPasteText(getDroppedFilesFromDataTransfer(event.dataTransfer))
    if (!pasteText) return
    onPasteText?.(activeInstanceId, pasteText)
  }

  return (
    <div
      className="relative min-h-0 flex-1 overflow-hidden bg-white px-3 py-2 dark:bg-neutral-950"
      onPointerDownCapture={(event) => {
        if (!(event.target as Element).closest('[data-terminal-controls]')) onFocusTerminal()
        onTerminalFocusChange?.(true)
      }}
      onFocusCapture={(event) => {
        if (!(event.target as Element).closest('[data-terminal-controls]')) onFocusTerminal()
        onTerminalFocusChange?.(true)
      }}
      onBlurCapture={(event) => {
        const nextTarget = event.relatedTarget
        if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return
        onTerminalFocusChange?.(false)
      }}
      onDragEnterCapture={handleDragEnterOrOver}
      onDragOverCapture={handleDragEnterOrOver}
      onDragLeaveCapture={handleDragLeave}
      onDropCapture={handleDrop}
    >
      {!canStartTerminal ? (
        <div className="flex h-full items-center justify-center text-[12px] text-neutral-400 dark:text-neutral-500">
          Attach a project to use the terminal.
        </div>
      ) : null}
      {tabs.map((tab) => (
        <div
          key={tab.instanceId}
          ref={getTerminalContainerRef(tab.instanceId)}
          className={`absolute inset-0 px-3 py-2 ${canStartTerminal ? '' : 'hidden'} ${
            tab.instanceId === activeInstanceId
              ? 'pointer-events-auto visible'
              : 'pointer-events-none invisible'
          } [&_.terminal-view-host]:relative [&_.terminal-view-host]:overflow-hidden [&_.terminal-view-host]:outline-none`}
        />
      ))}
      {isDragOver ? (
        <div className="pointer-events-none absolute inset-1 z-10 rounded-md bg-blue-500/5 ring-2 ring-blue-500/50 dark:bg-blue-400/10 dark:ring-blue-400/50" />
      ) : null}
    </div>
  )
}
