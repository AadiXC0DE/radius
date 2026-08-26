/**
 * A newly created chat may already have a host conversation id before its
 * first message. The visible start-surface state, not id presence, tells us
 * whether effort and permission controls still represent shared new-chat
 * defaults.
 */
export function shouldPersistChatRuntimeDefault(
  chatId: string | null | undefined,
  isStartSurface: boolean,
): boolean {
  return !chatId || isStartSurface
}
