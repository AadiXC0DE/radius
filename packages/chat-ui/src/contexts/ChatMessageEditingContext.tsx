import * as React from 'react'

export type ChatMessageEditingState = {
  editingKey: string | null
  editingIndex: number | null
  setEditingState: (state: { key: string | null; index: number | null }) => void
  /** Uses the rendered UserMessage key, matching editingKey. */
  requestedEdit?: { key: string; nonce: number }
  /** Accepts the original transcript entry key. */
  requestEditMessage?: (key: string) => void
  canEditMessage?: (key: string) => boolean
  acknowledgeEditRequest?: (nonce: number) => void
}

export const ChatMessageEditingContext = React.createContext<ChatMessageEditingState | null>(null)
