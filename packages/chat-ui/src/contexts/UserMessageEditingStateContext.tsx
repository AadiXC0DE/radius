import * as React from 'react'

export type ExistingAttachmentMetadata = {
  absolutePath?: string
  relativePath?: string
  originalName: string
  id: string
}

export type UserMessageEditingState = {
  draftText: string
  draftHTML: string
  model: string
  provider: string
  existingAttachments: ExistingAttachmentMetadata[]
  removedExistingAttachmentIds: Set<string>
  newAttachments: File[]
}

export type UserMessageEditingStateContextValue = {
  getEditingState: (messageKey: string) => UserMessageEditingState | null
  setEditingState: (messageKey: string, state: UserMessageEditingState | null) => void
}

export const UserMessageEditingStateContext =
  React.createContext<UserMessageEditingStateContextValue | null>(null)
