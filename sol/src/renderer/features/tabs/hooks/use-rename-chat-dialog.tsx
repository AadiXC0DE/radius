import React from 'react'

import type { BrowserShellChatConversationLabelUpdateOptions } from '@renderer/features/chat/context/chat-conversations-state'
import { RenameChatModal } from '@renderer/features/tabs/components/rename-chat-modal'

export type RenameChatDialogTarget = {
  scopeId: string
  conversationId: string
  currentLabel: string
}

type UseRenameChatDialogOptions = {
  updateConversationLabel: (
    scopeId: string,
    conversationId: string,
    label: string,
    options?: BrowserShellChatConversationLabelUpdateOptions,
  ) => void
}

type UseRenameChatDialogResult = {
  openRenameChatDialog: (target: RenameChatDialogTarget) => void
  /** The rename modal, rendered at the provider root. Null when closed. */
  renameChatDialog: React.ReactNode
}

/**
 * Owns the "Rename Chat" dialog flow for chat tabs: dialog state, commit, and
 * modal rendering. A chat tab's title is derived from its conversation `label`,
 * so renaming is just an `updateConversationLabel` call — which both open
 * conversations and history share, and which the host persists on the next
 * state flush. Mirrors `useWorktreeDialogs` so the tabs provider stays focused
 * on wiring rather than this feature's orchestration.
 */
export function useRenameChatDialog({
  updateConversationLabel,
}: UseRenameChatDialogOptions): UseRenameChatDialogResult {
  const [renameTarget, setRenameTarget] = React.useState<RenameChatDialogTarget | null>(null)
  // Mirror the open target into a ref so `submitRenameChat` can read it without
  // closing over render state — keeps the callback identity stable and the
  // state updater pure (no side effects that would double-fire under StrictMode).
  const renameTargetRef = React.useRef(renameTarget)
  renameTargetRef.current = renameTarget

  const openRenameChatDialog = React.useCallback((target: RenameChatDialogTarget) => {
    setRenameTarget(target)
  }, [])

  const closeRenameChatDialog = React.useCallback(() => {
    setRenameTarget(null)
  }, [])

  const submitRenameChat = React.useCallback((name: string) => {
    const target = renameTargetRef.current
    const trimmed = name.trim()
    // Empty input keeps the existing label rather than blanking the tab.
    if (target && trimmed) {
      updateConversationLabel(target.scopeId, target.conversationId, trimmed)
    }
    setRenameTarget(null)
  }, [updateConversationLabel])

  const renameChatDialog = renameTarget ? (
    <RenameChatModal
      defaultName={renameTarget.currentLabel}
      onClose={closeRenameChatDialog}
      onSubmit={submitRenameChat}
    />
  ) : null

  return { openRenameChatDialog, renameChatDialog }
}
