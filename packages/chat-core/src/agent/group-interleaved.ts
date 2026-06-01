/**
 * Shared utility for grouping interleaved batches into the final item list.
 *
 * Used by IncrementalAgentProcessor so that batch-ordering logic (including
 * promoteBeforeKey) lives in one place.
 */

import type {
  InterleavedBatch,
  InterleavedExploreItem,
  AgentEventItem,
  ToolItem,
} from './output-types'

type BatchInfo = {
  runId: string
  batchIndex: number
  batch: InterleavedBatch
}

export interface GroupInterleavedOptions {
  /** Skip Bash tool items whose command arg is not yet populated */
  skipBashWithoutCommand?: boolean
}

/**
 * Merge interleaved batches into the flat item list in the correct order.
 *
 * Batches are interleaved with `items` based on key numbering. Two mechanisms
 * ensure correct placement:
 *
 * 1. `startKeyNum` ordering — batches whose startKeyNum is lower than an
 *    item's key number are emitted before that item.
 * 2. `promoteBeforeKey` — when the API sends text before thinking (e.g.
 *    `[text:"\n\n", thinking, text:"response"]`), the batch records the
 *    assistant key it should precede. This guarantees the thinking block
 *    renders before the assistant text even though the assistant has a
 *    lower key number.
 */
export function groupInterleavedBatches(
  items: AgentEventItem[],
  batchesByRunId: Map<string, InterleavedBatch[]>,
  toolsInInterleaved: Set<string>,
  options?: GroupInterleavedOptions,
): AgentEventItem[] {
  const grouped: AgentEventItem[] = []

  const allBatches: BatchInfo[] = []
  for (const [runId, batches] of batchesByRunId) {
    for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
      const batch = batches[batchIndex]
      if (batch.items.length > 0) {
        allBatches.push({ runId, batchIndex, batch })
      }
    }
  }
  allBatches.sort((a, b) => a.batch.startKeyNum - b.batch.startKeyNum)

  const emittedBatches = new Set<string>()

  const createInterleavedExplore = (info: BatchInfo): InterleavedExploreItem => {
    const { runId, batchIndex, batch } = info
    return {
      kind: 'interleaved-explore',
      key: `interleaved-explore-${runId}-${batchIndex}`,
      runId,
      // Clone so consumers (React.useMemo deps) see a fresh array reference
      // each rebuild. `batch.items` is mutated in place via `push`, which
      // would otherwise cause downstream useMemo([items]) to keep returning
      // its first cached value (e.g. '' when the batch had 0 tools).
      items: [...batch.items],
      isActive: !batch.isComplete,
      startedAtMs: batch.startedAtMs,
      completedAtMs: batch.completedAtMs,
    }
  }

  const emitPendingBatches = (beforeKeyNum: number) => {
    for (const info of allBatches) {
      const batchId = `${info.runId}-${info.batchIndex}`
      if (emittedBatches.has(batchId)) continue
      if (info.batch.startKeyNum < beforeKeyNum) {
        emittedBatches.add(batchId)
        grouped.push(createInterleavedExplore(info))
      }
    }
  }

  const emitPromotedBatches = (beforeKey: string) => {
    for (const info of allBatches) {
      if (info.batch.promoteBeforeKey !== beforeKey) continue
      const batchId = `${info.runId}-${info.batchIndex}`
      if (emittedBatches.has(batchId)) continue
      emittedBatches.add(batchId)
      grouped.push(createInterleavedExplore(info))
    }
  }

  const getKeyNum = (key: string): number => {
    const parts = key.split('-')
    return parseInt(parts[parts.length - 1] ?? '0', 10)
  }

  for (const item of items) {
    if (item.kind === 'tool' && toolsInInterleaved.has(item.key)) {
      emitPendingBatches(getKeyNum(item.key))
      continue
    }

    if (options?.skipBashWithoutCommand && item.kind === 'tool' && (item.toolName || '').toLowerCase() === 'bash') {
      const command = (((item as ToolItem).payload as Record<string, unknown>)?.args as Record<string, unknown>)?.command
      if (!command) continue
    }

    if (item.kind === 'thinking') {
      continue
    }

    emitPendingBatches(getKeyNum(item.key))

    if (item.kind === 'assistant') {
      emitPromotedBatches(item.key)
    }

    grouped.push(item)
  }

  for (const info of allBatches) {
    const batchId = `${info.runId}-${info.batchIndex}`
    if (!emittedBatches.has(batchId)) {
      emittedBatches.add(batchId)
      grouped.push(createInterleavedExplore(info))
    }
  }

  return grouped
}
