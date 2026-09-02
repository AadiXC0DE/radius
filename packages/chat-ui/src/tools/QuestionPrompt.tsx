/**
 * Question card for agent question prompts (`AgentPermissionRequest`
 * with `kind: 'question'`, e.g. Claude Code's AskUserQuestion tool).
 *
 * Renders in the same slots as `PermissionApprovalCard` whenever the
 * pending request carries questions. The user answers each question by
 * picking a provider-supplied option or typing a free-text "Other"
 * answer, then submits all answers at once (`allow_once` + `answers`
 * keyed by the provider's stable key or question text, multi-select joined
 * with `', '`).
 * "Chat about it instead" mirrors the CLI's dismiss affordance: it
 * declines the prompt (bare `deny`) so the card dispels and the user
 * continues in the conversation.
 *
 * Like the approval card, local state deliberately has no
 * reset-on-prop-change effects: hosts pass `key={permissionId}` so a
 * fresh prompt remounts the card.
 */

import * as React from 'react'
import { Check, CornerDownLeft } from 'lucide-react'

import type { AgentQuestion, ToolItem } from '@inspector/chat-core'

import {
  actionCardHeadingClassName,
  actionCardPrimaryButtonClassName,
  actionCardSecondaryButtonClassName,
  actionCardSurfaceClassName,
} from '../components/actionCardStyles'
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
const OTHER_ANSWER_MIN_HEIGHT_PX = 20
const OTHER_ANSWER_MAX_HEIGHT_PX = 120

function questionAnswerKey(question: AgentQuestion): string {
  return question.answerKey?.trim() || question.question
}

/** Keep multiline free-text answers visible, then scroll after six lines. */
function resizeOtherAnswerTextarea(element: HTMLTextAreaElement): void {
  element.style.height = 'auto'
  const contentHeight = Math.max(element.scrollHeight, OTHER_ANSWER_MIN_HEIGHT_PX)
  const height = Math.min(contentHeight, OTHER_ANSWER_MAX_HEIGHT_PX)
  element.style.height = `${height}px`
  element.style.overflowY = contentHeight > OTHER_ANSWER_MAX_HEIGHT_PX ? 'auto' : 'hidden'
}

/** The answer string for one question, or null when unanswered. */
function draftAnswer(question: AgentQuestion, draft: QuestionDraft): string | null {
  const parts = [...draft.chosen]
  const other = draft.other.trim()
  if (other) parts.push(other)
  if (parts.length === 0) return null
  if (!question.multiSelect) return parts[parts.length - 1] ?? null
  return parts.join(', ')
}

/** The card's own "Other" free-text answer field. */
function targetIsOtherAnswerInput(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest('[data-permission-guidance-input=""]') != null
}

/**
 * Any editable field, including foreign ones like the chat composer (a
 * contenteditable ProseMirror div, so tag checks alone are not enough).
 * The window-level capture handler must never steal keys from these.
 */
function targetIsEditable(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  const tag = target.tagName.toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true
  if (target instanceof HTMLElement && target.isContentEditable) return true
  return targetIsOtherAnswerInput(target)
}

/** Answer rows share one shell; `lit` is the highlight/chosen background. */
function answerRowClassName(lit: boolean, disabled: boolean, cursorClass: string): string {
  return `group flex min-h-8 w-full min-w-0 items-start gap-2 rounded-md px-2 py-1 text-left transition-colors ${
    lit
      ? 'bg-neutral-100 text-neutral-950 dark:bg-neutral-800 dark:text-neutral-50'
      : 'text-neutral-500 dark:text-neutral-500'
  } ${disabled ? 'cursor-not-allowed opacity-60' : cursorClass}`
}

/** Row gutter: the option number, swapped for a check once chosen. */
function RowMarker({ lit, chosen, number }: { lit: boolean; chosen: boolean; number: number }) {
  return (
    <span
      className={`flex h-5 w-4 shrink-0 items-center text-sm tabular-nums ${
        lit ? 'text-neutral-400 dark:text-neutral-500' : 'text-neutral-300 dark:text-neutral-600'
      }`}
    >
      {chosen ? <Check className="size-3.5" /> : `${number}.`}
    </span>
  )
}

interface QuestionPanelProps {
  question: AgentQuestion
  draft: QuestionDraft
  /** Only the active panel is visible; inactive ones stay mounted so the
   * grid cell keeps the tallest question's height. */
  active: boolean
  /** Highlighted row index for the ACTIVE panel (Enter target). */
  highlight: number
  disabled: boolean
  /**
   * Row callbacks act on the card's current question. Inactive panels are
   * visibility-hidden (unclickable, unfocusable), so only the active panel
   * can ever fire them.
   */
  onPickRow: (row: number) => void
  onHighlightRow: (row: number) => void
  onOtherTextChange: (value: string) => void
  registerOtherInput: (element: HTMLInputElement | HTMLTextAreaElement | null) => void
}

/** One question: title, option rows, and the free-text "Other" row. */
function QuestionPanel({
  question,
  draft,
  active,
  highlight,
  disabled,
  onPickRow,
  onHighlightRow,
  onOtherTextChange,
  registerOtherInput,
}: QuestionPanelProps) {
  const otherInputRef = React.useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)
  const otherRow = question.options.length
  const otherHasText = Boolean(draft.other.trim())
  const otherLit = (active && highlight === otherRow) || otherHasText

  React.useLayoutEffect(() => {
    const input = otherInputRef.current
    if (input instanceof HTMLTextAreaElement) resizeOtherAnswerTextarea(input)
  }, [draft.other])

  return (
    <div aria-hidden={!active} className={`col-start-1 row-start-1 ${active ? '' : 'invisible'}`}>
      <div className="px-1 pb-1.5 pt-1">
        <div className={actionCardHeadingClassName}>
          {question.question}
        </div>
        {question.multiSelect ? (
          <div className="mt-0.5 text-xs text-neutral-400 dark:text-neutral-500">
            Select all that apply
          </div>
        ) : null}
      </div>

      <div className="space-y-0.5">
        {question.options.map((option, index) => {
          const lit = (active && index === highlight) || draft.chosen.includes(option.label)
          return (
            <button
              key={option.label}
              type="button"
              onClick={() => onPickRow(index)}
              onMouseEnter={() => onHighlightRow(index)}
              disabled={disabled}
              className={answerRowClassName(lit, disabled, 'cursor-pointer')}
            >
              <RowMarker lit={lit} chosen={draft.chosen.includes(option.label)} number={index + 1} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm leading-5">{option.label}</span>
                {option.description ? (
                  <span className="block text-xs leading-4 text-neutral-400 dark:text-neutral-600">
                    {option.description}
                  </span>
                ) : null}
              </span>
            </button>
          )
        })}

        <label
          onMouseEnter={() => onHighlightRow(otherRow)}
          className={answerRowClassName(otherLit, disabled, 'cursor-text')}
        >
          <RowMarker lit={otherLit} chosen={otherHasText} number={otherRow + 1} />
          {question.isSecret ? (
            <input
              ref={(element) => {
                otherInputRef.current = element
                registerOtherInput(element)
              }}
              type="password"
              autoComplete="off"
              aria-label="Secret answer"
              value={draft.other}
              onFocus={() => onHighlightRow(otherRow)}
              onChange={(event) => {
                onOtherTextChange(event.target.value)
                onHighlightRow(otherRow)
              }}
              disabled={disabled}
              placeholder="Enter securely…"
              data-permission-guidance-input=""
              className="min-h-5 w-full border-0 bg-transparent p-0 text-sm leading-5 text-neutral-900 outline-none placeholder:text-neutral-400 disabled:cursor-not-allowed dark:text-neutral-100 dark:placeholder:text-neutral-600"
            />
          ) : (
            <textarea
              ref={(element) => {
                otherInputRef.current = element
                registerOtherInput(element)
              }}
              aria-label="Other answer"
              value={draft.other}
              onFocus={() => onHighlightRow(otherRow)}
              onChange={(event) => {
                onOtherTextChange(event.target.value)
                onHighlightRow(otherRow)
              }}
              disabled={disabled}
              rows={1}
              placeholder="Other…"
              data-permission-guidance-input=""
              className="min-h-5 max-h-30 w-full resize-none overflow-x-hidden border-0 bg-transparent p-0 text-sm leading-5 text-neutral-900 outline-none placeholder:text-neutral-400 disabled:cursor-not-allowed dark:text-neutral-100 dark:placeholder:text-neutral-600"
            />
          )}
        </label>
      </div>
    </div>
  )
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
  const [pending, setPending] = React.useState(false)
  const [submitError, setSubmitError] = React.useState<string | null>(null)
  const cardRef = React.useRef<HTMLDivElement | null>(null)
  // One "Other" textarea per question panel (all panels stay mounted).
  const otherInputRefs = React.useRef<Record<number, HTMLInputElement | HTMLTextAreaElement | null>>({})

  const disabled = pending || onPermissionReply == null
  const question = questions[currentIndex] ?? null
  const draftFor = (index: number): QuestionDraft => drafts[index] ?? EMPTY_DRAFT
  const answerFor = (index: number): string | null => {
    const entry = questions[index]
    return entry ? draftAnswer(entry, draftFor(index)) : null
  }
  const allAnswered = questions.length > 0
    && questions.every((_, index) => answerFor(index) != null)

  const sendReply = React.useCallback(async (
    payload: Parameters<NonNullable<typeof onPermissionReply>>[0],
  ) => {
    if (!onPermissionReply) return
    setPending(true)
    setSubmitError(null)
    try {
      const response = await onPermissionReply(payload)
      if (response?.ok === false) {
        setPending(false)
        setSubmitError(response.error)
      }
    } catch (error) {
      setPending(false)
      setSubmitError(error instanceof Error ? error.message : 'Failed to send your answers. Please try again.')
    }
  }, [onPermissionReply])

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
      answers[questionAnswerKey(entry)] = answer
    }
    void sendReply({
      permissionId: request.permissionId,
      requestId: request.requestId,
      decision: 'allow_once',
      answers,
    })
  }, [drafts, pending, questions, request, sendReply])

  /** Dismiss the questions and punt back to the conversation. */
  const chatInstead = React.useCallback(() => {
    if (!request || pending) return
    void sendReply({
      permissionId: request.permissionId,
      requestId: request.requestId,
      decision: 'deny',
    })
  }, [pending, request, sendReply])

  /** Primary submit: send answers, or jump to the first gap. */
  const submit = React.useCallback(() => {
    if (allAnswered) {
      submitAnswers()
      return
    }
    const firstUnanswered = questions.findIndex((_, index) => answerFor(index) == null)
    if (firstUnanswered !== -1) {
      setCurrentIndex(firstUnanswered)
      setHighlight(0)
    }
  }, [allAnswered, drafts, questions, submitAnswers])

  /** Pick a row directly (mouse click or digit key). */
  const pickRow = React.useCallback((row: number) => {
    if (!question) return
    setHighlight(row)
    if (row < question.options.length) {
      const option = question.options[row]
      if (option) chooseOption(option.label)
      return
    }
    otherInputRefs.current[currentIndex]?.focus()
  }, [chooseOption, currentIndex, question])

  /**
   * Enter: select the highlighted row while the current question is
   * unanswered, then walk to the next gap, and finally submit.
   */
  const handleEnter = React.useCallback(() => {
    if (!question) return
    const draft = drafts[currentIndex] ?? EMPTY_DRAFT
    const highlightedOption = question.options[highlight]
    const highlightedRowIsSelected = highlightedOption
      ? draft.chosen.includes(highlightedOption.label)
      : Boolean(draft.other.trim())
    if (!highlightedRowIsSelected) {
      if (highlightedOption) chooseOption(highlightedOption.label)
      else otherInputRefs.current[currentIndex]?.focus()
      return
    }
    if (!allAnswered) {
      advanceFrom(currentIndex, drafts)
      return
    }
    submitAnswers()
  }, [advanceFrom, allAnswered, chooseOption, currentIndex, drafts, highlight, question, submitAnswers])

  const handlersRef = React.useRef({ handleEnter, pickRow })
  handlersRef.current = { handleEnter, pickRow }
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
        const movingFromOther = targetIsOtherAnswerInput(event.target)
        if (targetIsEditable(event.target) && !movingFromOther) return
        const rowCount = rowCountRef.current
        if (rowCount <= 1) return
        event.preventDefault()
        event.stopPropagation()
        if (movingFromOther && event.target instanceof HTMLElement) event.target.blur()
        const offset = event.key === 'ArrowDown' ? 1 : -1
        setHighlight((current) => (current + offset + rowCount) % rowCount)
        return
      }

      if (/^[1-9]$/.test(event.key)) {
        if (targetIsEditable(event.target)) return
        const row = Number(event.key) - 1
        if (row >= rowCountRef.current) return
        event.preventDefault()
        event.stopPropagation()
        handlersRef.current.pickRow(row)
        return
      }

      if (event.key === 'Enter') {
        // Enter in the card's own answer field confirms it; Enter in any
        // other editable (e.g. the chat composer) belongs to that field.
        if (targetIsEditable(event.target) && !targetIsOtherAnswerInput(event.target)) return
        event.preventDefault()
        event.stopPropagation()
        handlersRef.current.handleEnter()
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [disabled, permissionId])

  const focusQuestionCard = React.useCallback(() => {
    const card = cardRef.current
    if (!card || card.contains(document.activeElement)) return
    card.focus({ preventScroll: true })
  }, [])

  React.useLayoutEffect(() => {
    focusQuestionCard()
    // Composer readiness also schedules focus on its first frame. Re-assert
    // the pending question after that handoff so the actionable card wins.
    const frame = window.requestAnimationFrame(focusQuestionCard)
    return () => window.cancelAnimationFrame(frame)
  }, [focusQuestionCard, permissionId])

  React.useEffect(() => {
    const handleSurfaceFocus = () => focusQuestionCard()
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'hidden') focusQuestionCard()
    }

    window.addEventListener('focus', handleSurfaceFocus)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      window.removeEventListener('focus', handleSurfaceFocus)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [focusQuestionCard, permissionId])

  if (!request || !question) return null

  const providerName = providerDisplayName(request.provider)
  const submitLabel = pending ? 'Submitting…' : allAnswered ? 'Submit' : 'Answer'
  const submitBlocked = !allAnswered

  return (
    <div
      ref={cardRef}
      className={`pointer-events-auto my-1.5 focus:outline-none ${actionCardSurfaceClassName}`}
      data-question-prompt-card=""
      data-provider={request.provider}
      role="group"
      aria-label={`Question: ${question.question}`}
      tabIndex={-1}
    >
      {questions.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1 px-1 pb-2.5">
          {questions.map((entry, index) => {
            const answered = answerFor(index) != null
            const active = index === currentIndex
            return (
              <button
                key={questionAnswerKey(entry)}
                type="button"
                onClick={() => {
                  setCurrentIndex(index)
                  setHighlight(0)
                }}
                disabled={disabled}
                // pt/pb are deliberately asymmetric by 2px: the text's
                // descender space reads as bottom padding, so a geometric
                // center leaves the glyphs looking high in the pill.
                className={`inline-flex items-center gap-1 rounded-full border px-2 pb-px pt-[3px] text-xs transition-colors ${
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

      {/*
        Every question panel occupies the same grid cell, so the card takes
        the tallest question's height for the whole prompt and never resizes
        when switching questions — the header pills and footer stay put under
        the pointer. Inactive panels are visibility-hidden: still sized, but
        unclickable and out of the tab order.
      */}
      <div className="grid">
        {questions.map((entry, questionIndex) => (
          <QuestionPanel
            key={questionAnswerKey(entry)}
            question={entry}
            draft={draftFor(questionIndex)}
            active={questionIndex === currentIndex}
            highlight={highlight}
            disabled={disabled}
            onPickRow={pickRow}
            onHighlightRow={setHighlight}
            onOtherTextChange={setOtherText}
            registerOtherInput={(element) => {
              otherInputRefs.current[questionIndex] = element
            }}
          />
        ))}
      </div>

      {submitError ? (
        <p role="alert" className="pt-2 text-sm text-red-600 dark:text-red-400">
          {submitError}
        </p>
      ) : null}

      <div className="flex min-h-8 items-center justify-end gap-1.5 pt-1">
        <button
          type="button"
          onClick={chatInstead}
          disabled={disabled}
          title={`Dismiss the questions and reply to ${providerName} in chat`}
          className={actionCardSecondaryButtonClassName}
        >
          Chat about it instead
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={disabled}
          aria-disabled={submitBlocked || undefined}
          title={submitBlocked ? 'Answer every question to submit' : undefined}
          className={`${actionCardPrimaryButtonClassName} ${
            submitBlocked ? 'opacity-70' : ''
          }`}
        >
          <span>{submitLabel}</span>
          <CornerDownLeft className="size-3.5 opacity-70" />
        </button>
      </div>
    </div>
  )
}
