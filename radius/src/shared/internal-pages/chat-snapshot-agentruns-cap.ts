import type { AgentEventItem, AgentRunEntry, ToolItem } from '@inspector/chat-core'

/**
 * Per-string cap applied to the heavy tool/terminal/DOM payloads carried in a
 * chat:snapshot's `agentRuns`. Generous enough to keep a useful preview, small
 * enough that a single (un-deduped) snapshot cannot grow unbounded.
 */
export const SNAPSHOT_AGENTRUN_MAX_STRING_CHARS = 50_000

export interface SnapshotAgentRunsBudget {
  maxRuns: number
  maxItems: number
  maxTotalStringChars: number
}

export interface SnapshotAgentRunsUsage {
  runCount: number
  itemCount: number
  stringChars: number
}

/**
 * Aggregate ceiling for the legacy fallback. The current page never receives
 * this data; these limits exist only so an older bundle can recover without a
 * 50K-per-field cap multiplying into another multi-hundred-megabyte graph.
 */
export const SNAPSHOT_AGENTRUNS_BUDGET: SnapshotAgentRunsBudget = {
  maxRuns: 12,
  maxItems: 240,
  maxTotalStringChars: 1_000_000,
}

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
 * The per-field cap targets heavy NON-PROSE fields — tool result/args/streaming
 * output and expanded-view histories. Top-level assistant/thinking prose is not
 * subject to that per-field cap, but the final aggregate compatibility budget
 * can truncate any string once the fallback as a whole reaches its hard limit.
 *
 * Non-mutating: returns new objects and leaves the caller's store entries (which
 * feed the live render) untouched. Capping is deterministic, so two snapshots with
 * identical rendered content still produce identical capped output (dedup-safe).
 */
export function capAgentRunsForSnapshot(
  runs: readonly AgentRunEntry[],
  cap: number = SNAPSHOT_AGENTRUN_MAX_STRING_CHARS,
  budget: SnapshotAgentRunsBudget = SNAPSHOT_AGENTRUNS_BUDGET,
  usage?: SnapshotAgentRunsUsage,
): AgentRunEntry[] {
  if (!Array.isArray(runs) || runs.length === 0) {
    if (usage) Object.assign(usage, { runCount: 0, itemCount: 0, stringChars: 0 })
    return runs as AgentRunEntry[]
  }
  const selectedRuns = selectRecentRuns(runs, budget.maxRuns)
  const maxItems = Math.max(0, Math.floor(budget.maxItems))
  const maxTotalStringChars = Math.max(0, Math.floor(budget.maxTotalStringChars))
  const itemBudget = { remaining: maxItems }
  const perFieldCapped: AgentRunEntry[] = []
  for (let runIndex = selectedRuns.length - 1; runIndex >= 0 && itemBudget.remaining > 0; runIndex -= 1) {
    const run = selectedRuns[runIndex]
    if (!Array.isArray(run?.items)) continue
    const items: AgentEventItem[] = []
    for (let itemIndex = run.items.length - 1; itemIndex >= 0 && itemBudget.remaining > 0; itemIndex -= 1) {
      const item = capItemWithinBudget(run.items[itemIndex], cap, itemBudget)
      if (item) items.unshift(item)
    }
    if (items.length > 0) perFieldCapped.unshift({ ...run, items })
  }
  const stringBudget = { remaining: maxTotalStringChars }
  const cappedRuns = deepLimitStringChars(
    perFieldCapped,
    stringBudget,
    new WeakSet(),
  ) as AgentRunEntry[]
  if (usage) {
    Object.assign(usage, {
      runCount: cappedRuns.length,
      itemCount: maxItems - itemBudget.remaining,
      stringChars: maxTotalStringChars - stringBudget.remaining,
    })
  }
  return cappedRuns
}

function selectRecentRuns(
  runs: readonly AgentRunEntry[],
  maxRunCount: number,
): AgentRunEntry[] {
  const maxRuns = Math.max(0, Math.floor(maxRunCount))
  if (maxRuns === 0) return []
  const firstRunIndex = Math.max(0, runs.length - maxRuns)
  return runs.slice(firstRunIndex) as AgentRunEntry[]
}

interface StringBudgetState {
  remaining: number
}

const AGGREGATE_TRUNCATION_MARKER = '\n… chat snapshot budget reached …'

function boundedString(value: string, state: StringBudgetState): string {
  if (state.remaining <= 0) return ''
  if (value.length <= state.remaining) {
    state.remaining -= value.length
    return value
  }
  const marker = AGGREGATE_TRUNCATION_MARKER.slice(0, state.remaining)
  const prefixLength = Math.max(0, state.remaining - marker.length)
  const output = `${value.slice(0, prefixLength)}${marker}`
  state.remaining = 0
  return output
}

/** Clone while enforcing one character budget across every string field. */
function deepLimitStringChars(
  value: unknown,
  state: StringBudgetState,
  seen: WeakSet<object>,
): unknown {
  if (typeof value === 'string') return boundedString(value, state)
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return boundedString('[Circular]', state)
  seen.add(value)
  if (Array.isArray(value)) {
    const output: unknown[] = []
    for (const entry of value) output.push(deepLimitStringChars(entry, state, seen))
    seen.delete(value)
    return output
  }
  const output: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    output[key] = deepLimitStringChars(entry, state, seen)
  }
  seen.delete(value)
  return output
}

interface ItemBudgetState {
  remaining: number
}

function capToolWithinBudget(item: ToolItem, cap: number, budget: ItemBudgetState): ToolItem | null {
  if (budget.remaining <= 0) return null
  budget.remaining -= 1
  return capToolItem(item, cap)
}

function capItemWithinBudget(
  item: AgentEventItem,
  cap: number,
  budget: ItemBudgetState,
): AgentEventItem | null {
  if (budget.remaining <= 0) return null
  budget.remaining -= 1
  switch (item.kind) {
    case 'tool':
      return capToolItem(item, cap)
    case 'explore': {
      const items: ToolItem[] = []
      for (let index = item.items.length - 1; index >= 0 && budget.remaining > 0; index -= 1) {
        const child = capToolWithinBudget(item.items[index], cap, budget)
        if (child) items.unshift(child)
      }
      return { ...item, items }
    }
    case 'interleaved-explore': {
      const items: typeof item.items = []
      for (let index = item.items.length - 1; index >= 0 && budget.remaining > 0; index -= 1) {
        const entry = item.items[index]
        if (entry.kind === 'tool') {
          const child = capToolWithinBudget(entry, cap, budget)
          if (child) items.unshift(child)
        } else {
          budget.remaining -= 1
          items.unshift(entry)
        }
      }
      return { ...item, items }
    }
    case 'thinking': {
      const children: NonNullable<typeof item.children> = []
      const sourceChildren = item.children ?? []
      for (let index = sourceChildren.length - 1; index >= 0 && budget.remaining > 0; index -= 1) {
        const child = capItemWithinBudget(sourceChildren[index], cap, budget)
        if (child) children.unshift(child as (typeof children)[number])
      }
      return item.children ? { ...item, children } : item
    }
    default:
      return item
  }
}

function truncate(value: string, cap: number): string {
  if (value.length <= cap) return value
  return `${value.slice(0, cap)}\n… truncated ${value.length - cap} chars for chat snapshot …`
}

/** Recursively truncate every string in a value (used for opaque tool payloads). */
function deepTruncateStrings(value: unknown, cap: number, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return truncate(value, cap)
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return '[Circular]'
  seen.add(value)
  if (Array.isArray(value)) {
    const output = value.map((entry) => deepTruncateStrings(entry, cap, seen))
    seen.delete(value)
    return output
  }
  const output: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    output[key] = deepTruncateStrings(entry, cap, seen)
  }
  seen.delete(value)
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
