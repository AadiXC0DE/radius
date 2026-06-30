import type { AgentEventItem, AgentRunEntry, ToolItem } from '@inspector/chat-core'

/**
 * Per-string cap applied to the heavy tool/terminal/DOM payloads carried in a
 * chat:snapshot's `agentRuns`. Generous enough to keep a useful preview, small
 * enough that a single (un-deduped) snapshot cannot grow unbounded.
 */
export const SNAPSHOT_AGENTRUN_MAX_STRING_CHARS = 50_000

/**
 * Bound the size of the `agentRuns` journal the host serializes into every
 * `chat:snapshot`.
 *
 * `agentRuns` is a BACK-COMPAT FALLBACK only — the live surface hydrates its own
 * journal from the events table and ignores `snapshot.agentRuns` whenever its own
 * reduced runs are present (chat/main.tsx). But the host still serializes the full
 * untruncated journal into the snapshot source string on every send, and during a
 * page-load/reload cascade those large reachable strings pile up undrained in the
 * host renderer and exhaust the V8 pointer-compression cage (a real 4GB-heap OOM).
 *
 * The fix caps the heavy NON-PROSE fields — tool result/args/streaming output and
 * the tool expanded-view histories (and nested tools inside explore /
 * interleaved-explore / thinking children). The top-level content the user reads —
 * `assistant.text` and `thinking.text` — is NEVER truncated, so capping changes
 * only tool-call/terminal detail in the rarely-rendered fallback copy.
 *
 * Non-mutating: returns new objects and leaves the caller's store entries (which
 * feed the live render) untouched. Capping is deterministic, so two snapshots with
 * identical rendered content still produce identical capped output (dedup-safe).
 */
export function capAgentRunsForSnapshot(
  runs: readonly AgentRunEntry[],
  cap: number = SNAPSHOT_AGENTRUN_MAX_STRING_CHARS,
): AgentRunEntry[] {
  if (!Array.isArray(runs) || runs.length === 0) return runs as AgentRunEntry[]
  return runs.map((run) =>
    Array.isArray(run?.items) ? { ...run, items: run.items.map((item) => capItem(item, cap)) } : run,
  )
}

function truncate(value: string, cap: number): string {
  if (value.length <= cap) return value
  return `${value.slice(0, cap)}\n… truncated ${value.length - cap} chars for chat snapshot …`
}

/** Recursively truncate every string in a value (used for opaque tool payloads). */
function deepTruncateStrings(value: unknown, cap: number, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return truncate(value, cap)
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return value
  seen.add(value)
  if (Array.isArray(value)) return value.map((entry) => deepTruncateStrings(entry, cap, seen))
  const output: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    output[key] = deepTruncateStrings(entry, cap, seen)
  }
  return output
}

/** Cap the heavy fields of a single tool item; leaves label/status/etc. as-is. */
function capToolItem(item: ToolItem, cap: number): ToolItem {
  const next: ToolItem = { ...item }
  if (item.payload !== undefined) next.payload = deepTruncateStrings(item.payload, cap, new WeakSet()) as ToolItem['payload']
  if (typeof item.streamingContent === 'string') next.streamingContent = truncate(item.streamingContent, cap)
  if (typeof item.thinkingHistory === 'string') next.thinkingHistory = truncate(item.thinkingHistory, cap)
  if (Array.isArray(item.activityHistory)) {
    next.activityHistory = item.activityHistory.map((entry) =>
      typeof entry === 'string' ? truncate(entry, cap) : entry,
    )
  }
  if (Array.isArray(item.contentHistory)) {
    next.contentHistory = item.contentHistory.map((entry) =>
      entry && typeof entry.content === 'string' ? { ...entry, content: truncate(entry.content, cap) } : entry,
    )
  }
  return next
}

function capItem(item: AgentEventItem, cap: number): AgentEventItem {
  switch (item.kind) {
    case 'tool':
      return capToolItem(item, cap)
    case 'explore':
      return { ...item, items: item.items.map((tool) => capToolItem(tool, cap)) }
    case 'interleaved-explore':
      return { ...item, items: item.items.map((entry) => (entry.kind === 'tool' ? capToolItem(entry, cap) : entry)) }
    case 'thinking':
      // Protect thinking.text (prose); only cap nested tool/explore children.
      return item.children ? { ...item, children: item.children.map((child) => capItem(child, cap) as typeof child) } : item
    default:
      // assistant / system / error / log — prose the user reads, never truncated.
      return item
  }
}
