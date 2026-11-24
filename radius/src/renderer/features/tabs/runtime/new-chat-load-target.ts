/**
 * Lets the chat layer choose the URL a new tab loads from that tab's own
 * metadata: a new chat born in a project boots on that project's remembered
 * runtime instead of the shared default.
 *
 * Kept free of imports so the tab manager (which knows nothing about chats)
 * and the chat layer can both depend on it without depending on each other.
 */
type NewChatLoadTargetResolver = (targetUrl: string, metadata: unknown) => string

let resolver: NewChatLoadTargetResolver | null = null

export function setNewChatLoadTargetResolver(next: NewChatLoadTargetResolver | null): void {
  resolver = next
}

export function resolveNewChatLoadTarget(targetUrl: string, metadata: unknown): string {
  return metadata !== undefined && resolver ? resolver(targetUrl, metadata) : targetUrl
}
