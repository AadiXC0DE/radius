export type PromptHistoryArrowKey = 'ArrowUp' | 'ArrowDown'

export type PromptHistoryNavigationResult =
  | { kind: 'none'; cursor: null }
  | { kind: 'entry'; cursor: number }
  | { kind: 'scratch'; cursor: null }

export function resolvePromptHistoryNavigation(
  key: PromptHistoryArrowKey,
  entryCount: number,
  cursor: number | null,
): PromptHistoryNavigationResult {
  if (entryCount <= 0) return { kind: 'none', cursor: null }

  if (key === 'ArrowUp') {
    const nextCursor = cursor === null
      ? entryCount - 1
      : Math.max(0, Math.min(cursor, entryCount - 1) - 1)
    return { kind: 'entry', cursor: nextCursor }
  }

  if (cursor === null) return { kind: 'none', cursor: null }
  const normalizedCursor = Math.min(cursor, entryCount - 1)
  if (normalizedCursor < entryCount - 1) {
    return { kind: 'entry', cursor: normalizedCursor + 1 }
  }
  return { kind: 'scratch', cursor: null }
}
