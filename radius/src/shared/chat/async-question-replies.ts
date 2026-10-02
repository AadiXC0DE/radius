/** Codex Desktop's native async question reply envelope, carried by turn/steer. */
export interface AsyncQuestionReply {
  questionItemId: string
  question: string
  answer: string
}

const OPEN = '<send_user_message_question_reply>'
const CLOSE = '</send_user_message_question_reply>'

export function asyncQuestionItemId(itemId: string, questionIndex: number): string {
  return JSON.stringify(['request_user_input_async', itemId, questionIndex])
}

export function serializeAsyncQuestionReplies(replies: readonly AsyncQuestionReply[]): string {
  return `${OPEN}\n${JSON.stringify(replies)}\n${CLOSE}`
}

export function parseAsyncQuestionReplies(text: string): AsyncQuestionReply[] | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith(OPEN) || !trimmed.endsWith(CLOSE)) return null
  try {
    const parsed: unknown = JSON.parse(trimmed.slice(OPEN.length, -CLOSE.length))
    const replies: unknown[] = Array.isArray(parsed) ? parsed : [parsed]
    if (!replies.length) return null
    if (!replies.every((reply): reply is AsyncQuestionReply => {
      if (!reply || typeof reply !== 'object') return false
      const candidate = reply as Partial<AsyncQuestionReply>
      return typeof candidate.questionItemId === 'string' && candidate.questionItemId.length > 0
        && typeof candidate.question === 'string' && typeof candidate.answer === 'string'
    })) return null
    return replies
  } catch {
    return null
  }
}

export function asyncQuestionRepliesDisplayText(replies: readonly AsyncQuestionReply[]): string {
  return replies.map(({ question, answer }) => `${question}\n${answer}`).join('\n\n')
}
