/**
 * Shared question card, anchored in the composer stack. The blocking adapter
 * preserves native permission replies; nonblocking hosts provide onReply and
 * keep focus in the composer. Local drafts remount with the prompt identity.
 */

import * as React from 'react'
import { ArrowRight, Check, MessageCircleQuestion, Pencil, X } from 'lucide-react'

import type { AgentQuestion, ToolItem } from '@inspector/chat-core'

import { useToolHostContext } from './ToolHostContext'

export interface QuestionPromptCardProps {
  item: ToolItem
}

export interface QuestionPromptProps {
  promptId: string
  questions: AgentQuestion[]
  /** Async questions must not take focus from an active composer. */
  autoFocus?: boolean
  /** Explicit transcript-chip activation focuses the card without global key capture. */
  focusRequest?: number
  initialDrafts?: QuestionPromptDrafts
  onDraftsChange?: (drafts: QuestionPromptDrafts) => void
  onInteract?: () => void
  onPointerEnter?: () => void
  onReply?: (answers: Record<string, string> | null) => void | Promise<void | { ok: boolean; error?: string }>
}

/** Blocking providers keep their existing reply protocol; async hosts send native chat input. */
export function QuestionPromptCard({ item }: QuestionPromptCardProps) {
  const { onPermissionReply } = useToolHostContext()
  const request = item.permissionRequest
  if (!request) return null
  return (
    <QuestionPrompt
      promptId={request.permissionId}
      questions={request.questions ?? []}
      onReply={onPermissionReply ? (answers) => onPermissionReply({
        permissionId: request.permissionId,
        requestId: request.requestId,
        decision: answers ? 'allow_once' : 'deny',
        ...(answers ? { answers } : {}),
      }) : undefined}
    />
  )
}

/** Per-question draft: chosen option labels plus optional free text. */
interface QuestionDraft {
  chosen: string[]
  other: string
}

export type QuestionPromptDrafts = Record<number, QuestionDraft>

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
  return `group flex min-h-10 w-full min-w-0 items-center gap-2 rounded-xl px-2 py-1.5 text-left text-neutral-800 transition-colors dark:text-neutral-200 ${
    lit ? 'bg-black/[0.04] dark:bg-white/[0.045]' : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.025]'
  } ${disabled ? 'cursor-not-allowed opacity-60' : cursorClass}`
}

function RowMarker({ chosen, number }: { lit: boolean; chosen: boolean; number?: number }) {
  return (
    <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full border border-black/10 bg-black/[0.025] text-sm tabular-nums text-neutral-500 dark:border-white/10 dark:bg-white/[0.035] dark:text-neutral-400">
      {chosen ? <Check className="size-3.5" /> : number == null ? <Pencil className="size-3.5" /> : number}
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
  actions: React.ReactNode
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
  actions,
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
      <div className="px-2 pb-3 pt-2">
        <div className="text-sm leading-5 text-neutral-800 dark:text-neutral-200 [overflow-wrap:anywhere]">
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
              aria-pressed={draft.chosen.includes(option.label)}
              className={answerRowClassName(lit, disabled, 'cursor-pointer')}
            >
              <RowMarker lit={lit} chosen={draft.chosen.includes(option.label)} number={index + 1} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm leading-5 [overflow-wrap:anywhere]">{option.label}</span>
                {option.description ? (
                  <span className="block text-xs leading-4 text-neutral-500 dark:text-neutral-400">
                    {option.description}
                  </span>
                ) : null}
              </span>
              <ArrowRight aria-hidden="true" className={`size-4 shrink-0 text-neutral-500 dark:text-neutral-400 ${lit ? "" : "invisible"}`} />
            </button>
          )
        })}

        <div className="flex flex-wrap items-end gap-x-2 pt-2">
        <label
          onMouseEnter={() => onHighlightRow(otherRow)}
          className={`${answerRowClassName(false, disabled, 'cursor-text')} flex-1 basis-40`}
        >
          <RowMarker lit={otherLit} chosen={false} />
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
              className="min-h-5 w-full border-0 bg-transparent p-0 text-sm leading-5 text-neutral-900 outline-none placeholder:text-neutral-400 disabled:cursor-not-allowed dark:text-neutral-100 dark:placeholder:text-neutral-500"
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
              placeholder="Or write your own response"
              data-permission-guidance-input=""
              className="min-h-5 max-h-30 w-full resize-none overflow-x-hidden border-0 bg-transparent p-0 text-sm leading-5 text-neutral-900 outline-none placeholder:text-neutral-400 disabled:cursor-not-allowed dark:text-neutral-100 dark:placeholder:text-neutral-500"
            />
          )}
        </label>
        <div className="ml-auto flex shrink-0 items-center gap-2 py-1.5 pr-2">{actions}</div>
        </div>
      </div>
    </div>
  )
}

export function QuestionPrompt({ promptId, questions, onReply, autoFocus = true, focusRequest, initialDrafts, onDraftsChange, onInteract, onPointerEnter }: QuestionPromptProps) {

  const [currentIndex, setCurrentIndex] = React.useState(0)
  const [drafts, setDrafts] = React.useState<QuestionPromptDrafts>(() => initialDrafts ?? {})
  // Highlighted row within the current question: option index, or
  // options.length for the "Other" row (the Enter target).
  const [highlight, setHighlight] = React.useState(0)
  const [pending, setPending] = React.useState(false)
  const [submitError, setSubmitError] = React.useState<string | null>(null)
  const cardRef = React.useRef<HTMLDivElement | null>(null)
  React.useLayoutEffect(() => { onDraftsChange?.(drafts) }, [drafts, onDraftsChange])
  React.useLayoutEffect(() => {
    if (focusRequest) cardRef.current?.focus({ preventScroll: true })
  }, [focusRequest, promptId])
  // One "Other" textarea per question panel (all panels stay mounted).
  const otherInputRefs = React.useRef<Record<number, HTMLInputElement | HTMLTextAreaElement | null>>({})

  const disabled = pending || onReply == null
  const question = questions[currentIndex] ?? null
  const draftFor = (index: number): QuestionDraft => drafts[index] ?? EMPTY_DRAFT
  const answerFor = (index: number): string | null => {
    const entry = questions[index]
    return entry ? draftAnswer(entry, draftFor(index)) : null
  }
  const allAnswered = questions.length > 0
    && questions.every((_, index) => answerFor(index) != null)

  const sendReply = React.useCallback(async (
    answers: Record<string, string> | null,
  ) => {
    if (!onReply) return
    setPending(true)
    setSubmitError(null)
    try {
      const response = await onReply(answers)
      if (response?.ok === false) {
        setPending(false)
        setSubmitError(response.error ?? 'Failed to send your answers. Please try again.')
      }
    } catch (error) {
      setPending(false)
      setSubmitError(error instanceof Error ? error.message : 'Failed to send your answers. Please try again.')
    }
  }, [onReply])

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
    if (pending) return
    const answers: Record<string, string> = {}
    for (let index = 0; index < questions.length; index += 1) {
      const answer = answerFor(index)
      const entry = questions[index]
      if (!entry || answer == null) return
      answers[questionAnswerKey(entry)] = answer
    }
    void sendReply(answers)
  }, [drafts, pending, questions, sendReply])

  /** Dismiss the questions and punt back to the conversation. */
  const chatInstead = React.useCallback(() => {
    if (pending) return
    void sendReply(null)
  }, [pending, sendReply])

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
  const permissionId = promptId

  React.useEffect(() => {
    if (!permissionId || disabled) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!autoFocus && (!(event.target instanceof Node) || !cardRef.current?.contains(event.target))) return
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
        // Async cards only handle keys originating inside the card. Keep
        // focus there when leaving Other so subsequent arrow/Enter keys work.
        if (movingFromOther) cardRef.current?.focus({ preventScroll: true })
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
  }, [autoFocus, disabled, permissionId])

  const focusQuestionCard = React.useCallback(() => {
    const card = cardRef.current
    if (!autoFocus || !card || card.contains(document.activeElement)) return
    card.focus({ preventScroll: true })
  }, [autoFocus])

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

  if (!question) return null

  const submitLabel = pending ? 'Sending…' : 'Send'
  const submitBlocked = !allAnswered

  return (
    <div
      ref={cardRef}
      className="pointer-events-auto my-2 min-w-0 rounded-[22px] border border-black/10 bg-white p-2 shadow-sm focus:outline-none dark:border-white/10 dark:bg-[#2d2d2d]"
      data-question-prompt-card=""
      onPointerEnter={onPointerEnter}
      onPointerDownCapture={onInteract}
      onFocusCapture={onInteract}
      onKeyDownCapture={onInteract}
      role="group"
      aria-label={`Question: ${question.question}`}
      tabIndex={-1}
    >
      <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
        <span className="flex items-center gap-2"><MessageCircleQuestion aria-hidden="true" className="size-4" />Question</span>
        <button type="button" onClick={chatInstead} disabled={disabled} aria-label="Dismiss question" className="flex size-6 items-center justify-center rounded-full hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:hover:bg-white/5 disabled:opacity-50"><X className="size-4" /></button>
      </div>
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
            actions={(
              <>
                <button type="button" onClick={chatInstead} disabled={disabled} className="h-7 rounded-full border border-black/10 px-2.5 text-sm text-neutral-700 hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:border-white/10 dark:text-neutral-200 dark:hover:bg-white/5 disabled:opacity-50">Skip</button>
                <button type="button" onClick={submit} disabled={disabled || submitBlocked} title={submitBlocked ? 'Answer every question to send' : undefined} className="h-7 rounded-full bg-neutral-900 px-2.5 text-sm text-white hover:bg-neutral-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-40 dark:bg-neutral-200 dark:text-neutral-900 dark:hover:bg-white">{submitLabel}</button>
              </>
            )}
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


    </div>
  )
}
