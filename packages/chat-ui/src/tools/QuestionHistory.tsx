import * as React from 'react'
import { ChevronRight } from 'lucide-react'
import type { ToolItem } from '@inspector/chat-core'

/** Completed native input requests remain inspectable inside Worked. */
export function QuestionHistory({ item }: { item: ToolItem }) {
  const [open, setOpen] = React.useState(false)
  const response = item.questionResponse
  if (!response) return null
  return (
    <div data-question-history="" className="flex min-w-0 flex-col text-sm leading-5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="group flex w-fit max-w-full cursor-interaction items-center gap-1.5 text-left text-neutral-500 hover:text-neutral-800 focus-visible:outline focus-visible:outline-2 dark:text-neutral-500 dark:hover:text-neutral-100"
      >
        <span className="truncate">{item.label}</span>
        <ChevronRight aria-hidden="true" className={`size-3 shrink-0 transition-transform ${open ? 'rotate-90' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'}`} />
      </button>
      {open && (
        <div className="mt-1.5 flex flex-col gap-3 pb-0.5 pt-1">
          {response.questions.map((question, index) => {
            const answerKey = question.answerKey?.trim() || question.question
            const answer = response.answers[answerKey]
            return (
              <div key={`${answerKey}-${index}`} className="flex flex-col gap-1">
                <span className="whitespace-pre-wrap text-neutral-600 dark:text-neutral-400">{question.question}</span>
                <span className="whitespace-pre-wrap text-neutral-400 dark:text-neutral-500">
                  {answer ? question.isSecret ? 'Answer provided' : answer : 'No answer provided'}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
