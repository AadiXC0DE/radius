import * as React from 'react'
import { ChevronDown, CornerDownLeft, Layers, LoaderCircle, SkipForward, X } from 'lucide-react'

import { getMcpDisplayName } from '../../helpers/mcpDisplay'
import { LazyChatImage } from '../../components/LazyChatImage'

export type McpApprovalMode = 'run_everything' | 'ask_first'
export type McpToolStatus = 'pending' | 'running' | 'completed' | 'skipped' | 'cancelled'

type McpResultImage = { data: string; mimeType: string }

export interface McpToolPresentationProps {
  status: McpToolStatus
  displayName: string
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
  /** Canonical permission prompts use the host's acknowledged reply channel. */
  approvalDetails?: { summary: string; description?: string; arguments?: Record<string, unknown> }
  approvalPending?: boolean
  approvalError?: string | null
  rememberApproval?: { label: string; onApprove: () => void }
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

function PendingMcpApprovalCard({
  displayName,
  argsKeys,
  approvalMode,
  onApprove,
  onSkip,
  onApproveAll,
  onSetApprovalMode,
  approvalDetails,
  approvalPending,
  approvalError,
  rememberApproval,
}: {
  displayName: string
  argsKeys: string[]
  approvalMode: McpApprovalMode
  onApprove?: () => void
  onSkip?: () => void
  onApproveAll?: () => void
  onSetApprovalMode?: (mode: McpApprovalMode) => void
  approvalDetails?: McpToolPresentationProps['approvalDetails']
  approvalPending?: boolean
  approvalError?: string | null
  rememberApproval?: McpToolPresentationProps['rememberApproval']
}) {
  const [dropdownOpen, setDropdownOpen] = React.useState(false)
  const dropdownRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!dropdownOpen) return

    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [dropdownOpen])

  return (
    <div className="pointer-events-auto my-1.5 rounded-lg border border-neutral-200 bg-white text-xs dark:border-neutral-700 dark:bg-neutral-900" aria-busy={approvalPending || undefined}>
      <header className="flex items-center justify-between bg-neutral-50/50 px-3 py-2 text-xs dark:bg-neutral-800/30">
        <div className="flex items-center gap-2 overflow-hidden">
          <div className="relative flex size-4 shrink-0 items-center justify-center">
            <LoaderCircle className="size-3.5 animate-spin text-neutral-500 dark:text-neutral-400" />
          </div>
          <span className="truncate font-medium text-neutral-700 dark:text-neutral-200">
            Run MCP Tool
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={approvalPending || !onSkip}
            onClick={(event) => {
              event.stopPropagation()
              onSkip?.()
            }}
            className="cursor-pointer rounded px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-200 disabled:cursor-default disabled:opacity-50 dark:text-neutral-300 dark:hover:bg-neutral-700"
          >
            Skip
          </button>
          <button
            type="button"
            disabled={approvalPending || !onApprove}
            onClick={(event) => {
              event.stopPropagation()
              onApprove?.()
            }}
            className="flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--chat-input-send-bg)] px-2.5 py-1 text-xs font-medium text-[var(--chat-input-send-fg)] hover:bg-[var(--chat-input-send-bg-hover)] disabled:cursor-default disabled:opacity-50"
          >
            {approvalPending ? 'Sending…' : 'Run'} {!approvalDetails && <CornerDownLeft className="size-3" />}
          </button>
        </div>
      </header>

      <div className="border-t border-neutral-200 px-3 py-2 dark:border-neutral-700/50">
        <div className="flex items-center justify-between">
          <div className="mr-2 truncate text-neutral-600 dark:text-neutral-300">
            <span className="font-mono">{displayName}</span>
            {argsKeys.length > 0 ? (
              <span className="ml-2 text-neutral-400 dark:text-neutral-500">({argsKeys.join(', ')})</span>
            ) : null}
          </div>

          {!approvalDetails && onSetApprovalMode ? <div className="relative shrink-0" ref={dropdownRef}>
            <button
              onClick={(event) => {
                event.stopPropagation()
                setDropdownOpen(!dropdownOpen)
              }}
              className="flex cursor-pointer items-center gap-1 text-xs text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200"
            >
              {approvalMode === 'run_everything' ? 'Run Everything' : 'Ask First'}
              <ChevronDown className={`size-3 ${dropdownOpen ? 'rotate-180' : ''}`} />
            </button>

            {dropdownOpen ? (
              <div className="absolute right-0 top-full z-50 mt-1 min-w-[140px] rounded-md border border-neutral-200 bg-white py-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-800">
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    onSetApprovalMode?.('run_everything')
                    onApproveAll?.()
                    setDropdownOpen(false)
                  }}
                  className={`w-full px-3 py-1.5 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-700 ${
                    approvalMode === 'run_everything'
                      ? 'font-medium text-neutral-900 dark:text-neutral-100'
                      : 'text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  Run Everything
                </button>
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    onSetApprovalMode?.('ask_first')
                    setDropdownOpen(false)
                  }}
                  className={`w-full px-3 py-1.5 text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-700 ${
                    approvalMode === 'ask_first'
                      ? 'font-medium text-neutral-900 dark:text-neutral-100'
                      : 'text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  Ask First
                </button>
              </div>
            ) : null}
          </div> : null}
        </div>
        {approvalDetails ? <div className="mt-2 space-y-2 text-neutral-700 dark:text-neutral-200">
          <p className="whitespace-pre-wrap break-words">{approvalDetails.summary}</p>
          {approvalDetails.description && <p className="text-neutral-500 dark:text-neutral-400">{approvalDetails.description}</p>}
          {approvalDetails.arguments && Object.keys(approvalDetails.arguments).length > 0 && <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-neutral-50 p-2 text-[11px] dark:bg-neutral-800" aria-label="MCP tool arguments">{JSON.stringify(approvalDetails.arguments, null, 2)}</pre>}
          {rememberApproval && <button type="button" disabled={approvalPending || !onApprove} onClick={rememberApproval.onApprove} className="text-xs underline disabled:opacity-50">{rememberApproval.label}</button>}
          {approvalError && <p role="alert" className="text-red-600 dark:text-red-400">{approvalError}</p>}
        </div> : null}
      </div>
    </div>
  )
}

export function McpToolPresentation({
  status,
  displayName,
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
  approvalDetails,
  approvalPending,
  approvalError,
  rememberApproval,
}: McpToolPresentationProps) {
  if (status === 'pending') {
    return (
      <PendingMcpApprovalCard
        displayName={displayName}
        argsKeys={argsKeys}
        approvalMode={approvalMode}
        onApprove={onApprove}
        onSkip={onSkip}
        onApproveAll={onApproveAll}
        onSetApprovalMode={onSetApprovalMode}
        approvalDetails={approvalDetails}
        approvalPending={approvalPending}
        approvalError={approvalError}
        rememberApproval={rememberApproval}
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
