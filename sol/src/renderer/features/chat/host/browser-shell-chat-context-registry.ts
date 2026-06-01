import type { BrowserShellChatContext } from './browser-shell-chat-host'

const contexts = new Map<string, BrowserShellChatContext>()

function key(scopeId: string, sessionId: string): string {
  return `${scopeId}::${sessionId}`
}

export function setBrowserShellChatContext(scopeId: string, sessionId: string, context: BrowserShellChatContext): void {
  contexts.set(key(scopeId, sessionId), context)
}

export function clearBrowserShellChatContext(scopeId: string, sessionId: string): void {
  contexts.delete(key(scopeId, sessionId))
}

export function getBrowserShellChatContext(scopeId: string, sessionId: string): BrowserShellChatContext | undefined {
  return contexts.get(key(scopeId, sessionId))
}
