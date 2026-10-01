import type { AgentRunEntry, AssistantItem } from '@inspector/chat-core'
import { asyncQuestionItemId, serializeAsyncQuestionReplies } from '@shared/chat/async-question-replies'

export interface PendingAsyncQuestion {
  key: string
  turnId: string
  item: AssistantItem
}

export function collectAsyncQuestions(runs: readonly AgentRunEntry[]): PendingAsyncQuestion[] {
  return runs.flatMap((run) => {
    const turnId = run.turnId
    if (!turnId) return []
    return run.items.flatMap((item) => item.kind === 'assistant' && item.isFinal && item.asyncQuestions?.length
      ? [{ key: `${turnId}:${item.segmentId}`, turnId, item }]
      : [])
  })
}

/** Only the originating active turn can solicit an async answer. */
export function findPendingAsyncQuestion(
  runs: readonly AgentRunEntry[],
  activeTurnId: string | null,
  handled: ReadonlySet<string>,
): PendingAsyncQuestion | null {
  for (const run of runs) {
    if (!activeTurnId || run.turnId !== activeTurnId) continue
    for (const item of run.items) {
      if (item.kind !== 'assistant' || !item.isFinal || !item.asyncQuestions?.length || item.questionResolution) continue
      const key = `${run.turnId}:${item.segmentId}`
      if (!handled.has(key)) return { key, turnId: run.turnId, item }
    }
  }
  return null
}

export function asyncQuestionReplyText(item: AssistantItem, answers: Record<string, string>): string {
  return serializeAsyncQuestionReplies((item.asyncQuestions ?? []).map((question, index) => {
    const answer = answers[question.answerKey ?? question.question]?.trim()
    if (!answer) throw new Error('Answer every question before sending.')
    return { questionItemId: asyncQuestionItemId(item.segmentId, index), question: question.question, answer }
  }))
}
