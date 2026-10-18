import {
  buildChatTextRenderManifest,
  type AgentRunEntry,
  type ChatTurnRenderManifest,
  type ChatTurnRenderSource,
} from '@inspector/chat-core'
import type { ChatTranscriptUserEntry } from '../contexts/ChatTranscriptUserEntry'
import { CHAT_TURN_LAYOUT_PLAN_VERSION, type ChatTurnLayoutPlan } from './chatTurnDeterministicLayout'

type SteeringEntry = Pick<ChatTranscriptUserEntry, 'questionReplies'>

/** Explicit event metadata wins; older journals need the matching answer bubble. */
export function isQuestionAnswerSteering(source: unknown, entry?: SteeringEntry | null): boolean {
  return source === 'question-answer' || (source === undefined && Boolean(entry?.questionReplies?.length))
}

type WorkBlock<Status> = {
  itemCount: number
  pinnedStatusBlocks: Status[]
  segments: Array<{ kind: 'work' } | { kind: 'reconnecting'; status: Status }
    | { kind: 'steering'; steerOrdinal: number; steeringSource?: string; status: Status }>
}

function resolveWorkBlocks<Status, Block extends WorkBlock<Status>>(
  blocks: Block[], entries: readonly SteeringEntry[], empty: Status, hasStatus: (status: Status) => boolean,
): Block[] {
  const resolved = blocks.map((block) => {
    let removedCount = 0
    const segments = block.segments.map((segment) => {
      if (segment.kind !== 'steering'
        || !isQuestionAnswerSteering(segment.steeringSource, entries[segment.steerOrdinal])
        || !hasStatus(segment.status)) return segment
      removedCount += 1
      return { ...segment, steeringSource: 'question-answer', status: empty }
    })
    if (!removedCount) return block
    return {
      ...block, segments, itemCount: Math.max(0, block.itemCount - removedCount),
      pinnedStatusBlocks: segments.flatMap((segment) => (
        segment.kind !== 'work' && hasStatus(segment.status) ? [segment.status] : []
      )).slice(0, 64),
    }
  })
  return resolved.some((block, index) => block !== blocks[index]) ? resolved : blocks
}

/** Keep precompiled geometry aligned when the full text source was evicted. */
function resolveLayoutPlan(
  plan: ChatTurnLayoutPlan | undefined,
  before: ChatTurnRenderManifest,
  after: ChatTurnRenderManifest,
): ChatTurnLayoutPlan | undefined {
  if (plan?.version !== CHAT_TURN_LAYOUT_PLAN_VERSION) return undefined
  const blocks = plan.blocks.map((block) => {
    if (block.kind !== 'work' || block.blockIndex === undefined) return block
    const previous = before.workBlocks[block.blockIndex]
    const next = after.workBlocks[block.blockIndex]
    if (!previous || !next || previous === next || !block.workSegmentHeights) return block
    const workSegmentHeights = block.workSegmentHeights.map((height, index) => (
      previous.segments[index] !== next.segments[index] ? 0 : height
    ))
    const removedHeight = block.workSegmentHeights.reduce((sum, height, index) => sum + height - workSegmentHeights[index], 0)
      + (previous.itemCount > 0 && next.itemCount === 0 ? 40 : 0)
    return { ...block, workSegmentHeights, height: block.height - removedHeight }
  })
  const removedHeight = plan.blocks.reduce((sum, block, index) => sum + block.height - blocks[index].height, 0)
  return removedHeight ? { ...plan, blocks, height: plan.height - removedHeight } : plan
}

/**
 * Resolve legacy answer markers once, after display-turn grouping has aligned
 * events with user bubbles. Both rich rendering and loading geometry consume
 * this same presentation, including manifests whose text source was evicted.
 */
export function resolveChatTurnSteeringPresentation(
  run: AgentRunEntry,
  entries: readonly SteeringEntry[],
): AgentRunEntry {
  let steerOrdinal = 0
  let changed = false
  const items = run.items.map((item) => {
    if (item.kind !== 'system') return item
    if (item.details?.projectionPending === true) {
      const source = item.details.projectionPendingRenderSource as ChatTurnRenderSource | undefined
      const manifest = item.details.projectionPendingRenderManifest as ChatTurnRenderManifest | undefined
      const sourceBlocks = source && resolveWorkBlocks(source.workBlocks, entries, '', (status) => Boolean(status))
      const manifestBlocks = manifest && resolveWorkBlocks(manifest.workBlocks, entries, buildChatTextRenderManifest(''),
        (status) => status.proseCharacterCount > 0)
      const resolvedSource = source && sourceBlocks !== source.workBlocks ? { ...source, workBlocks: sourceBlocks! } : source
      const resolvedManifest = manifest && manifestBlocks !== manifest.workBlocks ? { ...manifest, workBlocks: manifestBlocks! } : manifest
      if (resolvedSource === source && resolvedManifest === manifest) return item
      changed = true
      return { ...item, details: {
        ...item.details,
        ...(resolvedSource ? { projectionPendingRenderSource: resolvedSource } : {}),
        ...(resolvedManifest ? {
          projectionPendingRenderManifest: resolvedManifest,
          projectionPendingLayoutPlan: resolveLayoutPlan(
            item.details.projectionPendingLayoutPlan as ChatTurnLayoutPlan | undefined, manifest!, resolvedManifest,
          ),
        } : {}),
      } }
    }
    if (item.display !== 'status'
      || (item.presentation !== 'steering' && item.message.trim() !== 'Steered conversation')) return item
    const entry = entries[steerOrdinal++]
    if (item.details?.steeringSource !== undefined || !isQuestionAnswerSteering(undefined, entry)) return item
    changed = true
    return { ...item, details: { ...item.details, steeringSource: 'question-answer' } }
  })
  return changed ? { ...run, items } : run
}
