import * as React from 'react'
import { Layers, LoaderCircle, SkipForward, X } from 'lucide-react'

import { PermissionApprovalPrompt } from '../PermissionApprovalPrompt'
import { getMcpDisplayName } from '../../helpers/mcpDisplay'
import { LazyChatImage } from '../../components/LazyChatImage'

export type McpApprovalMode = 'run_everything' | 'ask_first'
export type McpToolStatus = 'pending' | 'running' | 'completed' | 'skipped' | 'cancelled'

type McpResultImage = { data: string; mimeType: string }

export interface McpToolPresentationProps {
  status: McpToolStatus
  displayName: string
  serverName?: string
  toolName?: string
  args?: Record<string, unknown>
  /** @deprecated Pass args so users can inspect values before approving. */
  argsKeys?: string[]
  resultText?: string
  images?: McpResultImage[]
  hasError?: boolean
  showIcon?: boolean
  approvalMode?: McpApprovalMode
  shimmerStyle?: React.CSSProperties
  onApprove?: () => void
  onSkip?: () => void
  onApproveAll?: () => void
  onSetApprovalMode?: (mode: McpApprovalMode) => void
  onImageClick?: (image: McpResultImage) => void
}

const COLLAPSED_LINES = 3

function CompactStatusIcon({
  isRunning,
  isSkipped,
  isCancelled,
  hasError,
}: {
  isRunning: boolean
  isSkipped: boolean
  isCancelled: boolean
  hasError: boolean
}) {
  if (isRunning) return <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
  if (isSkipped || isCancelled) return <SkipForward className="size-3.5 shrink-0" />
  if (hasError) return <X className="size-3.5 shrink-0" />
  return <Layers className="size-3.5 shrink-0" />
}

function McpResultDetails({
  variant,
  resultText,
  images,
  onImageClick,
}: {
  variant: 'compact' | 'card'
  resultText: string
  images: McpResultImage[]
  onImageClick?: (image: McpResultImage) => void
}) {
  const [expanded, setExpanded] = React.useState(false)
  const hasImages = images.length > 0
  const resultLines = React.useMemo(() => resultText.split('\n'), [resultText])
  const needsExpand = resultLines.length > COLLAPSED_LINES
  const visibleLines = expanded ? resultLines : resultLines.slice(0, COLLAPSED_LINES)

  const imageGrid = hasImages ? (
    <div className="flex flex-wrap gap-2">
      {images.map((img, i) => (
        <LazyChatImage
          key={i}
          src={`data:${img.mimeType};base64,${img.data}`}
          alt="Tool result"
          className="max-h-64 max-w-full cursor-pointer rounded border border-neutral-200 dark:border-neutral-700"
          onClick={() => onImageClick?.(img)}
        />
      ))}
    </div>
  ) : null

  const detailsToggle = hasImages && resultText ? (
    <button
      onClick={(event) => {
        event.stopPropagation()
        setExpanded(!expanded)
      }}
      className={
        variant === 'compact'
          ? 'mt-1.5 cursor-pointer text-xs text-(--browser-chrome-icon) hover:text-(--browser-chrome-icon-hover)'
          : 'mt-1.5 cursor-pointer text-xs text-neutral-400 hover:text-neutral-600 dark:text-neutral-500 dark:hover:text-neutral-300'
      }
    >
      {expanded ? 'Hide details' : 'Show details'}
    </button>
  ) : null

  const textBlock = (hasImages ? expanded : true) && resultText ? (
    <div
      className={
        variant === 'compact'
          ? `whitespace-pre-wrap break-words text-xs leading-snug text-(--browser-chrome-icon) ${hasImages ? 'mt-2' : ''}`
          : `whitespace-pre-wrap break-words text-[13px] leading-relaxed text-neutral-700 dark:text-neutral-200 ${hasImages ? 'mt-2' : ''}`
      }
    >
      {visibleLines.map((line, index) => (
        <div key={index}>{line || '\u00A0'}</div>
      ))}
    </div>
  ) : null

  const moreToggle = !hasImages && needsExpand ? (
    <button
      onClick={(event) => {
        event.stopPropagation()
        setExpanded(!expanded)
      }}
      className={
        variant === 'compact'
          ? 'mt-2 cursor-pointer text-xs text-(--browser-chrome-icon) hover:text-(--browser-chrome-icon-hover)'
          : 'mt-2 cursor-pointer text-xs text-neutral-400 hover:text-neutral-600 dark:text-neutral-500 dark:hover:text-neutral-300'
      }
    >
      {expanded ? 'Show less' : 'Show more'}
    </button>
  ) : null

  if (variant === 'compact') {
    return (
      <div className="mt-1 ml-1 border-l border-(--chat-surface-border) pl-3">
        {imageGrid}
        {detailsToggle}
        {textBlock}
        {moreToggle}
      </div>
    )
  }

  return (
    <div className="border-t border-neutral-100 dark:border-neutral-800">
      <div className="px-3 pb-1 pt-2">
        <span className="text-[10px] uppercase tracking-wider text-neutral-400 dark:text-neutral-500">Response</span>
      </div>
      <div className="px-3 pb-3">
        {imageGrid}
        {detailsToggle}
        {textBlock}
        {moreToggle}
      </div>
    </div>
  )
}

function CompactMcpEventRow({
  status,
  displayName,
  resultText,
  images,
  hasError,
  showIcon,
  shimmerStyle,
  onImageClick,
}: Required<Pick<McpToolPresentationProps, 'status' | 'displayName' | 'resultText' | 'images' | 'hasError' | 'showIcon'>> & {
  shimmerStyle?: React.CSSProperties
  onImageClick?: (image: McpResultImage) => void
}) {
  const [contentVisible, setContentVisible] = React.useState(false)
  const isRunning = status === 'running'
  const isCompleted = status === 'completed'
  const isSkipped = status === 'skipped'
  const isCancelled = status === 'cancelled'
  const hasResult = Boolean(resultText) || images.length > 0
  const canToggleContent = !isRunning && hasResult
  const eventName = React.useMemo(() => getMcpDisplayName(displayName), [displayName])
  const statusText = isRunning
    ? 'Using'
    : isSkipped
      ? 'Skipped'
      : isCancelled
        ? 'Cancelled'
        : hasError
          ? 'Failed'
          : 'Used'

  React.useEffect(() => {
    if (images.length > 0) setContentVisible(true)
  }, [images.length])

  return (
    <div className="my-0.5 text-xs">
      <button
        type="button"
        className={`inline-flex max-w-full items-center gap-1.5 text-left leading-3.5 text-(--browser-chrome-icon) transition-colors duration-150 ${
          canToggleContent
            ? 'cursor-pointer hover:text-(--browser-chrome-icon-hover)'
            : 'cursor-default'
        }`}
        onClick={canToggleContent ? () => setContentVisible(!contentVisible) : undefined}
      >
        {showIcon ? (
          <CompactStatusIcon
            isRunning={isRunning}
            isSkipped={isSkipped}
            isCancelled={isCancelled}
            hasError={hasError}
          />
        ) : null}
        <span
          className="flex min-w-0 items-center gap-1 font-normal leading-3.5"
          style={isRunning ? shimmerStyle : undefined}
        >
          <span className="shrink-0">{statusText}</span>
          <span className="truncate">{eventName}</span>
        </span>
      </button>

      {contentVisible && hasResult && isCompleted ? (
        <McpResultDetails
          variant="compact"
          resultText={resultText}
          images={images}
          onImageClick={onImageClick}
        />
      ) : null}

      {isSkipped || isCancelled ? (
        <div className="mt-1 ml-5 text-xs italic text-(--browser-chrome-icon)">
          {isSkipped ? 'Tool execution was skipped' : 'Tool execution was cancelled'}
        </div>
      ) : null}
    </div>
  )
}

export function McpToolPresentation({
  status,
  displayName,
  serverName = 'MCP',
  toolName,
  args,
  argsKeys = [],
  resultText = '',
  images = [],
  hasError = false,
  showIcon = true,
  approvalMode = 'ask_first',
  shimmerStyle,
  onApprove,
  onSkip,
  onApproveAll,
  onSetApprovalMode,
  onImageClick,
}: McpToolPresentationProps) {
  if (status === 'pending') {
    return (
      <PermissionApprovalPrompt
        contextLabel={serverName}
        argumentsLabel="MCP tool arguments"
        summary={`Allow the ${serverName} MCP server to run tool "${toolName || displayName}"?`}
        arguments={args ?? Object.fromEntries(argsKeys.map((name) => [name, 'Value unavailable']))}
        onAllow={onApprove}
        onDeny={onSkip}
        remember={approvalMode === 'ask_first' && onSetApprovalMode && onApproveAll ? {
          label: 'Always allow all tools',
          onAllow: () => {
            onSetApprovalMode('run_everything')
            return onApproveAll()
          },
        } : undefined}
      />
    )
  }

  return (
    <CompactMcpEventRow
      status={status}
      displayName={displayName}
      resultText={resultText}
      images={images}
      hasError={hasError}
      showIcon={showIcon}
      shimmerStyle={shimmerStyle}
      onImageClick={onImageClick}
    />
  )
}
