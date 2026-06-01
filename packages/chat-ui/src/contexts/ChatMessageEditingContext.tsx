import * as React from 'react'

export type ChatMessageEditingState = {
  editingKey: string | null
  editingIndex: number | null
  setEditingState: (state: { key: string | null; index: number | null }) => void
}

export const ChatMessageEditingContext = React.createContext<ChatMessageEditingState | null>(null)
