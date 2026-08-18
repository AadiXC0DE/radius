import type { BrowserShellChatContext } from './browser-shell-chat-host'

const contexts = new Map<string, BrowserShellChatContext>()

function key(scopeId: string, sessionId: string): string {
  return `${scopeId}::${sessionId}`
}

function runtimeRevision(context: BrowserShellChatContext | undefined): number {
  const revision = context?.runtime.revision
  return typeof revision === 'number' && Number.isFinite(revision) ? revision : -1
}

function preserveFreshRuntime(
  current: BrowserShellChatContext | undefined,
  next: BrowserShellChatContext,
): BrowserShellChatContext {
  if (!current) return next
  if (runtimeRevision(current) <= runtimeRevision(next)) return next
  return {
    ...next,
    runtime: current.runtime,
    capabilities: current.capabilities,
  }
}

export function setBrowserShellChatContext(scopeId: string, sessionId: string, context: BrowserShellChatContext): void {
  const contextKey = key(scopeId, sessionId)
  contexts.set(contextKey, preserveFreshRuntime(contexts.get(contextKey), context))
}

export function clearBrowserShellChatContext(scopeId: string, sessionId: string): void {
  contexts.delete(key(scopeId, sessionId))
}

export function getBrowserShellChatContext(scopeId: string, sessionId: string): BrowserShellChatContext | undefined {
  return contexts.get(key(scopeId, sessionId))
}
