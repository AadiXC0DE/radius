import * as React from 'react'
import { CornerDownLeft } from 'lucide-react'

import { useToolHostContext } from '../ToolHostContext'

export interface PlanReplyCardProps {
  markdown: string
  runId?: string
  callId?: string
  planKey?: string
}

type PlanDecision = 'execute' | 'revise'
type SubmissionState = {
  planIdentity: string
  phase: 'pending' | 'submitted'
}

function optionToneClass(isSelected: boolean): string {
  return isSelected
    ? 'bg-neutral-100 text-neutral-950 dark:bg-neutral-800 dark:text-neutral-50'
    : 'text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900 dark:text-neutral-500 dark:hover:bg-neutral-900 dark:hover:text-neutral-100'
}

function optionInteractionClass(disabled: boolean, enabledCursorClass: string): string {
  return disabled ? 'cursor-not-allowed opacity-60' : enabledCursorClass
}

function optionNumberClass(isSelected: boolean): string {
  return isSelected ? 'text-neutral-400 dark:text-neutral-500' : 'text-neutral-300 dark:text-neutral-600'
}

function shouldIgnoreGlobalEnterTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false

  const tagName = target.tagName.toLowerCase()
  if (tagName === 'textarea' || tagName === 'input' || tagName === 'select' || tagName === 'button') {
    return true
  }

  return target.closest('[contenteditable="true"], [contenteditable="plaintext-only"]') !== null
}

function buildPlanReplyIdentity({
  markdown,
  runId,
  callId,
  planKey,
}: PlanReplyCardProps): string {
  return JSON.stringify([planKey ?? null, callId ?? null, runId ?? null, markdown])
}

export const PlanReplyCard: React.FC<PlanReplyCardProps> = ({
  markdown,
  runId,
  callId,
  planKey,
}) => {
  const { onPlanDismiss, onPlanReply } = useToolHostContext()
  const [selected, setSelected] = React.useState<PlanDecision>('execute')
  const [guidance, setGuidance] = React.useState('')
  const [submission, setSubmission] = React.useState<SubmissionState | null>(null)
  const submittedPlanIdentityRef = React.useRef<string | null>(null)

  const planIdentity = buildPlanReplyIdentity({ markdown, runId, callId, planKey })
  const currentSubmission = submission?.planIdentity === planIdentity ? submission : null
  const pending = currentSubmission?.phase === 'pending'
  const submitted = currentSubmission !== null
  const trimmedGuidance = guidance.trim()
  const disabled = pending || submitted || onPlanReply == null
  const reviseDisabled = disabled || (selected === 'revise' && !trimmedGuidance)
  const submitDisabled = selected === 'revise' ? reviseDisabled : disabled

  const dismissPlan = React.useCallback(() => {
    onPlanDismiss?.({ runId, callId, planKey })
  }, [callId, onPlanDismiss, planKey, runId])

  const submitPlanReply = React.useCallback(async (action: PlanDecision = selected) => {
    if (!onPlanReply || submittedPlanIdentityRef.current === planIdentity) return
    if (action === 'revise' && !trimmedGuidance) return
    submittedPlanIdentityRef.current = planIdentity
    setSubmission({ planIdentity, phase: 'pending' })
    try {
      await onPlanReply({
        action,
        markdown,
        runId,
        callId,
        planKey,
        ...(action === 'revise' ? { guidance: trimmedGuidance } : {}),
      })
      if (submittedPlanIdentityRef.current === planIdentity) {
        setSubmission({ planIdentity, phase: 'submitted' })
      }
    } catch (error) {
      if (submittedPlanIdentityRef.current === planIdentity) {
        submittedPlanIdentityRef.current = null
        setSubmission(null)
      }
      throw error
    }
  }, [callId, markdown, onPlanReply, planIdentity, planKey, runId, selected, trimmedGuidance])

  const captureCardElement = React.useCallback((node: HTMLDivElement | null) => {
    if (!node) return
    const activeElement = document.activeElement
    if (
      activeElement === null
      || activeElement === document.body
      || activeElement === document.documentElement
    ) {
      node.focus()
    }
  }, [])

  const handleGuidanceKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation()
    if (event.key !== 'Enter' || event.shiftKey) return
    event.preventDefault()
    void submitPlanReply('revise')
  }, [submitPlanReply])

  const handleCardKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      event.key !== 'Enter'
      || event.shiftKey
      || event.metaKey
      || event.ctrlKey
      || event.altKey
      || event.repeat
      || shouldIgnoreGlobalEnterTarget(event.target)
    ) {
      return
    }

    if (submitDisabled) return
    event.preventDefault()
    void submitPlanReply()
  }, [submitDisabled, submitPlanReply])

  const actionButtons = (
    <div className="ml-auto flex shrink-0 items-center gap-3">
      <button
        type="button"
        onClick={dismissPlan}
        className="rounded-full px-2 py-1 text-sm text-neutral-500 transition-colors hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-60 dark:text-neutral-400 dark:hover:text-neutral-100"
      >
        Dismiss
      </button>
      <button
        type="button"
        onClick={() => void submitPlanReply()}
        disabled={submitDisabled}
        className="inline-flex h-9 items-center gap-2 rounded-full bg-neutral-950 px-3.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-neutral-100 dark:text-neutral-950 dark:hover:bg-neutral-200"
      >
        <span>{pending ? 'Submitting...' : 'Submit'}</span>
        <CornerDownLeft className="size-3.5 opacity-70" />
      </button>
    </div>
  )

  return (
    <div
      ref={captureCardElement}
      className="w-full overflow-hidden rounded-[1.35rem] border border-neutral-200 bg-white px-3.5 pb-3.5 pt-3 text-sm shadow-[0_1px_10px_rgba(15,23,42,0.08)] dark:border-neutral-800 dark:bg-neutral-950"
      data-plan-reply-card=""
      tabIndex={-1}
      onKeyDown={handleCardKeyDown}
    >
      <div className="px-2 pb-2">
        <div className="text-[15px] font-medium leading-6 text-neutral-950 dark:text-neutral-50">
          Implement this plan?
        </div>
      </div>

      <div className="space-y-1">
        <button
          type="button"
          onClick={() => {
            setSelected('execute')
            void submitPlanReply('execute')
          }}
          disabled={disabled}
          className={`group flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-xl px-2.5 text-left transition-colors ${optionToneClass(selected === 'execute')} ${optionInteractionClass(disabled, 'cursor-pointer')}`}
        >
          <span
            className={`w-4 shrink-0 text-[15px] tabular-nums ${optionNumberClass(selected === 'execute')}`}
          >
            1.
          </span>
          <span className="min-w-0 flex-1 truncate text-[14px]">
            Yes, implement this plan
          </span>
        </button>

        <div className="flex min-h-9 flex-wrap items-end gap-x-6 gap-y-2 sm:flex-nowrap">
          <label
            className={`group flex min-h-9 min-w-[14rem] flex-1 items-start gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition-colors ${optionToneClass(selected === 'revise')} ${optionInteractionClass(disabled, 'cursor-text')}`}
          >
            <span
              className={`mt-0.5 w-4 shrink-0 text-[15px] tabular-nums ${optionNumberClass(selected === 'revise')}`}
            >
              2.
            </span>
            <textarea
              aria-label="No, and tell the agent what to do differently"
              value={guidance}
              onFocus={() => setSelected('revise')}
              onChange={(event) => {
                setGuidance(event.currentTarget.value)
                setSelected('revise')
              }}
              onKeyDown={handleGuidanceKeyDown}
              disabled={disabled}
              rows={1}
              placeholder="No, and tell the agent what to do differently"
              className="min-h-6 w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[14px] leading-6 text-neutral-900 outline-none placeholder:text-neutral-400 disabled:cursor-not-allowed dark:text-neutral-100 dark:placeholder:text-neutral-600"
            />
          </label>
          {actionButtons}
        </div>
      </div>
    </div>
  )
}
