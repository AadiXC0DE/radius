/**
 * Permission approval card for tool calls held back by an agent's
 * permission gate.
 *
 * Renders ahead of the regular ToolEventRenderer routing whenever a
 * `ToolItem` carries a `permissionRequest`. Buttons relay the user's
 * choice through `useToolHostContext().onPermissionReply`; the runner
 * receives the reply over IPC and dispels the card by emitting the
 * next tool_call lifecycle event.
 */

import * as React from 'react'
import { CornerDownLeft } from 'lucide-react'

import type { AgentPermissionDecisionId, ToolItem } from '@inspector/chat-core'

import { useToolHostContext } from './ToolHostContext'

export interface PermissionApprovalCardProps {
  item: ToolItem
}

export function providerDisplayName(provider: string): string {
  if (provider === 'claude-code') return 'Claude'
  if (provider === 'opencode') return 'OpenCode'
  if (provider === 'codex') return 'Codex'
  return 'the agent'
}

function providerSupportsDenyGuidance(provider: string): boolean {
  return provider === 'claude-code'
}

function optionLabel(
  id: AgentPermissionDecisionId,
  fallback: string,
  provider: string,
  command: string | undefined,
  supportsDenyGuidance: boolean,
): string {
  if (id === 'allow_once') return 'Yes'
  if (id === 'allow_always') {
    const prefix = command ? `commands that start with ${command}` : 'similar requests'
    return `Yes, and don't ask again for ${prefix}`
  }
  if (id === 'deny') {
    return supportsDenyGuidance
      ? `No, and tell ${providerDisplayName(provider)} what to do differently`
      : 'No'
  }
  return fallback
}

function extractCodeSpans(text: string | undefined): string[] {
  if (!text) return []
  return Array.from(text.matchAll(/`([^`]+)`/g))
    .map((match) => match[1]?.trim())
    .filter((value): value is string => Boolean(value))
}

function looksLikePath(value: string): boolean {
  return value.startsWith('/') || value.startsWith('~/') || /^\w:[\\/]/.test(value)
}

function deriveCommandPreview(args: {
  command?: string
  summary: string
  reason?: string
}): string | undefined {
  if (args.command) return args.command

  const codeSpans = [
    ...extractCodeSpans(args.reason),
    ...extractCodeSpans(args.summary),
  ]
  const commandSpan = codeSpans.find((span) => span.includes(' ') || !looksLikePath(span))
  const pathSpan = codeSpans.find(looksLikePath)
  if (commandSpan && pathSpan && !commandSpan.includes(' ') && commandSpan !== pathSpan) {
    return `${commandSpan} ${pathSpan}`
  }
  return commandSpan ?? pathSpan
}

function previewText(args: {
  command?: string
  cwd?: string
  files: string[]
  summary: string
}): string {
  if (args.command) return args.command
  if (args.files.length === 1) return args.files[0]
  if (args.files.length > 1) return args.files.join(', ')
  if (args.cwd) return args.cwd
  return args.summary
}

function targetIsGuidanceInput(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-permission-guidance-input=""]') != null
}

export const PermissionApprovalCard: React.FC<PermissionApprovalCardProps> = ({ item }) => {
  const { onPermissionReply } = useToolHostContext()
  const request = item.permissionRequest
  const defaultDecision = request?.decisions[0]?.id ?? 'allow_once'
  // Local state intentionally has no reset-on-prop-change effect.
  // Callers that surface a fresh prompt (e.g. `chat-surface.tsx`'s
  // anchored permission slot) should pass `key={permissionRequest.permissionId}`
  // so React unmounts and remounts the card; the `useState` initializers
  // below then pick up the new defaultDecision without an effect having
  // to mirror prop into state.
  const [selected, setSelected] = React.useState<AgentPermissionDecisionId>(defaultDecision)
  const [guidance, setGuidance] = React.useState('')
  const [pending, setPending] = React.useState(false)
  const [submitError, setSubmitError] = React.useState<string | null>(null)
  const guidanceTextareaRef = React.useRef<HTMLTextAreaElement | null>(null)
  const selectedRef = React.useRef(selected)
  selectedRef.current = selected
  const decisionIds = React.useMemo(
    () => request?.decisions.map((decision) => decision.id) ?? [],
    [request],
  )
  const decisionIdsRef = React.useRef(decisionIds)
  decisionIdsRef.current = decisionIds

  const disabled = pending || onPermissionReply == null
  const submit = React.useCallback((
    decision: AgentPermissionDecisionId = selectedRef.current,
    options: { allowEmptyGuidance?: boolean } = {},
  ) => {
    if (!request || pending) return
    const supportsDenyGuidance = providerSupportsDenyGuidance(request.provider)
    const trimmedGuidance = guidance.trim()
    if (
      decision === 'deny' &&
      supportsDenyGuidance &&
      !trimmedGuidance &&
      options.allowEmptyGuidance !== true
    ) {
      guidanceTextareaRef.current?.focus()
      return
    }
    setPending(true)
    setSubmitError(null)
    const reply = onPermissionReply?.({
      permissionId: request.permissionId,
      requestId: request.requestId,
      decision,
      guidance: decision === 'deny' && supportsDenyGuidance
        ? trimmedGuidance || undefined
        : undefined,
    })
    void Promise.resolve(reply).then((response) => {
      if (response?.ok === false) {
        setPending(false)
        setSubmitError(response.error)
      }
    }).catch((error) => {
      setPending(false)
      setSubmitError(error instanceof Error ? error.message : 'Failed to send your response. Please try again.')
    })
  }, [guidance, onPermissionReply, pending, request])
  const submitRef = React.useRef(submit)
  submitRef.current = submit
  const permissionId = request?.permissionId

  React.useEffect(() => {
    if (!permissionId || disabled) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return
      }

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (targetIsGuidanceInput(event.target)) return
        const nextDecisionIds = decisionIdsRef.current
        if (!nextDecisionIds.length) return
        event.preventDefault()
        event.stopPropagation()
        const offset = event.key === 'ArrowDown' ? 1 : -1
        setSelected((current) => {
          const currentIndex = nextDecisionIds.indexOf(current)
          const baseIndex = currentIndex === -1 ? 0 : currentIndex
          const nextIndex = (baseIndex + offset + nextDecisionIds.length) % nextDecisionIds.length
          const nextDecision = nextDecisionIds[nextIndex]
          selectedRef.current = nextDecision
          return nextDecision
        })
        return
      }

      if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        submitRef.current()
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [disabled, permissionId])

  if (!request) return null

  const details = request.details ?? {}
  const command = details.command?.trim()
  const cwd = details.cwd?.trim()
  const reason = details.reason?.trim()
  const files = details.files ?? []
  const commandPreview = deriveCommandPreview({
    command,
    summary: request.summary,
    reason,
  })
  const preview = previewText({
    command: commandPreview,
    cwd,
    files,
    summary: request.summary,
  })
  const supportsDenyGuidance = providerSupportsDenyGuidance(request.provider)
  const denyOption = request.decisions.find((decision) => decision.id === 'deny') ?? null
  const shouldRenderDenyGuidance = Boolean(denyOption && supportsDenyGuidance)
  const denyDecision =
    denyOption?.id
    ?? request.decisions[request.decisions.length - 1]?.id
    ?? selected
  const buttonDecisions = shouldRenderDenyGuidance && denyOption
    ? request.decisions.filter((decision) => decision.id !== denyOption.id)
    : request.decisions
  const denyNumber = denyOption
    ? request.decisions.findIndex((decision) => decision.id === denyOption.id) + 1
    : 0
  const providerName = providerDisplayName(request.provider)
  const lastButtonDecisionId = buttonDecisions[buttonDecisions.length - 1]?.id
  const selectedRequiresGuidance =
    shouldRenderDenyGuidance &&
    selected === denyOption?.id &&
    guidance.trim().length === 0
  const submitLabel = selectedRequiresGuidance ? 'Add note' : pending ? 'Submitting…' : 'Submit'

  const actionButtons = (
    <div className="ml-auto flex items-center gap-2">
      <button
        type="button"
        onClick={() => submit(denyDecision, { allowEmptyGuidance: true })}
        disabled={disabled}
        className="rounded-full px-2 py-1 text-sm text-neutral-500 transition-colors hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-60 dark:text-neutral-400 dark:hover:text-neutral-100"
      >
        Skip
      </button>
      <button
        type="button"
        onClick={() => submit()}
        disabled={disabled}
        aria-disabled={selectedRequiresGuidance || undefined}
        title={selectedRequiresGuidance ? `Enter guidance to tell ${providerName} what to do differently` : undefined}
        className={`inline-flex h-9 items-center gap-2 rounded-full bg-[var(--chat-input-send-bg)] px-3.5 text-sm font-medium text-[var(--chat-input-send-fg)] shadow-sm transition-colors hover:bg-[var(--chat-input-send-bg-hover)] disabled:cursor-not-allowed disabled:opacity-60 ${
          selectedRequiresGuidance ? 'opacity-70' : ''
        }`}
      >
        <span>{submitLabel}</span>
        <CornerDownLeft className="size-3.5 opacity-70" />
      </button>
    </div>
  )

  return (
    <div
      className="my-2 overflow-hidden rounded-[1.35rem] border border-neutral-200 bg-white px-3 pb-3 pt-3 text-sm shadow-[0_1px_10px_rgba(15,23,42,0.08)] dark:border-neutral-800 dark:bg-neutral-950"
      data-permission-approval-card=""
      data-provider={request.provider}
    >
      <div className="px-2 pb-2">
        <div className="text-[15px] font-medium leading-6 text-neutral-950 dark:text-neutral-50">
          {request.summary}
        </div>
        {preview ? (
          <div className="mt-3 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[13px] text-neutral-400 dark:text-neutral-500">
            {preview}
          </div>
        ) : null}
      </div>

      <div className="space-y-0.5">
        {buttonDecisions.map((option) => {
          const isSelected = option.id === selected
          const optionNumber = request.decisions.findIndex((decision) => decision.id === option.id) + 1
          const hasInlineActions = !shouldRenderDenyGuidance && option.id === lastButtonDecisionId
          const optionButton = (
            <button
              key={option.id}
              type="button"
              onClick={() => submit(option.id)}
              disabled={disabled}
              title={option.description}
              className={`group flex min-h-9 min-w-0 items-center gap-2.5 rounded-xl px-2.5 text-left transition-colors ${
                hasInlineActions ? 'flex-1' : 'w-full'
              } ${
                isSelected
                  ? 'bg-neutral-100 text-neutral-950 dark:bg-neutral-800 dark:text-neutral-50'
                  : 'text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900 dark:text-neutral-500 dark:hover:bg-neutral-900 dark:hover:text-neutral-100'
              } ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
            >
              <span
                className={`w-4 shrink-0 text-[15px] tabular-nums ${
                  isSelected ? 'text-neutral-400 dark:text-neutral-500' : 'text-neutral-300 dark:text-neutral-600'
                }`}
              >
                {optionNumber}.
              </span>
              <span className="min-w-0 flex-1 truncate text-[14px]">
                {optionLabel(
                  option.id,
                  option.label,
                  request.provider,
                  commandPreview,
                  supportsDenyGuidance,
                )}
              </span>
            </button>
          )
          if (hasInlineActions) {
            return (
              <div key={option.id} className="flex min-h-9 items-center gap-2">
                {optionButton}
                {actionButtons}
              </div>
            )
          }
          return (
            optionButton
          )
        })}
        {shouldRenderDenyGuidance && denyOption ? (
          <div className="flex min-h-9 flex-wrap items-end gap-2 sm:flex-nowrap">
            <label
              title={denyOption.description}
              className={`group flex min-h-9 min-w-[14rem] flex-1 items-start gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                denyOption.id === selected
                  ? 'bg-neutral-100 text-neutral-950 dark:bg-neutral-800 dark:text-neutral-50'
                  : 'text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900 dark:text-neutral-500 dark:hover:bg-neutral-900 dark:hover:text-neutral-100'
              } ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-text'}`}
            >
              <span
                className={`mt-0.5 w-4 shrink-0 text-[15px] tabular-nums ${
                  denyOption.id === selected
                    ? 'text-neutral-400 dark:text-neutral-500'
                    : 'text-neutral-300 dark:text-neutral-600'
                }`}
              >
                {denyNumber}.
              </span>
              <textarea
                ref={guidanceTextareaRef}
                aria-label={`Tell ${providerName} what to do differently`}
                value={guidance}
                onFocus={() => setSelected(denyOption.id)}
                onChange={(event) => {
                  setGuidance(event.target.value)
                  setSelected(denyOption.id)
                }}
                disabled={disabled}
                rows={1}
                placeholder={`Tell ${providerName} what to do differently`}
                data-permission-guidance-input=""
                className="min-h-6 w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[14px] leading-6 text-neutral-900 outline-none placeholder:text-neutral-400 disabled:cursor-not-allowed dark:text-neutral-100 dark:placeholder:text-neutral-600"
              />
            </label>
            {actionButtons}
          </div>
        ) : null}
      </div>
      {submitError ? (
        <p role="alert" className="px-2 pt-2 text-sm text-red-600 dark:text-red-400">
          {submitError}
        </p>
      ) : null}
    </div>
  )
}
