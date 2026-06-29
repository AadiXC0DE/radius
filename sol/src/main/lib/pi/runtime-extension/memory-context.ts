import { runtimeMemoryInstructions } from './runtime-options.ts'
import type { PiExtensionContext, PiSessionEntry } from './types.ts'

// Custom-message type that tags the one memory-summary entry in a conversation.
// Presence of an entry with this type is the single source of truth for whether
// the summary already lives in history.
export const MEMORY_CONTEXT_CUSTOM_TYPE = 'sol-memory-context'

export interface MemorySummaryMessage {
  message: {
    customType: string
    content: string
    display: boolean
  }
}

function sessionEntries(ctx: PiExtensionContext | undefined): PiSessionEntry[] {
  const manager = ctx?.sessionManager
  if (!manager) return []
  // Prefer the active branch (post-compaction / tree navigation reflect the
  // live conversation), falling back to all entries.
  const entries = manager.getBranch?.() ?? manager.getEntries?.() ?? []
  return Array.isArray(entries) ? entries : []
}

/**
 * Whether the memory summary already exists in the conversation. Injected
 * summaries persist as `custom_message` entries and are restored on resume, so
 * this is true for every turn after the first and across provider respawns —
 * and false again after a compaction that folds the entry away.
 */
export function memorySummaryAlreadyInHistory(ctx: PiExtensionContext | undefined): boolean {
  return sessionEntries(ctx).some((entry) => entry?.customType === MEMORY_CONTEXT_CUSTOM_TYPE)
}

/**
 * Returns the persistent custom message to inject the memory summary, or
 * undefined when there is nothing to inject — no summary configured, or it is
 * already in the conversation. Injection is history-derived and idempotent:
 * inject once on a fresh conversation, never repeat, re-materialize after a
 * compaction. A turn that fails before the entry persists simply re-injects on
 * the next turn, so the summary can never be permanently lost.
 */
export function buildMemorySummaryInjection(
  ctx: PiExtensionContext | undefined,
): MemorySummaryMessage | undefined {
  const instructions = runtimeMemoryInstructions()
  if (!instructions) return undefined
  if (memorySummaryAlreadyInHistory(ctx)) return undefined
  return {
    message: {
      customType: MEMORY_CONTEXT_CUSTOM_TYPE,
      content: instructions,
      display: false,
    },
  }
}
