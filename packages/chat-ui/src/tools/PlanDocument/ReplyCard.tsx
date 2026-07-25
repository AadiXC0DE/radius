import * as React from 'react'
import { CornerDownLeft, Pencil } from 'lucide-react'

import type { AgentPlanAction, AgentPlanProposal } from '@inspector/chat-core'

import { useToolHostContext } from '../ToolHostContext'

export interface PlanReplyCardProps {
  markdown: string
  proposal: AgentPlanProposal
}

interface PlanReplyCardContentProps extends PlanReplyCardProps {
  planIdentity: string
}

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
  if (tagName === 'textarea' || tagName === 'input' || tagName === 'select' || tagName === 'button') return true
  return target.closest('[contenteditable="true"], [contenteditable="plaintext-only"]') !== null
}

function firstSelectedAction(proposal: AgentPlanProposal): AgentPlanAction | undefined {
  return proposal.actions.find((action) => action.primary)
    ?? proposal.actions.find((action) => action.intent !== 'dismiss')
    ?? proposal.actions[0]
}

const PlanReplyCardContent: React.FC<PlanReplyCardContentProps> = ({ markdown, proposal, planIdentity }) => {
  const { onPlanReply } = useToolHostContext()
  const defaultAction = firstSelectedAction(proposal)
  const [selectedActionId, setSelectedActionId] = React.useState(defaultAction?.id ?? '')
  const [guidance, setGuidance] = React.useState('')
  const [editing, setEditing] = React.useState(false)
  const [editedMarkdown, setEditedMarkdown] = React.useState(markdown)
  const [submission, setSubmission] = React.useState<SubmissionState | null>(null)
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null)
  const submittedPlanIdentityRef = React.useRef<string | null>(null)

  const currentSubmission = submission?.planIdentity === planIdentity ? submission : null
  const pending = currentSubmission?.phase === 'pending'
  const submitted = currentSubmission !== null
  const selectedAction = proposal.actions.find((action) => action.id === selectedActionId) ?? defaultAction
  const trimmedGuidance = guidance.trim()
  const disabled = pending || submitted || onPlanReply == null
  const submitDisabled = disabled || !selectedAction || (selectedAction.requiresGuidance === true && !trimmedGuidance)
  const markdownChanged = editedMarkdown.trim() !== markdown.trim()

  const submitPlanReply = React.useCallback(async (action: AgentPlanAction | undefined = selectedAction) => {
    if (!action || !onPlanReply || submittedPlanIdentityRef.current === planIdentity) return
    if (action.requiresGuidance && !trimmedGuidance) return
    submittedPlanIdentityRef.current = planIdentity
    setSubmission({ planIdentity, phase: 'pending' })
    setErrorMessage(null)
    try {
      await onPlanReply({
        proposal,
        actionId: action.id,
        markdown,
        ...(action.requiresGuidance ? { guidance: trimmedGuidance } : {}),
        ...(markdownChanged ? { editedMarkdown: editedMarkdown.trim() } : {}),
      })
      if (submittedPlanIdentityRef.current === planIdentity) {
        setSubmission({ planIdentity, phase: 'submitted' })
      }
    } catch (error) {
      if (submittedPlanIdentityRef.current === planIdentity) {
        submittedPlanIdentityRef.current = null
        setSubmission(null)
        setErrorMessage(error instanceof Error ? error.message : String(error))
      }
    }
  }, [editedMarkdown, markdown, markdownChanged, onPlanReply, planIdentity, proposal, selectedAction, trimmedGuidance])

  const captureCardElement = React.useCallback((node: HTMLDivElement | null) => {
    if (!node) return
    const activeElement = document.activeElement
    if (activeElement === null || activeElement === document.body || activeElement === document.documentElement) node.focus()
  }, [])

  const handleGuidanceKeyDown = React.useCallback((
    event: React.KeyboardEvent<HTMLTextAreaElement>,
    action: AgentPlanAction,
  ) => {
    event.stopPropagation()
    if (event.key !== 'Enter' || event.shiftKey) return
    event.preventDefault()
    void submitPlanReply(action)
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
      || submitDisabled
    ) return
    event.preventDefault()
    void submitPlanReply()
  }, [submitDisabled, submitPlanReply])

  const numberedActions = proposal.actions.filter((action) => action.intent !== 'dismiss')
  const dismissAction = proposal.actions.find((action) => action.intent === 'dismiss')

  return (
    <div
      ref={captureCardElement}
      className="w-full overflow-hidden rounded-[1.35rem] border border-neutral-200 bg-white px-3.5 pb-3.5 pt-3 text-sm shadow-[0_1px_10px_rgba(15,23,42,0.08)] dark:border-neutral-800 dark:bg-neutral-950"
      data-plan-reply-card=""
      tabIndex={-1}
      onKeyDown={handleCardKeyDown}
    >
      <div className="flex items-center gap-2 px-2 pb-2">
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-medium leading-6 text-neutral-950 dark:text-neutral-50">
            {proposal.interaction === 'blocking-current-turn' ? 'Approve this plan to continue?' : 'What should happen next?'}
          </div>
          <div className="text-xs text-neutral-400">
            {proposal.interaction === 'blocking-current-turn'
              ? 'The current agent turn is paused.'
              : 'Your choice starts a follow-up turn.'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setEditing((value) => !value)}
          disabled={disabled}
          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-60 dark:hover:bg-neutral-900 dark:hover:text-neutral-100"
        >
          <Pencil className="size-3" />
          {editing ? 'Done editing' : 'Edit plan'}
        </button>
      </div>

      {editing ? (
        <textarea
          aria-label="Edit proposed plan"
          value={editedMarkdown}
          onChange={(event) => setEditedMarkdown(event.currentTarget.value)}
          disabled={disabled}
          rows={10}
          className="mb-3 w-full resize-y rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 font-mono text-xs leading-5 text-neutral-900 outline-none focus:border-neutral-400 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100"
        />
      ) : null}

      {errorMessage ? (
        <div className="mb-2 rounded-lg bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {errorMessage}
        </div>
      ) : null}

      <div className="space-y-1">
        {numberedActions.map((action, index) => {
          const selected = action.id === selectedAction?.id
          if (action.requiresGuidance) {
            return (
              <label
                key={action.id}
                className={`group flex min-h-9 items-start gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition-colors ${optionToneClass(selected)} ${optionInteractionClass(disabled, 'cursor-text')}`}
              >
                <span className={`mt-0.5 w-4 shrink-0 text-[15px] tabular-nums ${optionNumberClass(selected)}`}>
                  {index + 1}.
                </span>
                <textarea
                  aria-label={action.label}
                  value={guidance}
                  onFocus={() => setSelectedActionId(action.id)}
                  onChange={(event) => {
                    setGuidance(event.currentTarget.value)
                    setSelectedActionId(action.id)
                  }}
                  onKeyDown={(event) => handleGuidanceKeyDown(event, action)}
                  disabled={disabled}
                  rows={1}
                  placeholder={`${action.label} — tell the agent what to change`}
                  className="min-h-6 w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[14px] leading-6 text-neutral-900 outline-none placeholder:text-neutral-400 disabled:cursor-not-allowed dark:text-neutral-100 dark:placeholder:text-neutral-600"
                />
              </label>
            )
          }
          return (
            <button
              key={action.id}
              type="button"
              onClick={() => {
                setSelectedActionId(action.id)
                void submitPlanReply(action)
              }}
              disabled={disabled}
              className={`group flex min-h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-left transition-colors ${optionToneClass(selected)} ${optionInteractionClass(disabled, 'cursor-pointer')}`}
            >
              <span className={`w-4 shrink-0 text-[15px] tabular-nums ${optionNumberClass(selected)}`}>
                {index + 1}.
              </span>
              <span className="min-w-0 flex-1 truncate text-[14px]">{action.label}</span>
            </button>
          )
        })}
      </div>

      <div className="mt-3 flex items-center justify-end gap-3">
        {dismissAction ? (
          <button
            type="button"
            onClick={() => void submitPlanReply(dismissAction)}
            disabled={disabled}
            className="rounded-full px-2 py-1 text-sm text-neutral-500 transition-colors hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-60 dark:text-neutral-400 dark:hover:text-neutral-100"
          >
            {dismissAction.label}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void submitPlanReply()}
          disabled={submitDisabled}
          className="inline-flex h-9 items-center gap-2 rounded-full bg-neutral-950 px-3.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-neutral-100 dark:text-neutral-950 dark:hover:bg-neutral-200"
        >
          <span>{pending ? 'Submitting...' : selectedAction?.label ?? 'Submit'}</span>
          <CornerDownLeft className="size-3.5 opacity-70" />
        </button>
      </div>
    </div>
  )
}

export const PlanReplyCard: React.FC<PlanReplyCardProps> = ({ markdown, proposal }) => {
  const planIdentity = JSON.stringify([proposal.proposalId, markdown])
  return (
    <PlanReplyCardContent
      key={planIdentity}
      markdown={markdown}
      proposal={proposal}
      planIdentity={planIdentity}
    />
  )
}
