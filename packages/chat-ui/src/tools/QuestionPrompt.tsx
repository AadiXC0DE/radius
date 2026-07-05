/**
 * Question card for agent question prompts (`AgentPermissionRequest`
 * with `kind: 'question'`, e.g. Claude Code's AskUserQuestion tool).
 *
 * Renders in the same slots as `PermissionApprovalCard` whenever the
 * pending request carries questions. The user answers each question by
 * picking a provider-supplied option or typing a free-text "Other"
 * answer, then submits all answers at once (`allow_once` + `answers`
 * keyed by exact question text, multi-select joined with `', '`).
 * A "chat about it" textarea resolves the prompt as `deny` with the
 * typed message as guidance, so the agent responds conversationally.
 *
 * Like the approval card, local state deliberately has no
 * reset-on-prop-change effects: hosts pass `key={permissionId}` so a
 * fresh prompt remounts the card.
 */

import * as React from 'react'
import { Check, CornerDownLeft } from 'lucide-react'

import type { AgentQuestion, ToolItem } from '@inspector/chat-core'

import { providerDisplayName } from './PermissionApproval'
import { useToolHostContext } from './ToolHostContext'

export interface QuestionPromptCardProps {
  item: ToolItem
}

/** Per-question draft: chosen option labels plus optional free text. */
interface QuestionDraft {
  chosen: string[]
  other: string
}

const EMPTY_DRAFT: QuestionDraft = { chosen: [], other: '' }

/** The answer string for one question, or null when unanswered. */
function draftAnswer(question: AgentQuestion, draft: QuestionDraft): string | null {
  const parts = [...draft.chosen]
  const other = draft.other.trim()
  if (other) parts.push(other)
  if (parts.length === 0) return null
  if (!question.multiSelect) return parts[parts.length - 1] ?? null
  return parts.join(', ')
}

function targetIsTextInput(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest('[data-permission-guidance-input=""]') != null
}

function targetIsChatInput(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest('[data-question-chat-input=""]') != null
}

export const QuestionPromptCard: React.FC<QuestionPromptCardProps> = ({ item }) => {
  const { onPermissionReply } = useToolHostContext()
  const request = item.permissionRequest
  const questions = React.useMemo<AgentQuestion[]>(
    () => request?.questions ?? [],
    [request],
  )

  const [currentIndex, setCurrentIndex] = React.useState(0)
  const [drafts, setDrafts] = React.useState<Record<number, QuestionDraft>>({})
  // Highlighted row within the current question: option index, or
  // options.length for the "Other" row (the Enter target).
  const [highlight, setHighlight] = React.useState(0)
  const [chatText, setChatText] = React.useState('')
  const [pending, setPending] = React.useState(false)
  const otherTextareaRef = React.useRef<HTMLTextAreaElement | null>(null)

  const disabled = pending || onPermissionReply == null
  const question = questions[currentIndex] ?? null
  const draftFor = (index: number): QuestionDraft => drafts[index] ?? EMPTY_DRAFT
  const answerFor = (index: number): string | null => {
    const entry = questions[index]
    return entry ? draftAnswer(entry, draftFor(index)) : null
  }
  const allAnswered = questions.length > 0
    && questions.every((_, index) => answerFor(index) != null)

  /** Move to the next unanswered question after `fromIndex`, if any. */
  const advanceFrom = React.useCallback((fromIndex: number, nextDrafts: Record<number, QuestionDraft>) => {
    const unanswered = (index: number) => {
      const entry = questions[index]
      return entry != null && draftAnswer(entry, nextDrafts[index] ?? EMPTY_DRAFT) == null
    }
    for (let index = fromIndex + 1; index < questions.length; index += 1) {
      if (unanswered(index)) {
        setCurrentIndex(index)
        setHighlight(0)
        return
      }
    }
    for (let index = 0; index < questions.length; index += 1) {
      if (unanswered(index)) {
        setCurrentIndex(index)
        setHighlight(0)
        return
      }
    }
  }, [questions])

  const chooseOption = React.useCallback((label: string) => {
    if (!question) return
    const draft = drafts[currentIndex] ?? EMPTY_DRAFT
    let next: QuestionDraft
    if (question.multiSelect) {
      const chosen = draft.chosen.includes(label)
        ? draft.chosen.filter((entry) => entry !== label)
        : [...draft.chosen, label]
      next = { ...draft, chosen }
    } else {
      // Single-select: the option replaces any prior pick or free text.
      next = { chosen: [label], other: '' }
    }
    const nextDrafts = { ...drafts, [currentIndex]: next }
    setDrafts(nextDrafts)
    if (!question.multiSelect) advanceFrom(currentIndex, nextDrafts)
  }, [advanceFrom, currentIndex, drafts, question])

  const setOtherText = React.useCallback((value: string) => {
    if (!question) return
    setDrafts((current) => {
      const draft = current[currentIndex] ?? EMPTY_DRAFT
      const next: QuestionDraft = question.multiSelect
        ? { ...draft, other: value }
        // Single-select: typing free text replaces any chosen option.
        : { chosen: [], other: value }
      return { ...current, [currentIndex]: next }
    })
  }, [currentIndex, question])

  const submitAnswers = React.useCallback(() => {
    if (!request || pending) return
    const answers: Record<string, string> = {}
    for (let index = 0; index < questions.length; index += 1) {
      const answer = answerFor(index)
      const entry = questions[index]
      if (!entry || answer == null) return
      answers[entry.question] = answer
    }
    setPending(true)
    onPermissionReply?.({
      permissionId: request.permissionId,
      requestId: request.requestId,
      decision: 'allow_once',
      answers,
    })
  }, [drafts, onPermissionReply, pending, questions, request])

  const submitChat = React.useCallback(() => {
    if (!request || pending) return
    const text = chatText.trim()
    if (!text) return
    setPending(true)
    onPermissionReply?.({
      permissionId: request.permissionId,
      requestId: request.requestId,
      decision: 'deny',
      guidance: text,
    })
  }, [chatText, onPermissionReply, pending, request])

  const skip = React.useCallback(() => {
    if (!request || pending) return
    setPending(true)
    onPermissionReply?.({
      permissionId: request.permissionId,
      requestId: request.requestId,
      decision: 'deny',
    })
  }, [onPermissionReply, pending, request])

  /** Primary submit: chat text wins, then answers, else jump to a gap. */
  const submit = React.useCallback(() => {
    if (chatText.trim()) {
      submitChat()
      return
    }
    if (allAnswered) {
      submitAnswers()
      return
    }
    const firstUnanswered = questions.findIndex((_, index) => answerFor(index) == null)
    if (firstUnanswered !== -1) {
      setCurrentIndex(firstUnanswered)
      setHighlight(0)
    }
  }, [allAnswered, chatText, drafts, questions, submitAnswers, submitChat])

  /** Enter on the highlighted row: pick it (or confirm Other) and advance. */
  const confirmHighlight = React.useCallback(() => {
    if (!question) return
    if (highlight < question.options.length) {
      const option = question.options[highlight]
      if (option) chooseOption(option.label)
      if (question.multiSelect) advanceFrom(currentIndex, drafts)
      return
    }
    // Other row: with text it already counts as the answer; advance.
    if (draftFor(currentIndex).other.trim()) {
      advanceFrom(currentIndex, drafts)
      return
    }
    otherTextareaRef.current?.focus()
  }, [advanceFrom, chooseOption, currentIndex, drafts, highlight, question])

  const handlersRef = React.useRef({ submit, confirmHighlight, submitChat })
  handlersRef.current = { submit, confirmHighlight, submitChat }
  const rowCountRef = React.useRef(0)
  rowCountRef.current = question ? question.options.length + 1 : 0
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
        if (targetIsTextInput(event.target) || targetIsChatInput(event.target)) return
        const rowCount = rowCountRef.current
        if (rowCount === 0) return
        event.preventDefault()
        event.stopPropagation()
        const offset = event.key === 'ArrowDown' ? 1 : -1
        setHighlight((current) => (current + offset + rowCount) % rowCount)
        return
      }

      if (/^[1-9]$/.test(event.key)) {
        if (targetIsTextInput(event.target) || targetIsChatInput(event.target)) return
        const row = Number(event.key) - 1
        if (row >= rowCountRef.current) return
        event.preventDefault()
        event.stopPropagation()
        setHighlight(row)
        return
      }

      if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        if (targetIsChatInput(event.target)) {
          handlersRef.current.submitChat()
          return
        }
        if (targetIsTextInput(event.target)) {
          handlersRef.current.confirmHighlight()
          return
        }
        handlersRef.current.confirmHighlight()
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [disabled, permissionId])

  if (!request || !question) return null

  const providerName = providerDisplayName(request.provider)
  const currentDraft = draftFor(currentIndex)
  const chatArmed = chatText.trim().length > 0
  const submitLabel = pending
    ? 'Submitting…'
    : chatArmed
      ? 'Send'
      : allAnswered
        ? 'Submit'
        : 'Answer'
  const submitBlocked = !chatArmed && !allAnswered

  const actionButtons = (
    <div className="ml-auto flex items-center gap-2">
      <button
        type="button"
        onClick={skip}
        disabled={disabled}
        className="rounded-full px-2 py-1 text-sm text-neutral-500 transition-colors hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-60 dark:text-neutral-400 dark:hover:text-neutral-100"
      >
        Skip
      </button>
      <button
        type="button"
        onClick={submit}
        disabled={disabled}
        aria-disabled={submitBlocked || undefined}
        title={submitBlocked ? 'Answer every question to submit' : undefined}
        className={`inline-flex h-9 items-center gap-2 rounded-full bg-[var(--chat-input-send-bg)] px-3.5 text-sm font-medium text-[var(--chat-input-send-fg)] shadow-sm transition-colors hover:bg-[var(--chat-input-send-bg-hover)] disabled:cursor-not-allowed disabled:opacity-60 ${
          submitBlocked ? 'opacity-70' : ''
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
      data-question-prompt-card=""
      data-provider={request.provider}
    >
      {questions.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1.5 px-2 pb-2">
          {questions.map((entry, index) => {
            const answered = answerFor(index) != null
            const active = index === currentIndex
            return (
              <button
                key={entry.question}
                type="button"
                onClick={() => {
                  setCurrentIndex(index)
                  setHighlight(0)
                }}
                disabled={disabled}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors ${
                  active
                    ? 'border-neutral-300 bg-neutral-100 text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100'
                    : 'border-neutral-200 text-neutral-500 hover:text-neutral-900 dark:border-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-100'
                } ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
              >
                {answered ? <Check className="size-3" /> : null}
                <span>{entry.header}</span>
              </button>
            )
          })}
        </div>
      ) : null}

      <div className="px-2 pb-2">
        <div className="text-[15px] font-medium leading-6 text-neutral-950 dark:text-neutral-50">
          {question.question}
        </div>
        {question.multiSelect ? (
          <div className="mt-1 text-[13px] text-neutral-400 dark:text-neutral-500">
            Select all that apply
          </div>
        ) : null}
      </div>

      <div className="space-y-0.5">
        {question.options.map((option, index) => {
          const isHighlighted = index === highlight
          const isChosen = currentDraft.chosen.includes(option.label)
          return (
            <button
              key={option.label}
              type="button"
              onClick={() => {
                setHighlight(index)
                chooseOption(option.label)
              }}
              disabled={disabled}
              title={option.description}
              className={`group flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-xl px-2.5 text-left transition-colors ${
                isHighlighted || isChosen
                  ? 'bg-neutral-100 text-neutral-950 dark:bg-neutral-800 dark:text-neutral-50'
                  : 'text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900 dark:text-neutral-500 dark:hover:bg-neutral-900 dark:hover:text-neutral-100'
              } ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
            >
              <span
                className={`flex w-4 shrink-0 items-center text-[15px] tabular-nums ${
                  isHighlighted || isChosen
                    ? 'text-neutral-400 dark:text-neutral-500'
                    : 'text-neutral-300 dark:text-neutral-600'
                }`}
              >
                {isChosen ? <Check className="size-3.5" /> : `${index + 1}.`}
              </span>
              <span className="min-w-0 flex-1 truncate text-[14px]">{option.label}</span>
              {option.description ? (
                <span className="hidden min-w-0 flex-1 truncate text-right text-[12px] text-neutral-400 sm:block dark:text-neutral-600">
                  {option.description}
                </span>
              ) : null}
            </button>
          )
        })}

        <label
          className={`group flex min-h-9 w-full min-w-0 items-start gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
            highlight === question.options.length || currentDraft.other.trim()
              ? 'bg-neutral-100 text-neutral-950 dark:bg-neutral-800 dark:text-neutral-50'
              : 'text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900 dark:text-neutral-500 dark:hover:bg-neutral-900 dark:hover:text-neutral-100'
          } ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-text'}`}
        >
          <span
            className={`mt-0.5 flex w-4 shrink-0 items-center text-[15px] tabular-nums ${
              highlight === question.options.length || currentDraft.other.trim()
                ? 'text-neutral-400 dark:text-neutral-500'
                : 'text-neutral-300 dark:text-neutral-600'
            }`}
          >
            {currentDraft.other.trim() ? <Check className="size-3.5" /> : `${question.options.length + 1}.`}
          </span>
          <textarea
            ref={otherTextareaRef}
            aria-label="Other answer"
            value={currentDraft.other}
            onFocus={() => setHighlight(question.options.length)}
            onChange={(event) => {
              setOtherText(event.target.value)
              setHighlight(question.options.length)
            }}
            disabled={disabled}
            rows={1}
            placeholder="Other…"
            data-permission-guidance-input=""
            className="min-h-6 w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[14px] leading-6 text-neutral-900 outline-none placeholder:text-neutral-400 disabled:cursor-not-allowed dark:text-neutral-100 dark:placeholder:text-neutral-600"
          />
        </label>

        <div className="flex min-h-9 flex-wrap items-end gap-2 sm:flex-nowrap">
          <label
            className={`group flex min-h-9 min-w-[14rem] flex-1 items-start gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
              chatArmed
                ? 'bg-neutral-100 text-neutral-950 dark:bg-neutral-800 dark:text-neutral-50'
                : 'text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900 dark:text-neutral-500 dark:hover:bg-neutral-900 dark:hover:text-neutral-100'
            } ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-text'}`}
          >
            <textarea
              aria-label={`Chat with ${providerName} instead`}
              value={chatText}
              onChange={(event) => setChatText(event.target.value)}
              disabled={disabled}
              rows={1}
              placeholder={`Chat with ${providerName} instead…`}
              data-question-chat-input=""
              className="min-h-6 w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[14px] leading-6 text-neutral-900 outline-none placeholder:text-neutral-400 disabled:cursor-not-allowed dark:text-neutral-100 dark:placeholder:text-neutral-600"
            />
          </label>
          {actionButtons}
        </div>
      </div>
    </div>
  )
}
