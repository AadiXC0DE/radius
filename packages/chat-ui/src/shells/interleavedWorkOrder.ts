import type {
  AgentEventItem,
  InterleavedExploreItem,
  ThinkingSegment,
  ToolItem,
} from '@inspector/chat-core'

function isValidInterleavedChild(child: InterleavedExploreItem['items'][number]): boolean {
  return Boolean(child && (
    child.kind === 'tool'
    || (child.kind === 'thinking-segment' && typeof child.text === 'string')
  ))
}

function getLastRenderableInterleavedIndex(item: InterleavedExploreItem): number {
  for (let idx = item.items.length - 1; idx >= 0; idx -= 1) {
    const interleavedItem = item.items[idx]
    if (interleavedItem.kind === 'tool') return idx
    if (interleavedItem.text.trim()) return idx
  }

  return -1
}

function createInterleavedThinkingItem(
  parent: InterleavedExploreItem,
  segment: ThinkingSegment,
  isActive: boolean,
): AgentEventItem {
  return {
    kind: 'thinking',
    key: `${parent.key}-${segment.key}-thinking`,
    runId: parent.runId,
    text: segment.text.trim(),
    isComplete: !isActive,
    startedAtMs: parent.startedAtMs,
    completedAtMs: isActive ? undefined : parent.completedAtMs,
  }
}

function createInterleavedToolGroupItem(
  parent: InterleavedExploreItem,
  tools: ToolItem[],
  groupStartIndex: number,
  groupEndIndex: number,
  lastRenderableIndex: number,
): AgentEventItem {
  const isActive = parent.isActive && groupEndIndex === lastRenderableIndex

  return {
    kind: 'interleaved-explore',
    key: `${parent.key}-tools-${groupStartIndex}`,
    runId: parent.runId,
    items: tools,
    isActive,
    startedAtMs: parent.startedAtMs,
    completedAtMs: isActive ? undefined : parent.completedAtMs,
  }
}

/**
 * Preserve arrival order for visible work without letting completed reasoning,
 * whose text is intentionally hidden by the UI, create empty layout boundaries
 * between otherwise adjacent tool rows.
 */
export function expandInterleavedWorkInArrivalOrder(item: AgentEventItem): AgentEventItem[] {
  if (item.kind !== 'interleaved-explore') return [item]

  // Older capped projections could contain empty kinds or missing text. Do not
  // let one malformed cached child take down the entire transcript.
  if (!item.items.every(isValidInterleavedChild)) {
    item = { ...item, items: item.items.filter(isValidInterleavedChild) }
  }

  const lastRenderableIndex = getLastRenderableInterleavedIndex(item)
  const hasTool = item.items.some((interleavedItem) => interleavedItem.kind === 'tool')
  const hasVisibleThinking = item.items.some((interleavedItem, idx) => (
    interleavedItem.kind === 'thinking-segment' &&
    interleavedItem.text.trim().length > 0 &&
    item.isActive &&
    idx === lastRenderableIndex
  ))

  // Completed reasoning is deliberately not rendered. Keep its surrounding
  // tools in the original group so the hidden segment cannot leave a phantom
  // gap. A live trailing reasoning segment still renders as "Thinking" and
  // therefore remains an ordering boundary.
  if (!hasTool || !hasVisibleThinking) return [item]

  const expanded: AgentEventItem[] = []
  let toolGroup: ToolItem[] = []
  let toolGroupStartIndex = -1

  const flushToolGroup = (groupEndIndex: number) => {
    if (toolGroup.length === 0) return
    expanded.push(createInterleavedToolGroupItem(
      item,
      toolGroup,
      toolGroupStartIndex,
      groupEndIndex,
      lastRenderableIndex,
    ))
    toolGroup = []
    toolGroupStartIndex = -1
  }

  for (let idx = 0; idx < item.items.length; idx += 1) {
    const interleavedItem = item.items[idx]
    if (interleavedItem.kind === 'tool') {
      if (toolGroup.length === 0) toolGroupStartIndex = idx
      toolGroup.push(interleavedItem)
      continue
    }

    const isVisibleThinking =
      interleavedItem.text.trim().length > 0 &&
      item.isActive &&
      idx === lastRenderableIndex
    if (!isVisibleThinking) continue

    flushToolGroup(idx - 1)
    expanded.push(createInterleavedThinkingItem(item, interleavedItem, true))
  }

  flushToolGroup(item.items.length - 1)
  return expanded.length > 0 ? expanded : [item]
}
