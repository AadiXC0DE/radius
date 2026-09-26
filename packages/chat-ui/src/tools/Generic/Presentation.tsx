import * as React from 'react'
import { AlertCircle, Check, CheckCircle2, ChevronDown, CircleX, Copy, LoaderCircle, Wrench } from 'lucide-react'

import { Button } from '@inspector/ui'

import { CappedPre } from '../CappedPre'

export interface GenericToolSummary {
  label: string
  detail?: string
  success?: boolean
}

export interface GenericToolPresentationProps {
  label?: string
  status: 'active' | 'cancelled' | 'idle'
  summary?: GenericToolSummary | null
  hasError?: boolean
  jsonString: string
  canCopy?: boolean
  onCopy?: () => void | Promise<void>
  copied?: boolean
  shimmerStyle?: React.CSSProperties
  activeLabel?: string
  leading?: React.ReactNode
}

export function extractGenericToolSummary(payload: any): GenericToolSummary | null {
  if (!payload) return null

  const args = payload.args ?? {}
  const result = payload.result ?? {}
  const success = result.success
  const error = result.error

  if (error) {
    return {
      label: 'Failed',
      detail: error.message ?? 'Operation failed',
      success: false,
    }
  }

  if (success) {
    if (success.message) {
      return { label: success.message, success: true }
    }

    if (success.result) {
      const resultStr = typeof success.result === 'string' ? success.result : JSON.stringify(success.result)
      return {
        label: 'Completed',
        detail: resultStr.length > 100 ? `${resultStr.substring(0, 100)}...` : resultStr,
        success: true,
      }
    }

    if (success.content) {
      return { label: 'Completed', detail: 'See details', success: true }
    }
  }

  const argKeys = Object.keys(args)
  if (argKeys.length > 0) {
    const firstArg = args[argKeys[0]]
    const argStr = typeof firstArg === 'string' ? firstArg : JSON.stringify(firstArg)
    return {
      label: argKeys[0],
      detail: argStr.length > 50 ? `${argStr.substring(0, 50)}...` : argStr,
    }
  }

  return null
}

export function GenericToolPresentation({
  label,
  status,
  summary,
  hasError = false,
  jsonString,
  canCopy = false,
  onCopy,
  copied = false,
  shimmerStyle,
  activeLabel,
  leading,
}: GenericToolPresentationProps) {
  const [expanded, setExpanded] = React.useState(false)

  if (status === 'active') {
    return (
      <div className="flex items-center gap-2 text-xs text-(--browser-chrome-icon)">
        {leading ?? <LoaderCircle className="size-4 shrink-0 animate-spin text-(--chat-browser-accent)" />}
        <span className="font-medium" style={shimmerStyle}>
          {activeLabel ?? label ?? 'Running tool'}
        </span>
      </div>
    )
  }

  return (
    <div
      className={`overflow-hidden rounded-lg border text-xs ${
        hasError
          ? 'border-red-200 bg-(--chat-surface-elevated)'
          : 'border-(--chat-surface-border) bg-(--chat-surface-elevated)'
      }`}
    >
      <header
        className={`flex cursor-pointer select-none items-center justify-between gap-2 px-3 py-2 ${
          hasError ? 'bg-red-50 dark:bg-red-900/20' : 'bg-(--chat-surface-muted)'
        }`}
        onClick={() => setExpanded(!expanded)}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {leading ?? (hasError ? (
            <AlertCircle className="size-4 shrink-0 text-red-500 dark:text-red-400" />
          ) : status === 'cancelled' ? (
            <CircleX className="size-4 shrink-0 text-(--browser-chrome-icon)" />
          ) : summary?.success ? (
            <CheckCircle2 className="size-4 shrink-0 text-emerald-500 dark:text-emerald-400" />
          ) : (
            <Wrench className="size-4 shrink-0 text-(--chat-browser-accent)" />
          ))}

          <span className={`font-medium ${hasError ? 'text-red-600 dark:text-red-400' : 'text-(--chat-message-text)'}`}>
            {label || 'Tool'}
          </span>

          {summary?.detail ? (
            <span className="truncate text-(--browser-chrome-icon)">{summary.detail}</span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={(event) => {
              event.stopPropagation()
              void onCopy?.()
            }}
            disabled={!canCopy}
            className="h-6 gap-1 px-2"
            aria-label="Copy tool data"
          >
            {copied ? (
              <>
                <Check className="size-3" />
                <span className="text-[9px]">Copied</span>
              </>
            ) : (
              <>
                <Copy className="size-3" />
                <span className="text-[9px]">Copy</span>
              </>
            )}
          </Button>

          <ChevronDown className={`size-4 text-(--browser-chrome-icon) transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </div>
      </header>

      {expanded ? (
        <div className="border-t border-(--chat-surface-border)">
          <CappedPre
            text={jsonString}
            className="max-h-64 overflow-auto break-words whitespace-pre-wrap bg-(--chat-canvas) p-3 font-mono text-[0.7rem] text-(--chat-message-text)"
          />
        </div>
      ) : null}
    </div>
  )
}
