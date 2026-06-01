import type { UserMessageEditingState } from '../contexts/UserMessageEditingStateContext'

function stringSetsEqual(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left === right) return true
  if (left.size !== right.size) return false
  for (const value of left) {
    if (!right.has(value)) return false
  }
  return true
}

function existingAttachmentsEqual(
  left: readonly UserMessageEditingState['existingAttachments'][number][],
  right: readonly UserMessageEditingState['existingAttachments'][number][],
): boolean {
  if (left === right) return true
  if (left.length !== right.length) return false
  return left.every((attachment, index) => {
    const other = right[index]
    return attachment.id === other.id &&
      attachment.originalName === other.originalName &&
      attachment.absolutePath === other.absolutePath &&
      attachment.relativePath === other.relativePath
  })
}

function filesEqual(left: readonly File[], right: readonly File[]): boolean {
  if (left === right) return true
  if (left.length !== right.length) return false
  return left.every((file, index) => {
    const other = right[index]
    return file === other ||
      (file.name === other.name &&
        file.size === other.size &&
        file.type === other.type &&
        file.lastModified === other.lastModified)
  })
}

export function userMessageEditingStatesEqual(
  left: UserMessageEditingState | null,
  right: UserMessageEditingState | null,
): boolean {
  if (left === right) return true
  if (!left || !right) return left === right
  return left.draftText === right.draftText &&
    left.draftHTML === right.draftHTML &&
    left.model === right.model &&
    left.provider === right.provider &&
    existingAttachmentsEqual(left.existingAttachments, right.existingAttachments) &&
    stringSetsEqual(left.removedExistingAttachmentIds, right.removedExistingAttachmentIds) &&
    filesEqual(left.newAttachments, right.newAttachments)
}

export function setUserMessageEditingState(
  states: Map<string, UserMessageEditingState>,
  messageKey: string,
  state: UserMessageEditingState | null,
): boolean {
  const current = states.get(messageKey) ?? null
  if (state === null) {
    if (current === null) return false
    states.delete(messageKey)
    return true
  }

  if (userMessageEditingStatesEqual(current, state)) return false
  states.set(messageKey, state)
  return true
}
