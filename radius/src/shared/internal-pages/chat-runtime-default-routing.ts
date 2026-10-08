/**
 * A newly created chat may already have a host conversation id before its
 * first message. The visible start-surface state, not id presence, tells us
 * whether permission controls still represent shared new-chat defaults.
 * Thinking-level picks are always page/conversation-local and do not use this
 * routing policy.
 */
export function shouldPersistChatRuntimeDefault(
  chatId: string | null | undefined,
  isStartSurface: boolean,
): boolean {
  return !chatId || isStartSurface
}
