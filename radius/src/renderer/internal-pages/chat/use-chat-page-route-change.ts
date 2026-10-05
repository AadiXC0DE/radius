import { useEffect, useRef } from 'react'

/** Restore surface-local state only when conversation identity changes. */
export function useChatPageRouteChange(
  chatId: string | null,
  onChange: (previousChatId: string | null) => void,
): void {
  const previousChatIdRef = useRef<string | null>(null)
  useEffect(() => {
    const previousChatId = previousChatIdRef.current
    // The callback can change when attachments or host snapshots change. Such
    // renders must not schedule state updates or reset an in-progress draft.
    if (previousChatId === chatId) return
    previousChatIdRef.current = chatId
    onChange(previousChatId)
  }, [chatId, onChange])
}
