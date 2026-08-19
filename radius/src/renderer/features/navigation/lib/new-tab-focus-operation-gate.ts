const MAX_HANDLED_NEW_TAB_FOCUS_OPERATIONS = 64

export function acceptNewTabFocusOperation(
  handledOperationIds: Set<string>,
  operationId: string | null | undefined,
): boolean {
  const normalizedOperationId = operationId?.trim() ?? ''
  if (
    normalizedOperationId.length === 0 ||
    handledOperationIds.has(normalizedOperationId)
  ) {
    return false
  }

  handledOperationIds.add(normalizedOperationId)
  if (handledOperationIds.size > MAX_HANDLED_NEW_TAB_FOCUS_OPERATIONS) {
    const oldestOperationId = handledOperationIds.values().next().value
    if (typeof oldestOperationId === 'string') {
      handledOperationIds.delete(oldestOperationId)
    }
  }
  return true
}
