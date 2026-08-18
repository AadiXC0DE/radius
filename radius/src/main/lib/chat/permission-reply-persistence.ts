import type { AgentPermissionRequest } from '@inspector/chat-core'

/** Remove secret question values before the permission resolution is journaled. */
export function journalSafePermissionAnswers(
  answers: Record<string, string> | undefined,
  request: unknown,
): Record<string, string> | undefined {
  if (!answers) return undefined
  const permissionRequest = request as AgentPermissionRequest | undefined
  const secretKeys = new Set(
    permissionRequest?.kind === 'question'
      ? (permissionRequest.questions ?? [])
        .filter((question) => question.isSecret === true)
        .map((question) => question.answerKey?.trim() || question.question)
      : [],
  )
  if (secretKeys.size === 0) return answers
  const safeAnswers = Object.fromEntries(
    Object.entries(answers).filter(([key]) => !secretKeys.has(key)),
  )
  return Object.keys(safeAnswers).length > 0 ? safeAnswers : undefined
}
