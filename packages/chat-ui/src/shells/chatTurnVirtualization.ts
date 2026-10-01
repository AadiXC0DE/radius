import type { ChatTextRenderManifest, ChatTurnRenderManifest } from '@inspector/chat-core'
import {
  CHAT_AGENT_RUN_ACTIONS_HEIGHT_PX,
  layoutChatFileSummaryHeight,
} from './chatTurnDeterministicLayout'

export { CHAT_AGENT_RUN_ACTIONS_HEIGHT_PX } from './chatTurnDeterministicLayout'

export type ChatVirtualRow = {
  key: string
  estimatedHeight: number
  measurementIdentity: string
  /** Agent-body reservation used by a rich-projection loading skeleton. */
  projectionPlaceholderHeight?: number
  projectionPlaceholderContentHeight?: number
}

export type ChatVirtualMeasurementSnapshot = {
  estimatedHeight: number
  measurementIdentity: string
}

export type ChatVirtualMeasuredHeightSnapshot = {
  height: number
  measurementIdentity: string
}

export type ChatVirtualLayoutSnapshot = {
  offsets: number[]
  rowKeys: string[]
  scrollTop: number
}

export const DEFAULT_CHAT_TURN_OVERSCAN_PX = 1_200
/** Fixed vertical footprint of the timestamp/copy action row beneath an agent run. */
export interface ChatTurnRenderManifestHeightOptions {
  includeAgentRunActions?: boolean
}

export function computeChatVirtualOffsets(heights: readonly number[]): number[] {
  const offsets = new Array<number>(heights.length + 1)
  offsets[0] = 0
  for (let index = 0; index < heights.length; index += 1) {
    offsets[index + 1] = offsets[index] + heights[index]
  }
  return offsets
}

export function findChatVirtualRowIndexAt(offsets: readonly number[], top: number): number {
  const rowCount = offsets.length - 1
  if (rowCount <= 0) return 0
  let low = 0
  let high = rowCount - 1
  while (low < high) {
    const middle = (low + high) >> 1
    if (offsets[middle + 1] <= top) {
      low = middle + 1
    } else {
      high = middle
    }
  }
  return low
}

export function findChatVirtualVisibleRange(
  offsets: readonly number[],
  scrollTop: number,
  viewportHeight: number,
  overscanPx = DEFAULT_CHAT_TURN_OVERSCAN_PX,
): { startIndex: number; endIndex: number } {
  const rowCount = offsets.length - 1
  if (rowCount <= 0) return { startIndex: 0, endIndex: -1 }
  const startIndex = findChatVirtualRowIndexAt(
    offsets,
    Math.max(0, scrollTop - overscanPx),
  )
  const endIndex = findChatVirtualRowIndexAt(
    offsets,
    Math.min(offsets[rowCount], scrollTop + viewportHeight + overscanPx),
  )
  return { startIndex, endIndex: Math.min(endIndex, rowCount - 1) }
}

/**
 * Select a data-preparation runway independently from the mounted DOM
 * overscan. Chat turns can take hundreds of milliseconds to project, so their
 * rich models must start loading several viewport lengths before the mounted
 * window reaches them. Keeping before/after distances separate lets the
 * caller spend most of that runway in the current scroll direction.
 */
export function findChatVirtualPrefetchRange(
  offsets: readonly number[],
  scrollTop: number,
  viewportHeight: number,
  beforePx: number,
  afterPx: number,
): { startIndex: number; endIndex: number } {
  const rowCount = offsets.length - 1
  if (rowCount <= 0) return { startIndex: 0, endIndex: -1 }
  const startIndex = findChatVirtualRowIndexAt(
    offsets,
    Math.max(0, scrollTop - Math.max(0, beforePx)),
  )
  const endIndex = findChatVirtualRowIndexAt(
    offsets,
    Math.min(
      offsets[rowCount],
      scrollTop + Math.max(0, viewportHeight) + Math.max(0, afterPx),
    ),
  )
  return { startIndex, endIndex: Math.min(endIndex, rowCount - 1) }
}

/**
 * Discard a measured height when the logical row changes presentation.
 *
 * Projection-to-rich hydration and disclosure-state changes both update the
 * measurement identity. Their deterministic estimate describes the incoming
 * subtree, while the retained measurement describes the outgoing subtree.
 * Reusing the old value clips or leaves blank space for a frame before
 * ResizeObserver catches up. Switching to the new deterministic geometry in
 * the same render avoids that stale-layout flash.
 */
export function dropStaleChatVirtualMeasurements(
  rows: readonly ChatVirtualRow[],
  previousMeasurements: Map<string, ChatVirtualMeasurementSnapshot>,
  measuredHeights: Map<string, ChatVirtualMeasuredHeightSnapshot>,
): boolean {
  let dropped = false
  const liveKeys = new Set<string>()
  for (const row of rows) {
    liveKeys.add(row.key)
    const previous = previousMeasurements.get(row.key)
    const measured = measuredHeights.get(row.key)
    if (
      previous
      && previous.measurementIdentity !== row.measurementIdentity
      && measured?.measurementIdentity !== row.measurementIdentity
    ) {
      dropped = measuredHeights.delete(row.key) || dropped
    }
    previousMeasurements.set(row.key, {
      estimatedHeight: row.estimatedHeight,
      measurementIdentity: row.measurementIdentity,
    })
  }

  for (const key of Array.from(previousMeasurements.keys())) {
    if (!liveKeys.has(key)) previousMeasurements.delete(key)
  }
  for (const key of Array.from(measuredHeights.keys())) {
    if (!liveKeys.has(key)) dropped = measuredHeights.delete(key) || dropped
  }
  return dropped
}

/**
 * Keep the same logical row and the same offset within that row at the top of
 * the viewport after rows are prepended or measured heights change.
 */
export function resolveChatVirtualAnchorScrollTop(
  previous: ChatVirtualLayoutSnapshot,
  nextOffsets: readonly number[],
  nextRowKeys: readonly string[],
): number | null {
  if (previous.rowKeys.length === 0 || nextRowKeys.length === 0) return null
  const anchorIndex = findChatVirtualRowIndexAt(previous.offsets, previous.scrollTop)
  const anchorKey = previous.rowKeys[anchorIndex]
  const nextIndex = nextRowKeys.indexOf(anchorKey)
  if (nextIndex < 0) return null

  const previousRowTop = previous.offsets[anchorIndex] ?? 0
  const offsetWithinAnchor = Math.max(0, previous.scrollTop - previousRowTop)
  const nextRowTop = nextOffsets[nextIndex] ?? 0
  const nextRowBottom = nextOffsets[nextIndex + 1] ?? nextRowTop
  return nextRowTop + Math.min(offsetWithinAnchor, Math.max(0, nextRowBottom - nextRowTop))
}

export function estimateWrappedTextLineCount(text: string, charactersPerLine: number): number {
  const safeCharactersPerLine = Math.max(1, Math.floor(charactersPerLine))
  if (!text) return 1
  let lineCount = 0
  for (const line of text.split('\n')) {
    lineCount += Math.max(1, Math.ceil(line.length / safeCharactersPerLine))
  }
  return lineCount
}

export function estimateChatTextRenderManifestHeight(
  manifest: ChatTextRenderManifest,
  charactersPerLine: number,
  lineHeight: number,
): number {
  const wrappedProseLines = Math.max(
    1,
    manifest.proseExplicitLineCount,
    Math.ceil(manifest.proseCharacterCount / Math.max(1, charactersPerLine)),
  )
  const codeHeight = manifest.codeBlockLineCounts.reduce((height, lineCount) => (
    height + Math.min(288, Math.max(1, lineCount) * 18 + 24) + 12
  ), 0)
  // Explicit blank lines already reserve most Markdown margin. Code-heavy
  // responses amplify that reservation because their capped block geometry is
  // also exact, so adding Markdown margin a second time makes those rows shrink
  // when the real response mounts. Prose-only surfaces still need the bounded
  // structural correction for paragraph/list/card spacing.
  const markdownSpacing = manifest.codeBlockLineCounts.length === 0
    ? Math.max(0, manifest.blockBreakCount ?? 0) * 8
      + Math.max(0, manifest.headingCount ?? 0) * 8
      + Math.max(0, manifest.listItemCount ?? 0) * 2
      + Math.max(0, manifest.tableRowCount ?? 0) * 4
    : 0
  return wrappedProseLines * lineHeight
    + codeHeight
    + manifest.imageCount * 180
    + markdownSpacing
}

/**
 * Estimate the eventual rich turn from main's string-free structural manifest.
 * Completed work is represented by disclosure headers; error blocks are open
 * by design, so their bounded text/tool geometry is included as well.
 */
export function estimateChatTurnRenderManifestHeight(
  value: unknown,
  charactersPerLine: number,
  options: ChatTurnRenderManifestHeightOptions = {},
): number | undefined {
  const manifest = value as (Omit<ChatTurnRenderManifest, 'version'> & { version: 1 | 2 }) | undefined
  if (!manifest || (manifest.version !== 1 && manifest.version !== 2)) return undefined
  if (!Array.isArray(manifest.finalAssistantBlocks)
    || !Array.isArray(manifest.topLevelStatusBlocks)
    || !Array.isArray(manifest.planDocumentBlocks)
    || !Array.isArray(manifest.workBlocks)
    || !Array.isArray(manifest.fileSummaryCounts)) return undefined

  let height = options.includeAgentRunActions === false
    ? 0
    : CHAT_AGENT_RUN_ACTIONS_HEIGHT_PX
  for (const block of manifest.finalAssistantBlocks) {
    height += 24 + estimateChatTextRenderManifestHeight(block, charactersPerLine, 24)
  }
  for (const block of manifest.topLevelStatusBlocks) {
    height += 24 + estimateChatTextRenderManifestHeight(block, charactersPerLine, 22)
  }
  for (const block of manifest.planDocumentBlocks) {
    height += 72 + estimateChatTextRenderManifestHeight(block, charactersPerLine, 22)
  }
  for (const block of manifest.workBlocks) {
    if (block.itemCount > 0) height += 52
    for (const pinned of block.pinnedStatusBlocks) {
      height += 24 + estimateChatTextRenderManifestHeight(pinned, charactersPerLine, 22)
    }
    if (block.hasError) {
      height += block.toolRowCount * 38
      for (const text of block.expandedTextBlocks) {
        height += 16 + estimateChatTextRenderManifestHeight(text, charactersPerLine, 20)
      }
    }
  }
  height += Math.max(0, manifest.contextCompactionCount) * 64
  height += Math.max(0, manifest.compactionToolCount) * 56
  for (const fileCount of manifest.fileSummaryCounts) {
    if (fileCount <= 0) continue
    height += layoutChatFileSummaryHeight(fileCount)
  }
  return Math.max(56, Math.ceil(height))
}
