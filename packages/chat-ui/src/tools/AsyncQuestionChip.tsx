import * as React from 'react'
import type { AssistantItem } from '@inspector/chat-core'
import { MessageCircleQuestion } from 'lucide-react'

export interface AsyncQuestionControls {
  open: (item: AssistantItem) => void
  state: (item: AssistantItem) => 'pending' | 'open' | 'answered' | 'unavailable'
}

const AsyncQuestionContext = React.createContext<AsyncQuestionControls | null>(null)

export function useAsyncQuestionControls() {
  return React.useContext(AsyncQuestionContext)
}

/** Keep question actions bound to the surface that owns this transcript. */
export function AsyncQuestionProvider({ value, children }: { value: AsyncQuestionControls; children: React.ReactNode }) {
  return <AsyncQuestionContext.Provider value={value}>{children}</AsyncQuestionContext.Provider>
}

/** Only a dismissed, unanswered card needs a transcript recovery action. */
export function AsyncQuestionChip({ item, children }: { item: AssistantItem; children?: React.ReactNode }) {
  const controls = useAsyncQuestionControls()
  const state = controls?.state(item) ?? (item.questionResolution === 'answered' ? 'answered' : 'unavailable')
  const questions = item.asyncQuestions ?? []
  const first = questions[0]
  if (!first) return null
  const description = questions.map((question) => question.question).join('\n')
  if (state !== 'pending') {
    return <div data-async-question-state={state}>{children ?? description}</div>
  }
  return <button
    type="button"
    data-async-question-chip={state}
    aria-label={`Answer question: ${description}`}
    aria-expanded={false}
    title={description}
    className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-black/10 px-3 py-1.5 text-sm leading-5 text-neutral-700 transition-colors hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
    onClick={() => controls?.open(item)}
  >
    <MessageCircleQuestion aria-hidden="true" className="size-3.5 shrink-0" />
    <span className="truncate">{questions.length > 1 ? 'Answer questions' : 'Answer question'}</span>
  </button>
}
