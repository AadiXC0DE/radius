/**
 * Which learned browser domain skill (and which version of it) was injected
 * into a conversation's most recent turn. The browser harness writes entries
 * when it builds the skill hint; the chat-turn telemetry recorder reads them
 * when the turn ends, so telemetry can compare run outcomes across skill
 * versions without either module importing the other's internals.
 */

export type ActiveDomainSkillVersion = {
  domain: string
  hash: string
}

const MAX_TRACKED_CONVERSATIONS = 500

const activeByConversation = new Map<string, ActiveDomainSkillVersion>()

export function noteActiveDomainSkillVersion(
  conversationId: string,
  domain: string,
  hash: string,
): void {
  activeByConversation.delete(conversationId)
  activeByConversation.set(conversationId, { domain, hash })
  if (activeByConversation.size > MAX_TRACKED_CONVERSATIONS) {
    const oldest = activeByConversation.keys().next().value
    if (oldest !== undefined) activeByConversation.delete(oldest)
  }
}

export function getActiveDomainSkillVersion(
  conversationId: string | undefined,
): ActiveDomainSkillVersion | undefined {
  return conversationId ? activeByConversation.get(conversationId) : undefined
}
