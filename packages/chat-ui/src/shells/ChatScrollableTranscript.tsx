/**
 * ChatScrollableTranscript - host-agnostic scrollable chat transcript.
 *
 * Lifted from `inspector/app/.../ChatMessageList.tsx` so both the desktop
 * Start Page chat and the browser-shell fullscreen chat can share the same
 * dim-undo / planning-gap / scroll-anchored layout.
 *
 * The host plugs in its own `UserMessage` and agent-item renderers via
 * render-prop slots; the transcript owns the rest.
 */
import * as React from 'react'

import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowUpRight, Box, ChevronDown, FileDiff, ChevronRight } from 'lucide-react'

import type {
  AgentEventItem,
  AgentRunEntry,
  InterleavedItem,
  InterleavedExploreItem,
  ThinkingSegment,
  ToolItem,
} from '@inspector/chat-core'

import { ContextCompactionDivider } from '../agent-items/ContextCompactionDivider'
import { AgentEventPayloadWrapper } from '../agent-items/AgentEventPayloadWrapper'
import { RollingDiffStats } from '../components/RollingDiffStats'
import { extractPlanDocumentPayload } from '../tools/PlanDocument/payload'
import { isCompactionTool } from '../tools/helpers'
import { ChatEmptyState } from './ChatEmptyState'
import { CopyAgentResponseButton } from './CopyAgentResponseButton'
import { PlanningTransition } from '../agent-items/PlanningTransition'
import {
  AgentStreamingContext,
  type AgentStreamingContextValue,
} from '../contexts/AgentStreamingContext'
import {
  ChatMessageEditingContext,
  type ChatMessageEditingState,
} from '../contexts/ChatMessageEditingContext'
import { UndoBaselineContext, type UndoBaseline } from '../contexts/UndoBaselineContext'
import {
  UserMessageEditingStateContext,
  type UserMessageEditingState,
} from '../contexts/UserMessageEditingStateContext'
import type { ChatTranscriptUserEntry } from '../contexts/ChatTranscriptUserEntry'
import { computePlanningStatusOverride } from '../helpers/computePlanningStatusOverride'
import { formatDurationShort } from '../helpers/streamingTextUtils'
import { fileContentFromToolContent, mergeToolResultDetails, toolContentToString } from '../helpers/toolViewUtils'
import type { SessionLifecycleLike } from '../UserMessage/UserMessage.types'
import { buildChatHistoryString } from './copyChatHistory'
import { setUserMessageEditingState } from './chatEditingStateCache'

type ChatReviewDiffDebugWindow = Window & {
  browserShell?: {
    debugLog?: (payload: {
      runId: string
      hypothesisId: string
      location: string
      message: string
      data: Record<string, unknown>
    }) => Promise<boolean>
  }
  __BROWSER_SHELL_CHAT_REVIEW_DIFF_DEBUG_ENABLED__?: boolean
}

const CHAT_REVIEW_DIFF_DEBUG_RUN_ID = 'chat-review-diff-v1'
const CHAT_REVIEW_DIFF_DEBUG_HYPOTHESIS_ID = 'review-last-turn-diff'

function logChatReviewDiffTranscript(stage: string, detail: Record<string, unknown> = {}): void {
  if (typeof window === 'undefined') return
  const debugWindow = window as ChatReviewDiffDebugWindow
  if (debugWindow.__BROWSER_SHELL_CHAT_REVIEW_DIFF_DEBUG_ENABLED__ !== true) return
  console.info('[browser-shell:chat-review-diff-debug]', stage, detail)
  const debugLog = debugWindow.browserShell?.debugLog
  if (typeof debugLog !== 'function') return
  void debugLog({
    runId: CHAT_REVIEW_DIFF_DEBUG_RUN_ID,
    hypothesisId: CHAT_REVIEW_DIFF_DEBUG_HYPOTHESIS_ID,
    location: `transcript:${stage}`,
    message: stage,
    data: {
      level: 'info',
      ...detail,
    },
  }).catch(() => {})
}

function fileChangeSummaryDebugDetails(files: ChatFileChangeSummaryFile[]): {
  fileCount: number
  filePaths: string[]
  additions: number
  deletions: number
} {
  return {
    fileCount: files.length,
    filePaths: files.map((file) => file.path).slice(0, 25),
    additions: files.reduce((total, file) => total + file.additions, 0),
    deletions: files.reduce((total, file) => total + file.deletions, 0),
  }
}

// ----------------------------------------------------------------------------
// Public API
// ----------------------------------------------------------------------------

export interface ChatScrollableTranscriptUserMessageRenderArgs {
  index: number
  isDimmed: boolean
  dimOpacity: number
  visualStyle: 'default' | 'inline-start'
  copyText?: string
  getCopyText?: () => string | undefined
}

export interface ChatTranscriptModelChangeEvent {
  key: string
  beforeUserMessageKey: string
  fromModelLabel: string
  toModelLabel: string
}

export interface ChatFileChangeSummaryFile {
  path: string
  projectPath?: string
  additions: number
  deletions: number
  displayDiffContent?: string
  diffContent?: string
  firstChangedLine?: number
}

export interface ChatFileChangeSummaryActionContext {
  run: AgentRunEntry
  turnId?: string
  files: ChatFileChangeSummaryFile[]
  additions: number
  deletions: number
  selectedFile?: ChatFileChangeSummaryFile
  selectedFilePath?: string
}

export interface ChatScrollableTranscriptProps<TUser extends ChatTranscriptUserEntry = ChatTranscriptUserEntry> {
  userMessageEntries: TUser[]
  agentRunEntries: AgentRunEntry[]
  modelChangeEvents?: readonly ChatTranscriptModelChangeEvent[]
  /** Render the host-specific UserMessage for one entry. */
  renderUserMessage: (entry: TUser, args: ChatScrollableTranscriptUserMessageRenderArgs) => React.ReactNode
  /** Render one agent item (tool, assistant text, thinking, system, etc.). */
  renderAgentItem: (item: AgentEventItem, isLast: boolean) => React.ReactNode
  /** Optional override for the empty state. Defaults to `<ChatEmptyState />`. */
  renderEmptyState?: () => React.ReactNode
  /** Optional render slot for a text-selection popup overlay (desktop only). */
  renderTextSelectionLayer?: (containerRef: React.RefObject<HTMLDivElement | null>) => React.ReactNode

  suppressEmptyState?: boolean
  visualStyle?: 'default' | 'inline-start'
  isAwaitingAgentEvent?: boolean
  isStreaming?: boolean
  isCompacting?: boolean
  sessionLifecycle?: SessionLifecycleLike
  refreshKey?: number
  scrollToBottomOnMount?: boolean
  /**
   * When `true`, the user-message bubble pins to the top of the viewport
   * while the agent response grows beneath it. Defaults to natural transcript
   * flow so existing hosts do not gain sticky positioning implicitly.
   */
  stickyUserMessage?: boolean
  onEditingStateChange?: (isEditing: boolean) => void
  onUndoFileChanges?: (context: ChatFileChangeSummaryActionContext) => void | Promise<void>
  onReviewFileChanges?: (context: ChatFileChangeSummaryActionContext) => void | Promise<void>
  fileChangeSummaryActionsDisabled?: boolean
  suppressAgentRunCopyButton?: boolean
  /**
   * Render only the most recent turn groups. Intended for hidden/background
   * chat surfaces where state should stay fresh but historical markdown/tool
   * rows should not keep reconciling on every stream tick.
   */
  renderWindow?: {
    maxTurnGroups: number
    label?: string
    /**
     * When set, the hidden-turns banner becomes a button that reveals more
     * earlier turns on demand (lazy-load) instead of mounting the whole
     * history at once. Used by foreground chats to bound the transcript's
     * DOM/V8 footprint while keeping older turns reachable.
     */
    onShowEarlier?: () => void
  }
  /**
   * Mount recent turn bodies first, then progressively mount older agent
   * bodies in small idle batches. This preserves the transcript structure
   * while keeping long visible chats from parsing all historical markdown
   * during the first paint.
   */
  deferHistoricalAgentContent?: {
    initialTailTurnGroups: number
    batchSize?: number
    batchDelayMs?: number
    placeholderMinHeight?: string
  }
  /**
   * Keep turn structure mounted while replacing agent bodies with cheap
   * placeholders. Intended for hidden/background chat surfaces: state can keep
   * updating, but hidden panes do not parse streaming markdown on every tick.
   */
  suspendAgentContent?: {
    placeholderMinHeight?: string
  }
}

// ----------------------------------------------------------------------------
// Internal types
// ----------------------------------------------------------------------------

type TranscriptItem<TUser extends ChatTranscriptUserEntry> =
  | { kind: 'user'; entry: TUser; order: number }
  | { kind: 'agent'; entry: AgentRunEntry; order: number }

interface TurnGroup<TUser extends ChatTranscriptUserEntry> {
  userEntry: TUser
  agentItem?: { kind: 'agent'; entry: AgentRunEntry }
  intraTurnUserEntries: TUser[]
}

interface StickyTranscriptMask {
  scrollTop: number
  height: number
  left: number
  right: number
  layoutKey: string
}

interface StickyTranscriptMaskMetrics {
  height: number
  left: number
  right: number
}

type TranscriptScrollAnchor =
  | { kind: 'bottom' }
  | { kind: 'turn'; key: string; offsetTop: number }

interface TranscriptLayoutContinuityState {
  renderWindowTurnCount: number | null
  hiddenDeferredAgentCount: number
  agentContentSuspended: boolean
}

const STICKY_TRANSCRIPT_MASK_DEFAULT_HEIGHT = 39
const STICKY_TRANSCRIPT_MASK_TOP_OVERSCAN = 10
const STICKY_TRANSCRIPT_MASK_BOTTOM_OVERHANG = 2
const EMPTY_MODEL_CHANGE_EVENTS: readonly ChatTranscriptModelChangeEvent[] = []
const MIN_RENDER_WINDOW_TURN_GROUPS = 1
const OFFSCREEN_TURN_GROUP_INTRINSIC_SIZE = 'auto 28rem'
const OFFSCREEN_TURN_GROUP_FALLBACK_HEIGHT_PX = 448
const MIN_MEASURED_TURN_GROUP_HEIGHT_PX = 1
const MIN_DEFERRED_AGENT_TAIL_TURN_GROUPS = 1
const DEFAULT_DEFERRED_AGENT_BATCH_SIZE = 4
const DEFAULT_DEFERRED_AGENT_BATCH_DELAY_MS = 80
const DEFAULT_DEFERRED_AGENT_PLACEHOLDER_MIN_HEIGHT = '18rem'
const DEFAULT_SUSPENDED_AGENT_PLACEHOLDER_MIN_HEIGHT = '10rem'

function ModelChangeDivider({
  event,
  visualStyle,
}: {
  event: ChatTranscriptModelChangeEvent
  visualStyle: 'default' | 'inline-start'
}) {
  return (
    <div
      data-chat-model-change-event="true"
      className={clsx(
        visualStyle === 'inline-start' ? 'px-0 py-4' : 'px-2 py-3',
        'flex items-center gap-3 text-[13px] leading-none text-neutral-500 dark:text-neutral-400',
      )}
      aria-label={`Model changed from ${event.fromModelLabel} to ${event.toModelLabel}`}
    >
      <div className="h-px min-w-0 flex-1 bg-neutral-200 dark:bg-neutral-800" />
      <div className="flex shrink-0 items-center gap-1.5">
        <Box className="size-4" strokeWidth={1.75} aria-hidden="true" />
        <span>
          Model changed from {event.fromModelLabel} to {event.toModelLabel}.
        </span>
      </div>
      <div className="h-px min-w-0 flex-1 bg-neutral-200 dark:bg-neutral-800" />
    </div>
  )
}

function parseTimestampMs(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (value instanceof Date) {
    const timestampMs = value.getTime()
    return Number.isFinite(timestampMs) ? timestampMs : undefined
  }
  if (typeof value === 'string') {
    const timestampMs = Date.parse(value)
    return Number.isFinite(timestampMs) ? timestampMs : undefined
  }
  return undefined
}

function maxTimestampMs(current: number | undefined, ...values: unknown[]): number | undefined {
  let next = current
  for (const value of values) {
    const timestampMs = parseTimestampMs(value)
    if (timestampMs === undefined) continue
    next = next === undefined ? timestampMs : Math.max(next, timestampMs)
  }
  return next
}

function getAgentItemLatestTimestampMs(item: AgentEventItem | InterleavedItem): number | undefined {
  let latest = maxTimestampMs(
    undefined,
    (item as { startedAtMs?: unknown }).startedAtMs,
    (item as { completedAtMs?: unknown }).completedAtMs,
  )

  if (item.kind === 'thinking') {
    for (const child of item.children ?? []) {
      latest = maxTimestampMs(latest, getAgentItemLatestTimestampMs(child))
    }
  } else if (item.kind === 'explore' || item.kind === 'interleaved-explore') {
    for (const child of item.items) {
      latest = maxTimestampMs(latest, getAgentItemLatestTimestampMs(child))
    }
  } else if (item.kind === 'tool') {
    for (const content of item.contentHistory ?? []) {
      latest = maxTimestampMs(latest, content.startedAtMs, content.completedAtMs)
    }
  }

  return latest
}

function getAgentRunLatestTimestampMs(run: AgentRunEntry): number | undefined {
  return run.items.reduce<number | undefined>(
    (latest, item) => maxTimestampMs(latest, getAgentItemLatestTimestampMs(item)),
    undefined,
  )
}

function getUserEntrySentAtMs(entry: ChatTranscriptUserEntry): number | undefined {
  return parseTimestampMs((entry as { sentAt?: unknown }).sentAt)
}

function formatTranscriptTime(timestampMs: number | undefined): string | null {
  if (timestampMs === undefined) return null
  return new Date(timestampMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function clampPositiveInteger(value: unknown, fallback: number, minimum = 1): number {
  const parsed = Math.floor(Number(value))
  if (!Number.isFinite(parsed) || parsed < minimum) return fallback
  return parsed
}

function scheduleDeferredAgentContentBatch(callback: () => void, delayMs: number): () => void {
  if (typeof window === 'undefined') return () => {}
  const scheduler = window as typeof window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number
    cancelIdleCallback?: (id: number) => void
  }

  if (typeof scheduler.requestIdleCallback === 'function') {
    const idleId = scheduler.requestIdleCallback(callback, { timeout: Math.max(delayMs, 120) })
    return () => scheduler.cancelIdleCallback?.(idleId)
  }

  const timer = window.setTimeout(callback, delayMs)
  return () => window.clearTimeout(timer)
}

interface DeferredAgentContentMountState {
  key: string
  hiddenCount: number
}

interface DeferredAgentContentWindowOptions {
  enabled: boolean
  candidateCount: number
  firstUserEntryKey: string | undefined
  tailTurnGroups: number
  batchSize: number
  batchDelayMs: number
}

function buildDeferredAgentContentKey({
  enabled,
  candidateCount,
  firstUserEntryKey,
  tailTurnGroups,
  batchSize,
  batchDelayMs,
}: DeferredAgentContentWindowOptions): string {
  if (!enabled || candidateCount <= 0) return ''
  return [
    firstUserEntryKey ?? '',
    tailTurnGroups,
    batchSize,
    batchDelayMs,
  ].join(':')
}

function useDeferredAgentContentHiddenCount({
  enabled,
  candidateCount,
  firstUserEntryKey,
  tailTurnGroups,
  batchSize,
  batchDelayMs,
}: DeferredAgentContentWindowOptions): number {
  const deferredAgentKey = React.useMemo(() => buildDeferredAgentContentKey({
    enabled,
    candidateCount,
    firstUserEntryKey,
    tailTurnGroups,
    batchSize,
    batchDelayMs,
  }), [
    batchDelayMs,
    batchSize,
    candidateCount,
    enabled,
    firstUserEntryKey,
    tailTurnGroups,
  ])
  const [mountState, setMountState] = React.useState<DeferredAgentContentMountState>({
    key: '',
    hiddenCount: 0,
  })
  const resolvedMountState = deferredAgentKey
    ? mountState.key === deferredAgentKey
      ? {
          key: deferredAgentKey,
          hiddenCount: Math.min(candidateCount, mountState.hiddenCount),
        }
      : {
          key: deferredAgentKey,
          hiddenCount: candidateCount,
        }
    : mountState
  const hiddenCount = deferredAgentKey ? resolvedMountState.hiddenCount : 0

  if (
    deferredAgentKey &&
    (mountState.key !== resolvedMountState.key || mountState.hiddenCount !== resolvedMountState.hiddenCount)
  ) {
    setMountState(resolvedMountState)
  }

  React.useEffect(() => {
    if (!deferredAgentKey || hiddenCount <= 0) return undefined
    return scheduleDeferredAgentContentBatch(() => {
      setMountState((current) => {
        if (current.key !== deferredAgentKey) return current
        const currentHiddenCount = Math.min(candidateCount, current.hiddenCount)
        const nextHiddenCount = Math.max(0, currentHiddenCount - batchSize)
        return nextHiddenCount === currentHiddenCount
          ? current
          : { key: current.key, hiddenCount: nextHiddenCount }
      })
    }, batchDelayMs)
  }, [
    batchDelayMs,
    batchSize,
    candidateCount,
    deferredAgentKey,
    hiddenCount,
  ])

  return hiddenCount
}

function resolveRenderWindowTurnCount(renderWindow: ChatScrollableTranscriptProps['renderWindow']): number | null {
  const maxTurnGroups = Math.floor(Number(renderWindow?.maxTurnGroups))
  if (!Number.isFinite(maxTurnGroups) || maxTurnGroups < MIN_RENDER_WINDOW_TURN_GROUPS) {
    return null
  }
  return maxTurnGroups
}

// ----------------------------------------------------------------------------
// AgentRunContent — wraps an agent run and shows the hover Copy button.
// ----------------------------------------------------------------------------

const AgentRunCopyButton: React.FC<{
  itemKey: string
  responseText: string
  dimmedClasses: string
  dimmedStyle?: React.CSSProperties
  visualStyle: 'default' | 'inline-start'
  timeLabel?: string | null
  suppressCopyResponseButton?: boolean
}> = ({
  itemKey,
  responseText,
  dimmedClasses,
  dimmedStyle,
  visualStyle,
  timeLabel,
  suppressCopyResponseButton = false,
}) => {
  const { isAwaitingAgentEvent, isCompacting, isStreaming, lastAgentRunKey } =
    React.useContext(AgentStreamingContext)

  const isPendingPlaceholder = itemKey === 'agent-pending-agent-run'
  const isMostRecentMessage = lastAgentRunKey === itemKey && !isPendingPlaceholder
  const isActiveMostRecentMessage = isMostRecentMessage && (isAwaitingAgentEvent || isCompacting || isStreaming)
  const showCopyButton = !isPendingPlaceholder && !isActiveMostRecentMessage && responseText.length > 0

  if (suppressCopyResponseButton) return null

  return (
    <div
      data-chat-agent-run-actions="true"
      data-chat-agent-run-actions-current={isMostRecentMessage ? 'true' : undefined}
      className={clsx(
        visualStyle === 'inline-start' ? 'pl-3.5 pr-2' : 'px-2',
        'pb-2 pt-1 flex items-center justify-start gap-1.5 text-xs text-neutral-400 transition-opacity duration-150 dark:text-neutral-500',
        dimmedClasses,
        {
          'opacity-100 pointer-events-auto': showCopyButton && isMostRecentMessage,
          'opacity-0 pointer-events-none group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100':
            showCopyButton && !isMostRecentMessage,
          'opacity-0 pointer-events-none': !showCopyButton,
        },
      )}
      style={dimmedStyle}
    >
      <CopyAgentResponseButton text={responseText} />
      {timeLabel ? (
        <span
          data-chat-agent-run-time="true"
          className="max-w-0 overflow-hidden whitespace-nowrap text-[13.5px] opacity-0 transition-[max-width,opacity] duration-150 group-hover:max-w-[5rem] group-hover:opacity-100 group-focus-within:max-w-[5rem] group-focus-within:opacity-100"
        >
          {timeLabel}
        </span>
      ) : null}
    </div>
  )
}

const AgentRunContent: React.FC<{
  itemKey: string
  responseText: string
  children: React.ReactNode
  dimmedClasses: string
  dimmedStyle?: React.CSSProperties
  visualStyle: 'default' | 'inline-start'
  timeLabel?: string | null
  scrollContainerRef: React.RefObject<HTMLDivElement | null>
  stickyMask: StickyTranscriptMask | null
  suppressCopyResponseButton?: boolean
  renderTrailingCopyButton?: boolean
}> = ({
  itemKey,
  responseText,
  children,
  dimmedClasses,
  dimmedStyle,
  visualStyle,
  timeLabel,
  scrollContainerRef,
  stickyMask,
  suppressCopyResponseButton = false,
  renderTrailingCopyButton = true,
}) => {
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const [maskStyle, setMaskStyle] = React.useState<React.CSSProperties | undefined>()

  React.useLayoutEffect(() => {
    const clearMaskStyle = () => {
      setMaskStyle((prev) => (prev === undefined ? prev : undefined))
    }
    const root = rootRef.current
    const container = scrollContainerRef.current
    if (!root || !container || !stickyMask) {
      clearMaskStyle()
      return
    }

    const rootRect = root.getBoundingClientRect()
    const containerRect = container.getBoundingClientRect()
    const rootTop = rootRect.top - containerRect.top + container.scrollTop
    const maskTop = stickyMask.scrollTop - STICKY_TRANSCRIPT_MASK_TOP_OVERSCAN
    const maskBottom = stickyMask.scrollTop + stickyMask.height + STICKY_TRANSCRIPT_MASK_BOTTOM_OVERHANG
    const localTop = Math.max(0, maskTop - rootTop)
    const localBottom = Math.min(rootRect.height, maskBottom - rootTop)

    if (localBottom <= 0 || localTop >= rootRect.height || localBottom <= localTop) {
      clearMaskStyle()
      return
    }

    const localLeft = Math.max(0, Math.min(rootRect.width, stickyMask.left - rootRect.left))
    const localRight = Math.max(
      localLeft,
      Math.min(rootRect.width, stickyMask.right - rootRect.left),
    )

    const start = `${localTop}px`
    const end = `${localBottom}px`
    const left = `${localLeft}px`
    const right = `${localRight}px`
    const verticalMask = `linear-gradient(to bottom, black 0px, black ${start}, transparent ${start}, transparent ${end}, black ${end}, black 100%)`
    const horizontalMask = `linear-gradient(to right, black 0px, black ${left}, transparent ${left}, transparent ${right}, black ${right}, black 100%)`
    const maskImage = `${verticalMask}, ${horizontalMask}`
    const nextMaskStyle = {
      maskImage,
      WebkitMaskImage: maskImage,
      maskRepeat: 'no-repeat',
      WebkitMaskRepeat: 'no-repeat',
      maskSize: '100% 100%',
      WebkitMaskSize: '100% 100%',
    }
    setMaskStyle((prev) => (
      prev?.maskImage === nextMaskStyle.maskImage &&
      prev.WebkitMaskImage === nextMaskStyle.WebkitMaskImage &&
      prev.maskRepeat === nextMaskStyle.maskRepeat &&
      prev.WebkitMaskRepeat === nextMaskStyle.WebkitMaskRepeat &&
      prev.maskSize === nextMaskStyle.maskSize &&
      prev.WebkitMaskSize === nextMaskStyle.WebkitMaskSize
        ? prev
        : nextMaskStyle
    ))
  }, [scrollContainerRef, stickyMask])

  return (
    <div ref={rootRef} className="group" style={maskStyle}>
      {children}
      {renderTrailingCopyButton ? (
        <AgentRunCopyButton
          itemKey={itemKey}
          responseText={responseText}
          dimmedClasses={dimmedClasses}
          dimmedStyle={dimmedStyle}
          visualStyle={visualStyle}
          timeLabel={timeLabel}
          suppressCopyResponseButton={suppressCopyResponseButton}
        />
      ) : null}
    </div>
  )
}

function getAgentItemStartedAtMs(item: AgentEventItem): number | undefined {
  if (
    (item.kind === 'thinking' || item.kind === 'interleaved-explore' || item.kind === 'tool' || item.kind === 'assistant') &&
    typeof item.startedAtMs === 'number'
  ) {
    return item.startedAtMs
  }
  return undefined
}

function getAgentItemCompletedAtMs(item: AgentEventItem): number | undefined {
  if (
    (item.kind === 'thinking' || item.kind === 'interleaved-explore' || item.kind === 'tool') &&
    typeof item.completedAtMs === 'number'
  ) {
    return item.completedAtMs
  }
  return undefined
}

function getWorkTiming(items: AgentEventItem[], isActive: boolean): {
  startedAtMs?: number
  completedAtMs?: number
} {
  let startedAtMs: number | undefined
  let completedAtMs: number | undefined

  for (const item of items) {
    const itemStartedAtMs = getAgentItemStartedAtMs(item)
    const itemCompletedAtMs = getAgentItemCompletedAtMs(item)
    if (itemStartedAtMs !== undefined) {
      startedAtMs = startedAtMs === undefined ? itemStartedAtMs : Math.min(startedAtMs, itemStartedAtMs)
    }
    if (itemCompletedAtMs !== undefined) {
      completedAtMs = completedAtMs === undefined ? itemCompletedAtMs : Math.max(completedAtMs, itemCompletedAtMs)
    }
  }

  if (isActive && startedAtMs !== undefined) {
    completedAtMs = undefined
  }

  return { startedAtMs, completedAtMs }
}

const TURN_WORKTREE_DIFF_TOOL_NAME = 'turnworktreediff'

function isTurnWorktreeDiffTool(item: ToolItem): boolean {
  return item.toolName?.trim().toLowerCase() === TURN_WORKTREE_DIFF_TOOL_NAME
}

/**
 * TurnWorktreeDiff is turn-finalization metadata used to build the file summary.
 * It arrives after the model's final assistant message, so rendering it as later
 * work would demote that message into the collapsed "Worked" disclosure.
 */
function isTurnWorktreeDiffSnapshotSurface(item: AgentEventItem): boolean {
  if (item.kind === 'tool') return isTurnWorktreeDiffTool(item)

  if (item.kind === 'explore') {
    return item.items.length > 0 && item.items.every(isTurnWorktreeDiffTool)
  }

  if (item.kind === 'interleaved-explore') {
    let hasSnapshotTool = false
    for (const child of item.items) {
      if (child.kind === 'thinking-segment') {
        if (child.text.trim()) return false
        continue
      }
      if (!isTurnWorktreeDiffTool(child)) return false
      hasSnapshotTool = true
    }
    return hasSnapshotTool
  }

  return false
}

function hasRenderableAgentItemSurface(item: AgentEventItem): boolean {
  if (isTurnWorktreeDiffSnapshotSurface(item)) return false

  switch (item.kind) {
    case 'assistant':
      return item.text.trim().length > 0
    case 'thinking':
      return item.text.trim().length > 0 || Boolean(item.children?.some(hasRenderableAgentItemSurface))
    case 'interleaved-explore':
      return item.items.some((interleavedItem) => {
        if (interleavedItem.kind === 'thinking-segment') {
          return interleavedItem.text.trim().length > 0
        }
        return hasRenderableAgentItemSurface(interleavedItem)
      })
    case 'explore':
      return item.items.some(hasRenderableAgentItemSurface)
    case 'system':
      return item.message.trim().length > 0
    case 'error':
      return item.message.trim().length > 0
    case 'log':
      return item.text.trim().length > 0
    case 'tool':
      return true
  }
}

/**
 * Compaction tool rows (Pi's PiCompaction, Claude Code's Compaction) are
 * context markers, not work: like the ContextCompactionDivider they stay
 * visible in the transcript instead of collapsing into "Worked for Xs".
 */
function isCompactionToolItem(item: AgentEventItem): boolean {
  return item.kind === 'tool' && isCompactionTool(item)
}

function isContextCompactionItem(item: AgentEventItem): boolean {
  if (item.kind !== 'system') return false
  const normalizedMessage = item.message.trim().toLowerCase()
  return (
    normalizedMessage === '[compacting]' ||
    normalizedMessage === '[compacted]' ||
    normalizedMessage === 'automatically compacting context' ||
    normalizedMessage === 'context automatically compacted'
  )
}

function isTranscriptStatusItem(item: AgentEventItem): boolean {
  return item.kind === 'system' && item.display === 'status'
}

function isSteeringTranscriptStatusItem(item: AgentEventItem): boolean {
  return (
    isTranscriptStatusItem(item) &&
    item.kind === 'system' &&
    (item.presentation === 'steering' || item.message.trim() === 'Steered conversation')
  )
}

function isReconnectTranscriptStatusItem(item: AgentEventItem): boolean {
  return (
    isTranscriptStatusItem(item) &&
    item.kind === 'system' &&
    item.presentation === 'reconnecting'
  )
}

/**
 * Plan documents (plan-mode proposals) are turn results, not work activity:
 * they must stay visible after the run completes instead of collapsing into
 * the "Worked for Xs" disclosure alongside tool calls.
 */
function isPlanDocumentItem(item: AgentEventItem): boolean {
  return item.kind === 'tool' && extractPlanDocumentPayload(item) !== null
}

function isLiveToolStatus(status: ToolItem['status']): boolean {
  return status === 'started' || status === 'streaming'
}

/**
 * True while the item contains a tool that is still running — e.g. a
 * background subagent row that outlives the text streamed after it. A block
 * holding such a tool must not read "Worked"/collapse, whatever its position.
 */
function workItemHasLiveTool(item: AgentEventItem): boolean {
  if (item.kind === 'tool') return isLiveToolStatus(item.status)
  if (item.kind === 'explore' || item.kind === 'interleaved-explore') {
    return item.items.some((child) => child.kind === 'tool' && isLiveToolStatus(child.status))
  }
  return false
}

function isSteeringTranscriptUserEntry(entry: ChatTranscriptUserEntry): boolean {
  return entry.delivery === 'steer'
}

function mergeAgentRunIntoTurn(
  existing: { kind: 'agent'; entry: AgentRunEntry } | undefined,
  next: { kind: 'agent'; entry: AgentRunEntry },
): { kind: 'agent'; entry: AgentRunEntry } {
  if (!existing) return { kind: 'agent', entry: next.entry }

  const turnId = next.entry.turnId ?? existing.entry.turnId
  return {
    kind: 'agent',
    entry: {
      ...existing.entry,
      ...next.entry,
      ...(turnId ? { turnId } : {}),
      items: [...existing.entry.items, ...next.entry.items],
    },
  }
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

function expandInterleavedWorkInArrivalOrder(item: AgentEventItem): AgentEventItem[] {
  if (item.kind !== 'interleaved-explore') return [item]
  let hasTool = false
  let hasThinking = false

  for (const interleavedItem of item.items) {
    if (interleavedItem.kind === 'tool') {
      hasTool = true
      continue
    }
    if (interleavedItem.text.trim()) hasThinking = true
  }

  if (!hasTool || !hasThinking) return [item]

  const expanded: AgentEventItem[] = []
  const lastRenderableIndex = getLastRenderableInterleavedIndex(item)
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

    flushToolGroup(idx - 1)

    if (interleavedItem.text.trim()) {
      expanded.push(createInterleavedThinkingItem(
        item,
        interleavedItem,
        item.isActive && idx === lastRenderableIndex,
      ))
    }
  }

  flushToolGroup(item.items.length - 1)
  return expanded.length > 0 ? expanded : [item]
}

function hasRenderableWorkSurface(item: AgentEventItem): boolean {
  // Transition notices stay in the collapsible work region alongside tool calls.
  if (isSteeringTranscriptStatusItem(item) || isReconnectTranscriptStatusItem(item)) return true
  return (
    hasRenderableAgentItemSurface(item) &&
    !isTranscriptStatusItem(item) &&
    !isContextCompactionItem(item) &&
    !isCompactionToolItem(item) &&
    !isPlanDocumentItem(item) &&
    item.kind !== 'assistant'
  )
}

function hasLaterRenderableWorkItem(
  items: AgentEventItem[],
  originalIdx: number,
  orderedIdx: number,
  orderedAgentItems: AgentEventItem[],
): boolean {
  for (let idx = orderedIdx + 1; idx < orderedAgentItems.length; idx += 1) {
    if (hasRenderableWorkSurface(orderedAgentItems[idx])) return true
  }

  for (let idx = originalIdx + 1; idx < items.length; idx += 1) {
    const laterItems = expandInterleavedWorkInArrivalOrder(items[idx])
    if (laterItems.some(hasRenderableWorkSurface)) return true
  }

  return false
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function extractToolPayload(item: ToolItem): {
  args: Record<string, unknown>
  success: Record<string, unknown>
  projectPath?: string
  streamingOutput?: string
} {
  const payload = isPlainObject(item.payload) ? item.payload : {}
  const result = isPlainObject(payload.result) ? payload.result : {}
  const mergedSuccess = mergeToolResultDetails(result.success)
  return {
    args: isPlainObject(payload.args) ? payload.args : {},
    success: isPlainObject(mergedSuccess) ? mergedSuccess : {},
    projectPath: typeof payload.projectPath === 'string' && payload.projectPath.trim()
      ? payload.projectPath.trim()
      : isPlainObject(mergedSuccess) && typeof mergedSuccess.projectPath === 'string' && mergedSuccess.projectPath.trim()
        ? mergedSuccess.projectPath.trim()
        : undefined,
    streamingOutput: typeof payload.streamingOutput === 'string' ? payload.streamingOutput : undefined,
  }
}

function isFileChangeTool(item: ToolItem): boolean {
  const payload = isPlainObject(item.payload) ? item.payload : {}
  const result = isPlainObject(payload.result) ? payload.result : {}
  // Canonical failed tool completions are projected as completed ToolItems
  // with result.error. Their write arguments are attempted paths, not diffs.
  if (result.error !== undefined && result.error !== null) return false

  const toolName = item.toolName?.toLowerCase() ?? ''
  return (
    item.tool?.kind === 'edit' ||
    item.tool?.kind === 'write' ||
    /(?:^|_)(write|create|edit|patch|applypatch|filechange)(?:$|_)/.test(toolName) ||
    toolName === 'str_replace' ||
    toolName === 'str_replace_editor' ||
    toolName === 'apply_diff'
  )
}

function countPatchLines(patch: string | undefined, prefix: '+' | '-'): number {
  if (!patch) return 0
  let count = 0
  for (const line of patch.split('\n')) {
    if (!line || line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue
    if (line.startsWith(prefix)) count += 1
  }
  return count
}

function getFileChangePath(args: Record<string, unknown>, success: Record<string, unknown>, index: number): string {
  const value =
    success.path ??
    args.path ??
    args.file_path ??
    args.filePath ??
    args.target_file ??
    args.targetFile
  return typeof value === 'string' && value.trim() ? value : `file-${index + 1}`
}

function contentLines(content: string): string[] {
  return (content.endsWith('\n') ? content.slice(0, -1) : content).split('\n')
}

function getFileChangeDiff(
  success: Record<string, unknown>,
  args: Record<string, unknown>,
  streamingOutput?: string,
): string | undefined {
  const explicitDiff =
    toolContentToString(success.patch) ||
    toolContentToString(success.diffString) ||
    toolContentToString(success.diff)
  if (explicitDiff) return explicitDiff

  const beforeContent = toolContentToString(success.beforeFullFileContent)
  const afterContent =
    toolContentToString(success.afterFullFileContent) ||
    fileContentFromToolContent(success.content) ||
    (success.newFile === true ? toolContentToString(args.content) : '')

  if (beforeContent && !afterContent) return contentLines(beforeContent).map((line) => `-${line}`).join('\n')
  if (!beforeContent && afterContent) return contentLines(afterContent).map((line) => `+${line}`).join('\n')
  return streamingOutput
}

function getFileChangeDisplayDiff(success: Record<string, unknown>): string | undefined {
  return toolContentToString(success.diff) ||
    toolContentToString(success.diffString) ||
    undefined
}

function getFileChangeLines(
  success: Record<string, unknown>,
  diff: string | undefined,
): { additions: number; deletions: number } {
  return {
    additions: typeof success.linesAdded === 'number'
      ? success.linesAdded
      : typeof success.additions === 'number'
        ? success.additions
        : countPatchLines(diff, '+'),
    deletions: typeof success.linesRemoved === 'number'
      ? success.linesRemoved
      : typeof success.deletions === 'number'
        ? success.deletions
        : countPatchLines(diff, '-'),
  }
}

function collectFileChangeTools(items: AgentEventItem[]): ToolItem[] {
  const tools: ToolItem[] = []

  const visit = (item: AgentEventItem | ToolItem): void => {
    if (item.kind === 'tool') {
      if (isFileChangeTool(item)) tools.push(item)
      return
    }

    if (item.kind === 'thinking') {
      for (const child of item.children ?? []) visit(child)
      return
    }

    if (item.kind === 'explore') {
      for (const child of item.items) visit(child)
      return
    }

    if (item.kind === 'interleaved-explore') {
      for (const child of item.items) {
        if (child.kind === 'tool') visit(child)
      }
    }
  }

  for (const item of items) visit(item)
  return tools
}

function normalizeChatFileChangePath(path: string, projectPath?: string): string | null {
  let normalized = path.trim().replace(/\\/g, '/')
  const isAbsolutePath = normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized)
  const normalizedProjectPath = projectPath?.trim().replace(/\\/g, '/').replace(/\/+$/, '') ?? ''
  if (normalizedProjectPath) {
    const comparablePath = normalized.replace(/^\/+/, '')
    const comparableProjectPath = normalizedProjectPath.replace(/^\/+/, '')
    if (comparablePath === comparableProjectPath || comparablePath.startsWith(`${comparableProjectPath}/`)) {
      normalized = comparablePath.slice(comparableProjectPath.length).replace(/^\/+/, '')
    } else if (isAbsolutePath) {
      return null
    }
  }
  return normalized || null
}

export function collectChatFileChanges(items: AgentEventItem[]): ChatFileChangeSummaryFile[] {
  const byPath = new Map<string, { file: ChatFileChangeSummaryFile; authoritative: boolean }>()

  const addFile = (file: ChatFileChangeSummaryFile, authoritative: boolean) => {
    const normalizedPath = normalizeChatFileChangePath(file.path, file.projectPath)
    if (!normalizedPath) return
    const normalizedFile = {
      ...file,
      path: normalizedPath,
    }
    const identity = `${normalizedFile.projectPath ?? ''}\0${normalizedFile.path}`
    const current = byPath.get(identity)
    if (!current || authoritative) {
      byPath.set(identity, { file: normalizedFile, authoritative })
      return
    }
    if (current.authoritative) return

    byPath.set(identity, {
      authoritative: false,
      file: {
        path: current.file.path,
        ...(current.file.projectPath ? { projectPath: current.file.projectPath } : {}),
        additions: current.file.additions + normalizedFile.additions,
        deletions: current.file.deletions + normalizedFile.deletions,
        displayDiffContent: [current.file.displayDiffContent, normalizedFile.displayDiffContent].filter(Boolean).join('\n'),
        diffContent: [current.file.diffContent, normalizedFile.diffContent].filter(Boolean).join('\n'),
        firstChangedLine: current.file.firstChangedLine ?? normalizedFile.firstChangedLine,
      },
    })
  }

  const fileChangeTools = collectFileChangeTools(items)
  const turnSnapshotTools = fileChangeTools.filter((tool) => {
    const { success } = extractToolPayload(tool)
    return success.snapshotScope === 'turn'
  })
  const summaryTools = turnSnapshotTools.length > 0
    ? [turnSnapshotTools[turnSnapshotTools.length - 1]]
    : fileChangeTools

  summaryTools.forEach((tool, toolIndex) => {
    const { args, success, projectPath, streamingOutput } = extractToolPayload(tool)
    const authoritative = isTurnWorktreeDiffTool(tool) || success.snapshotScope === 'turn'
    const files = Array.isArray(success.files)
      ? success.files.filter(isPlainObject)
      : []

    if (files.length > 0) {
      files.forEach((fileSuccess, fileIndex) => {
        const path = getFileChangePath(args, fileSuccess, fileIndex)
        const diffContent = getFileChangeDiff(fileSuccess, args, streamingOutput)
        const displayDiffContent = getFileChangeDisplayDiff(fileSuccess)
        const { additions, deletions } = getFileChangeLines(fileSuccess, diffContent)
        const firstChangedLine = typeof fileSuccess.firstChangedLine === 'number' ? fileSuccess.firstChangedLine : undefined
        addFile({
          path,
          ...(projectPath ? { projectPath } : {}),
          additions,
          deletions,
          displayDiffContent,
          diffContent,
          firstChangedLine,
        }, authoritative)
      })
      return
    }

    if (Array.isArray(success.files)) return

    const path = getFileChangePath(args, success, toolIndex)
    const diffContent = getFileChangeDiff(success, args, streamingOutput)
    const displayDiffContent = getFileChangeDisplayDiff(success)
    const { additions, deletions } = getFileChangeLines(success, diffContent)
    const firstChangedLine = typeof success.firstChangedLine === 'number' ? success.firstChangedLine : undefined
    addFile({
      path,
      ...(projectPath ? { projectPath } : {}),
      additions,
      deletions,
      displayDiffContent,
      diffContent,
      firstChangedLine,
    }, authoritative)
  })

  return Array.from(byPath.values(), ({ file }) => file).filter((file) => file.path.trim().length > 0)
}

function pluralFiles(count: number): string {
  return `${count} ${count === 1 ? 'file' : 'files'}`
}

const FILE_CHANGE_SUMMARY_VISIBLE_LIMIT = 3
const FILE_CHANGE_SUMMARY_EXPAND_TRANSITION = { duration: 0.15, ease: 'easeOut' } as const

const FileDeltaText: React.FC<{ additions?: number; deletions?: number }> = ({ additions = 0, deletions = 0 }) => (
  <RollingDiffStats linesAdded={additions} linesRemoved={deletions} className="font-normal" />
)

const FileChangesSummaryCard: React.FC<{
  run: AgentRunEntry
  files: ChatFileChangeSummaryFile[]
  onUndoFileChanges?: (context: ChatFileChangeSummaryActionContext) => void | Promise<void>
  onReviewFileChanges?: (context: ChatFileChangeSummaryActionContext) => void | Promise<void>
  actionsDisabled?: boolean
}> = ({ run, files, onReviewFileChanges, actionsDisabled = false }) => {
  const [isFileListExpanded, setIsFileListExpanded] = React.useState(false)
  const overflowListId = React.useId()
  const additions = React.useMemo(() => files.reduce((total, file) => total + file.additions, 0), [files])
  const deletions = React.useMemo(() => files.reduce((total, file) => total + file.deletions, 0), [files])
  const reviewDisabled = actionsDisabled || !onReviewFileChanges
  const reviewDisabledReason = actionsDisabled
    ? 'actions-disabled'
    : !onReviewFileChanges
      ? 'missing-review-handler'
      : null
  const actionContext = React.useMemo<ChatFileChangeSummaryActionContext>(
    () => ({ run, turnId: run.turnId, files, additions, deletions }),
    [additions, deletions, files, run],
  )

  React.useEffect(() => {
    logChatReviewDiffTranscript('review-button-state', {
      runId: run.runId,
      turnId: run.turnId ?? null,
      ...fileChangeSummaryDebugDetails(files),
      hasReviewHandler: Boolean(onReviewFileChanges),
      actionsDisabled,
      disabled: reviewDisabled,
      disabledReason: reviewDisabledReason,
      buttonCount: files.length + 2,
    })
  }, [
    actionsDisabled,
    files,
    onReviewFileChanges,
    reviewDisabled,
    reviewDisabledReason,
    run.runId,
    run.turnId,
  ])

  const handleReview = React.useCallback(() => {
    logChatReviewDiffTranscript('review-button-click', {
      source: 'summary',
      runId: run.runId,
      turnId: run.turnId ?? null,
      ...fileChangeSummaryDebugDetails(files),
      disabled: reviewDisabled,
      disabledReason: reviewDisabledReason,
    })
    void onReviewFileChanges?.(actionContext)
  }, [actionContext, files, onReviewFileChanges, reviewDisabled, reviewDisabledReason, run.runId, run.turnId])

  const handleReviewFile = React.useCallback((file: ChatFileChangeSummaryFile) => {
    logChatReviewDiffTranscript('review-button-click', {
      source: 'file-row',
      runId: run.runId,
      turnId: run.turnId ?? null,
      selectedFilePath: file.path,
      selectedFileAdditions: file.additions,
      selectedFileDeletions: file.deletions,
      ...fileChangeSummaryDebugDetails(files),
      disabled: reviewDisabled,
      disabledReason: reviewDisabledReason,
    })
    void onReviewFileChanges?.({
      ...actionContext,
      selectedFile: file,
      selectedFilePath: file.path,
    })
  }, [actionContext, files, onReviewFileChanges, reviewDisabled, reviewDisabledReason, run.runId, run.turnId])

  if (files.length === 0) return null

  const totalLabel = `Edited ${pluralFiles(files.length)}`
  const visibleFiles = files.slice(0, FILE_CHANGE_SUMMARY_VISIBLE_LIMIT)
  const overflowFiles = files.slice(FILE_CHANGE_SUMMARY_VISIBLE_LIMIT)
  const hiddenFileCount = overflowFiles.length
  const hasOverflowFiles = hiddenFileCount > 0

  const renderFileRow = (file: ChatFileChangeSummaryFile, showDivider: boolean) => (
    <div
      key={`${file.projectPath ?? ''}\0${file.path}`}
      className={clsx(showDivider && 'border-b border-neutral-200 dark:border-neutral-800')}
    >
      <button
        type="button"
        data-streaming-style-part="files-changed-row"
        className="flex min-h-9 w-full min-w-0 items-center justify-between gap-3 border-none bg-transparent px-3 text-left text-sm leading-5 text-neutral-900 transition-colors hover:bg-neutral-50 disabled:cursor-default disabled:hover:bg-transparent dark:text-neutral-100 dark:hover:bg-white/5"
        disabled={reviewDisabled}
        onClick={() => handleReviewFile(file)}
        aria-label={`Review changes in ${file.path}`}
      >
        <span data-streaming-style-part="files-changed-file" className="min-w-0 truncate">
          {file.path}
        </span>
        <FileDeltaText additions={file.additions} deletions={file.deletions} />
      </button>
    </div>
  )

  const moreFilesLabel = `Show ${hiddenFileCount} more ${hiddenFileCount === 1 ? 'file' : 'files'}`
  const toggleLabel = isFileListExpanded ? 'Collapse files' : moreFilesLabel

  return (
    <div
      data-streaming-style-part="files-changed-summary"
      className="overflow-hidden rounded-lg border border-neutral-200 bg-white text-sm leading-5 text-neutral-900 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
    >
      <div
        data-streaming-style-part="files-changed-summary-header"
        className="group/files-changed-header flex min-h-14 cursor-default select-none items-center justify-between gap-3 border-b border-neutral-200 px-3 py-2 transition-colors hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-white/5"
      >
        <button
          type="button"
          data-streaming-style-part="files-changed-summary-trigger"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 border-none bg-transparent p-0 text-left text-current disabled:cursor-default"
          disabled={reviewDisabled}
          onClick={handleReview}
          aria-label="Review file changes"
        >
          <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-neutral-50 text-neutral-600 dark:bg-neutral-900 dark:text-neutral-300">
            <FileDiff className="size-5" strokeWidth={1.8} />
          </div>
          <div className="min-w-0">
            <div data-streaming-style-part="files-changed-summary-total" className="truncate text-sm font-medium leading-5 text-neutral-900 dark:text-neutral-50">
              {totalLabel}
            </div>
            <div className="text-sm leading-5">
              {onReviewFileChanges ? (
                <>
                  <span className="group-hover/files-changed-header:hidden">
                    <FileDeltaText additions={additions} deletions={deletions} />
                  </span>
                  <span className="hidden items-center gap-1 text-neutral-500 group-hover/files-changed-header:inline-flex dark:text-neutral-400">
                    <span>Review changes</span>
                    <ArrowUpRight className="size-3.5" strokeWidth={1.8} />
                  </span>
                </>
              ) : (
                <FileDeltaText additions={additions} deletions={deletions} />
              )}
            </div>
          </div>
        </button>
        <div className="flex shrink-0 items-center gap-4 text-neutral-900 dark:text-neutral-100">
          <button
            type="button"
            data-streaming-style-part="files-changed-review"
            className="inline-flex min-h-7 items-center rounded-lg border border-neutral-200 bg-white px-2.5 text-sm leading-5 text-current shadow-[0_1px_1px_rgba(0,0,0,0.03)] transition-colors hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-35 dark:border-neutral-800 dark:bg-neutral-950 dark:hover:bg-neutral-900"
            disabled={reviewDisabled}
            onClick={handleReview}
            aria-label="Review file changes"
          >
            <span>Review</span>
          </button>
        </div>
      </div>

      <div>
        {visibleFiles.map((file, index) => (
          renderFileRow(file, hasOverflowFiles || index < visibleFiles.length - 1)
        ))}
        {isFileListExpanded && hasOverflowFiles ? (
          <motion.div
            id={overflowListId}
            data-streaming-style-part="files-changed-overflow"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            transition={FILE_CHANGE_SUMMARY_EXPAND_TRANSITION}
            style={{ overflow: 'hidden' }}
          >
            {overflowFiles.map((file) => renderFileRow(file, true))}
          </motion.div>
        ) : null}
        {hasOverflowFiles ? (
          <div>
            <button
              type="button"
              data-streaming-style-part="files-changed-more-toggle"
              aria-expanded={isFileListExpanded}
              aria-controls={isFileListExpanded ? overflowListId : undefined}
              className="flex min-h-9 w-full min-w-0 items-center gap-2 border-none bg-transparent px-3 text-left text-sm leading-5 text-neutral-600 transition-colors hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-neutral-300 dark:text-neutral-300 dark:hover:bg-white/5 dark:focus-visible:ring-neutral-700"
              onClick={() => setIsFileListExpanded((previous) => !previous)}
            >
              <span className="min-w-0 truncate">
                {toggleLabel}
              </span>
              <ChevronDown
                className={clsx(
                  'size-4 shrink-0 opacity-70 transition-transform duration-150',
                  isFileListExpanded && 'rotate-180',
                )}
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}

type WorkDisclosureSegment =
  | { kind: 'work'; key: string; node: React.ReactNode }
  | { kind: 'pinned'; key: string; node: React.ReactNode; className?: string }

const WorkedActivityDisclosure: React.FC<{
  workItems: AgentEventItem[]
  isActive: boolean
  defaultOpen: boolean
  hasError: boolean
  hasFollowingContent: boolean
  bodyClassName?: string
  segments: WorkDisclosureSegment[]
}> = ({ workItems, isActive, defaultOpen, hasError, hasFollowingContent, bodyClassName, segments }) => {
  const [open, setOpen] = React.useState(defaultOpen)
  const [activeNowMs, setActiveNowMs] = React.useState<number | undefined>(() => (isActive ? Date.now() : undefined))

  // While the turn is active the work block stays expanded and cannot be
  // collapsed; once it completes it auto-collapses but remains re-expandable.
  const wasActiveRef = React.useRef(isActive)
  React.useEffect(() => {
    const wasActive = wasActiveRef.current
    wasActiveRef.current = isActive

    if (isActive || hasError) {
      setOpen(true)
      return
    }

    if (wasActive) {
      // active -> done. The parent has, in this same render, reorganized the run
      // (the final answer is split out into its own block below this one). If we
      // collapse now, the reorg and the height animation land in the same frame
      // and framer never gets a painted expanded frame to animate *from*, so it
      // just snaps shut. Hold the work detail open for one painted frame so the
      // reorganized-but-still-expanded layout settles, then animate the drawer
      // closed on the next frame.
      setOpen(true)
      let secondRaf = 0
      const firstRaf = requestAnimationFrame(() => {
        secondRaf = requestAnimationFrame(() => setOpen(false))
      })
      return () => {
        cancelAnimationFrame(firstRaf)
        cancelAnimationFrame(secondRaf)
      }
    }

    setOpen(false)
    return undefined
  }, [hasError, isActive])

  React.useEffect(() => {
    if (!isActive) return
    setActiveNowMs(Date.now())
    const timer = window.setInterval(() => setActiveNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [isActive])

  const { startedAtMs, completedAtMs } = React.useMemo(
    () => getWorkTiming(workItems, isActive),
    [isActive, workItems],
  )
  const resolvedCompletedAtMs = completedAtMs ?? activeNowMs
  const durationMs =
    startedAtMs !== undefined && resolvedCompletedAtMs !== undefined
      ? Math.max(0, resolvedCompletedAtMs - startedAtMs)
      : undefined
  const isWorking = isActive && !completedAtMs
  const labelPrefix = isWorking ? 'Working' : hasError ? 'Failed' : 'Worked'
  let label = labelPrefix
  const displayDurationMs = isWorking ? Math.max(durationMs ?? 0, 1000) : durationMs
  if (displayDurationMs !== undefined && displayDurationMs >= 1000) {
    // Active turns still show a duration immediately, but use the same rounded
    // value completed turns will show so the label never steps backward.
    label = `${labelPrefix} for ${formatDurationShort(displayDurationMs)}`
  }

  // Active turns render a static, non-collapsible status header (no chevron).
  // Completed turns expose a re-expandable disclosure toggle instead.
  const isInteractive = !isActive
  const bodyVisible = isActive || open
  const shouldShowHeaderDivider = isActive
  const shouldShowFooterDivider = !isActive && hasFollowingContent

  return (
    <div
      data-streaming-style-part="worked-disclosure"
      className={clsx(
        'pb-2',
        shouldShowFooterDivider && 'border-b border-neutral-200/80 dark:border-neutral-800/80',
      )}
    >
      {isInteractive ? (
        <button
          type="button"
          data-streaming-style-part="worked-disclosure-button"
          aria-expanded={open}
          className="group/work inline-flex max-w-full cursor-pointer cursor-interaction items-center gap-1 text-left text-[15px] leading-6 text-neutral-500 transition-colors hover:text-neutral-800 focus-visible:outline-none dark:text-neutral-500 dark:hover:text-neutral-100"
          onClick={() => setOpen((prev) => !prev)}
        >
          <span data-streaming-style-part="worked-disclosure-title" className="min-w-0 truncate font-normal">
            {label}
          </span>
          <ChevronRight
            className={clsx(
              'size-4 shrink-0 text-current opacity-70 transition-transform duration-200',
              open && 'rotate-90',
            )}
            strokeWidth={1.8}
          />
        </button>
      ) : (
        <div
          data-streaming-style-part="worked-disclosure-status"
          className="inline-flex max-w-full items-center gap-1 text-[15px] leading-6 text-neutral-500 dark:text-neutral-500"
        >
          <span data-streaming-style-part="worked-disclosure-title" className="min-w-0 truncate font-normal">
            {label}
          </span>
        </div>
      )}

      {shouldShowHeaderDivider && (
        <div
          data-streaming-style-part="worked-disclosure-divider"
          className="mt-2 border-t border-neutral-200/80 dark:border-neutral-800/80"
        />
      )}

      {/* One header, multiple body segments. Work segments collapse as a drawer
          (shared toggle); pinned segments — steer bubbles and their steering
          boundary labels — stay visible, so the boundary always sits between
          the user message and the disclosure's footer divider. */}
      {segments.map((segment) =>
        segment.kind === 'pinned' ? (
          <div
            key={segment.key}
            data-streaming-style-part="worked-disclosure-pinned"
            className={segment.className}
          >
            {segment.node}
          </div>
        ) : (
          <AnimatePresence key={segment.key} initial={false}>
            {bodyVisible && (
              <motion.div
                key="body"
                data-streaming-style-part="worked-disclosure-body"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.5, ease: [0.19, 1, 0.22, 1] }}
                style={{ overflow: 'hidden' }}
              >
                <div className={clsx('mt-2', bodyClassName)}>
                  <div className="space-y-1">{segment.node}</div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        ),
      )}
    </div>
  )
}

// ----------------------------------------------------------------------------
// AgentMessageContent — render an agent run with planning transition.
// ----------------------------------------------------------------------------

interface AgentItemContentShellProps {
  agentItem: AgentEventItem
  isLast: boolean
  visualStyle: 'default' | 'inline-start'
  dimmedClasses: string
  dimmedStyle?: React.CSSProperties
  renderAgentItem: (item: AgentEventItem, isLast: boolean) => React.ReactNode
}

type AgentContentPlaceholderKind = 'deferred' | 'suspended'

// Distance (px) outside the viewport within which an agent item stays mounted.
// Generous so normal scrolling never reveals a culled placeholder, while a
// single very long turn (hundreds of assistant/tool items — the byte-heavy,
// turn-light crash profile) still unmounts the items the user has scrolled far
// past, freeing their DOM/V8 footprint.
const AGENT_ITEM_CULL_ROOT_MARGIN_PX = 1200
// Below this measured height culling is not worth the remount churn.
const AGENT_ITEM_CULL_MIN_HEIGHT_PX = 24

/**
 * Item-level off-screen culling.
 *
 * `content-visibility` (turn-group level) skips layout/paint for off-screen
 * turns but keeps their DOM and retained JS allocations resident. A single turn
 * with hundreds of items is one on-screen turn group, so that mechanism never
 * helps it. This hook unmounts an individual item once it scrolls far past the
 * viewport, replacing it with a fixed-height spacer, and remounts it when the
 * user scrolls back — true item-level virtualization.
 *
 * It only culls an item *after* it has been measured while on-screen, so the
 * reserved height is always exact and remounting never shifts the scroll
 * position. Items that have never been on-screen (and the live last item) are
 * left mounted.
 */
function useAgentItemOffscreenCulling(isLast: boolean): {
  ref: React.RefObject<HTMLDivElement | null>
  isMounted: boolean
  culledHeight: number | null
} {
  const ref = React.useRef<HTMLDivElement | null>(null)
  const measuredHeightRef = React.useRef(0)
  const [isMounted, setIsMounted] = React.useState(true)
  const [culledHeight, setCulledHeight] = React.useState<number | null>(null)

  // Measure the rendered height while mounted so we can reserve it on cull.
  React.useLayoutEffect(() => {
    if (!isMounted) return undefined
    const element = ref.current
    if (!element) return undefined
    const measure = () => {
      const height = element.offsetHeight
      if (height > 0) measuredHeightRef.current = height
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const resizeObserver = new ResizeObserver(measure)
    resizeObserver.observe(element)
    return () => resizeObserver.disconnect()
  }, [isMounted])

  // The live last item is always changing and on-screen; never cull it.
  React.useEffect(() => {
    if (isLast) {
      setIsMounted(true)
      return undefined
    }
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsMounted(true)
          } else if (measuredHeightRef.current >= AGENT_ITEM_CULL_MIN_HEIGHT_PX) {
            setCulledHeight(measuredHeightRef.current)
            setIsMounted(false)
          }
        }
      },
      {
        rootMargin: `${AGENT_ITEM_CULL_ROOT_MARGIN_PX}px 0px ${AGENT_ITEM_CULL_ROOT_MARGIN_PX}px 0px`,
      },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [isLast])

  return { ref, isMounted, culledHeight }
}

const AgentItemContentShell = React.memo(function AgentItemContentShell({
  agentItem,
  isLast,
  visualStyle,
  dimmedClasses,
  dimmedStyle,
  renderAgentItem,
}: AgentItemContentShellProps) {
  const { ref, isMounted, culledHeight } = useAgentItemOffscreenCulling(isLast)
  const rendered = isMounted ? renderAgentItem(agentItem, isLast) : null
  // Only bail out (render nothing) when mounted and there is genuinely nothing
  // to show. While culled we always render the height-reserving spacer.
  if (isMounted && !rendered) return null

  return (
    <div
      ref={ref}
      data-chat-agent-item-culled={isMounted ? undefined : 'true'}
      className={clsx(
        visualStyle === 'inline-start' ? 'pl-3.5 pr-2' : 'px-2',
        // Uniform vertical rhythm for every work item: bottom-only padding so
        // the gap between any two items (paired with the container's space-y-1)
        // is consistent. Block events previously used symmetric py-1.5, which
        // left a visibly larger gap after a collapsed tool row than after text.
        'pb-1',
        dimmedClasses,
      )}
      style={isMounted ? dimmedStyle : { ...dimmedStyle, height: culledHeight ?? undefined }}
    >
      {isMounted ? (
        <AgentEventPayloadWrapper item={agentItem}>
          {rendered}
        </AgentEventPayloadWrapper>
      ) : null}
    </div>
  )
})

function AgentContentPlaceholder({
  kind,
  visualStyle,
  minHeight,
}: {
  kind: AgentContentPlaceholderKind
  visualStyle: 'default' | 'inline-start'
  minHeight: string
}) {
  return (
    <div
      data-chat-deferred-agent-content={kind === 'deferred' ? 'true' : undefined}
      data-chat-suspended-agent-content={kind === 'suspended' ? 'true' : undefined}
      aria-hidden="true"
      className={clsx(
        visualStyle === 'inline-start' ? 'pl-3.5 pr-2' : 'px-2',
        'pb-2',
      )}
      style={{ minHeight }}
    />
  )
}

function AgentMessageContent<TUser extends ChatTranscriptUserEntry>({
  item,
  fileChangeSummaryRevision,
  dimmedClasses,
  dimmedStyle,
  visualStyle,
  onUndoFileChanges,
  onReviewFileChanges,
  fileChangeSummaryActionsDisabled,
  scrollContainerRef,
  stickyMask,
  renderAgentItem,
  intraTurnUserEntries,
  renderUserMessage,
  userMessageIndex,
  userMessageDimmed,
  userMessageDimOpacity,
  timeLabel,
  suppressCopyResponseButton = false,
}: {
  item: { kind: 'agent'; entry: AgentRunEntry }
  fileChangeSummaryRevision: string
  dimmedClasses: string
  dimmedStyle?: React.CSSProperties
  visualStyle: 'default' | 'inline-start'
  onUndoFileChanges?: (context: ChatFileChangeSummaryActionContext) => void | Promise<void>
  onReviewFileChanges?: (context: ChatFileChangeSummaryActionContext) => void | Promise<void>
  fileChangeSummaryActionsDisabled?: boolean
  scrollContainerRef: React.RefObject<HTMLDivElement | null>
  stickyMask: StickyTranscriptMask | null
  renderAgentItem: (item: AgentEventItem, isLast: boolean) => React.ReactNode
  intraTurnUserEntries: TUser[]
  renderUserMessage: (entry: TUser, args: ChatScrollableTranscriptUserMessageRenderArgs) => React.ReactNode
  userMessageIndex: number
  userMessageDimmed: boolean
  userMessageDimOpacity: number
  timeLabel?: string | null
  suppressCopyResponseButton?: boolean
}) {
  const { isAwaitingAgentEvent, isCompacting, isStreaming, lastAgentRunKey } = React.useContext(AgentStreamingContext)

  const itemCount = item.entry.items.length
  const itemKey = `agent-${item.entry.key}`
  const isLastAgentRun = lastAgentRunKey === itemKey
  const workShellClassName = clsx(
    visualStyle === 'inline-start' ? 'pl-3.5 pr-2' : 'px-2',
    'pb-2',
    dimmedClasses,
  )
  const lastAssistantTextIndex = React.useMemo(() => {
    for (let idx = item.entry.items.length - 1; idx >= 0; idx -= 1) {
      const agentItem = item.entry.items[idx]
      if (agentItem.kind === 'assistant' && agentItem.text.trim().length > 0) return idx
    }
    return -1
  }, [item.entry.items])
  // Contract: the `isLast` flag we pass to `renderAgentItem` is gated on
  // `isStreaming` here so callers can safely forward it as their own
  // `isStreaming` prop without re-anding it (and without taking a dep on
  // `isStreaming` in their `useCallback`). Browser-shell's `chat-surface.tsx`
  // relies on this — if you change this gating, audit consumers of
  // `renderAgentItem` for code shaped like `isStreaming={isLast}`.
  const renderedEntries: Array<{
    key: string | number
    content: React.ReactElement
    agentItem: AgentEventItem
    isWorkItem: boolean
  }> = []

  for (let originalIdx = 0; originalIdx < item.entry.items.length; originalIdx += 1) {
    const agentItem = item.entry.items[originalIdx]
    if (!hasRenderableAgentItemSurface(agentItem)) continue

    if (isContextCompactionItem(agentItem)) {
      const hasLaterVisibleActivity = item.entry.items
        .slice(originalIdx + 1)
        .some((laterItem) => !isContextCompactionItem(laterItem) && hasRenderableAgentItemSurface(laterItem))
      const isActiveCompaction =
        isLastAgentRun &&
        (isCompacting || (isStreaming && !hasLaterVisibleActivity))
      const itemReactKey = (agentItem as { key?: string }).key ?? originalIdx
      const content = (
        <div
          key={itemReactKey}
          className={clsx(
            visualStyle === 'inline-start' ? 'px-0 py-4' : 'px-2 py-3',
            dimmedClasses,
          )}
          style={dimmedStyle}
        >
          <ContextCompactionDivider state={isActiveCompaction ? 'active' : 'completed'} />
        </div>
      )

      renderedEntries.push({
        key: itemReactKey,
        content,
        agentItem,
        isWorkItem: false,
      })
      continue
    }

    const orderedAgentItems = expandInterleavedWorkInArrivalOrder(agentItem)

    for (let orderedIdx = 0; orderedIdx < orderedAgentItems.length; orderedIdx += 1) {
      const orderedAgentItem = orderedAgentItems[orderedIdx]
      if (!hasRenderableAgentItemSurface(orderedAgentItem)) continue

      const isLastOrderedItem = originalIdx === itemCount - 1 && orderedIdx === orderedAgentItems.length - 1

      // While the last run is actively streaming we cannot yet tell an interim
      // preamble apart from the real final answer — both are "the latest assistant
      // text with no work after it (yet)". Rendering it as standalone final text
      // now and then demoting it into the work block once a tool streams in is
      // exactly what causes the "text jumps below the Working header" bump. So
      // during active streaming nothing is final text: every assistant message
      // lives inside the Working block, and the true final answer only settles
      // out below the collapsed "Worked" block once the turn ends.
      const isFinalAssistantText =
        orderedAgentItem.kind === 'assistant' &&
        orderedAgentItem.text.trim().length > 0 &&
        (orderedAgentItem.isFinal || originalIdx === lastAssistantTextIndex) &&
        !hasLaterRenderableWorkItem(item.entry.items, originalIdx, orderedIdx, orderedAgentItems) &&
        !(isStreaming && isLastAgentRun)
      const itemReactKey = (orderedAgentItem as { key?: string }).key ?? `${originalIdx}-${orderedIdx}`
      const content = (
        <AgentItemContentShell
          key={itemReactKey}
          agentItem={orderedAgentItem}
          isLast={isStreaming && isLastAgentRun && isLastOrderedItem}
          visualStyle={visualStyle}
          dimmedClasses={dimmedClasses}
          dimmedStyle={dimmedStyle}
          renderAgentItem={renderAgentItem}
        />
      )

      renderedEntries.push({
        key: itemReactKey,
        content,
        agentItem: orderedAgentItem,
        isWorkItem:
          !isFinalAssistantText &&
          !isPlanDocumentItem(orderedAgentItem) &&
          !isCompactionToolItem(orderedAgentItem) &&
          // Steering and reconnect notices belong to the active work region;
          // other status notices (stopped, provider-backoff) stay top-level.
          (!isTranscriptStatusItem(orderedAgentItem) ||
            isSteeringTranscriptStatusItem(orderedAgentItem) ||
            isReconnectTranscriptStatusItem(orderedAgentItem)),
      })
    }
  }

  const workEntries = renderedEntries.filter((entry) => entry.isWorkItem)
  const finalEntries = renderedEntries.filter((entry) => !entry.isWorkItem)
  const finalAgentResponseParts: string[] = []
  for (const entry of finalEntries) {
    if (entry.agentItem.kind !== 'assistant') continue
    const responsePart = entry.agentItem.text.trim()
    if (responsePart) finalAgentResponseParts.push(responsePart)
  }
  const finalAgentResponseText = finalAgentResponseParts.join('\n\n')
  const hasFinalText = finalAgentResponseParts.length > 0
  const hasErrorWorkItem = workEntries.some((entry) => entry.agentItem.kind === 'error')
  const hasCompactionBoundary = finalEntries.some(
    (entry) => isContextCompactionItem(entry.agentItem) || isCompactionToolItem(entry.agentItem),
  )
  const fileChanges = React.useMemo(
    () => collectChatFileChanges(item.entry.items),
    [fileChangeSummaryRevision, item.entry.items],
  )
  const reviewSummaryAvailable = hasFinalText && fileChanges.length > 0

  React.useEffect(() => {
    if (!isLastAgentRun && fileChanges.length === 0) return
    const hasReviewHandler = isLastAgentRun && Boolean(onReviewFileChanges)
    logChatReviewDiffTranscript('review-summary-state', {
      runId: item.entry.runId,
      turnId: item.entry.turnId ?? null,
      itemKey,
      isLastAgentRun,
      isStreaming,
      hasFinalText,
      ...fileChangeSummaryDebugDetails(fileChanges),
      available: reviewSummaryAvailable,
      enabled: reviewSummaryAvailable && hasReviewHandler && !fileChangeSummaryActionsDisabled,
      hasReviewHandler,
      actionsDisabled: Boolean(fileChangeSummaryActionsDisabled),
      hiddenReason: reviewSummaryAvailable
        ? null
        : !hasFinalText
          ? 'waiting-for-final-text'
          : 'no-file-changes',
    })
  }, [
    fileChangeSummaryActionsDisabled,
    fileChanges,
    hasFinalText,
    isLastAgentRun,
    isStreaming,
    item.entry.runId,
    item.entry.turnId,
    itemKey,
    onReviewFileChanges,
    reviewSummaryAvailable,
  ])

  const fileChangeSummary = reviewSummaryAvailable
    ? (
        <div
          key={`${itemKey}-files-changed`}
          className={clsx(
            visualStyle === 'inline-start' ? 'pl-3.5 pr-2' : 'px-2',
            'pb-3 pt-1',
            dimmedClasses,
          )}
          style={dimmedStyle}
        >
          <FileChangesSummaryCard
            run={item.entry}
            files={fileChanges}
            onUndoFileChanges={isLastAgentRun ? onUndoFileChanges : undefined}
            onReviewFileChanges={isLastAgentRun ? onReviewFileChanges : undefined}
            actionsDisabled={fileChangeSummaryActionsDisabled}
          />
        </div>
      )
    : null

  const renderedItems: React.ReactNode[] = []
  type PendingWorkSegment =
    | { kind: 'work'; entry: (typeof renderedEntries)[number] }
    | { kind: 'pinned'; key: string; node: React.ReactNode }
    | { kind: 'boundary'; entry: (typeof renderedEntries)[number] }
  const pendingSegments: PendingWorkSegment[] = []
  let workBlockIndex = 0
  let nextIntraTurnUserEntryIndex = 0
  let lastRenderedContentKind: 'agent' | 'intra-turn-user' | null = null

  const lastWorkEntry = workEntries.length > 0 ? workEntries[workEntries.length - 1] : undefined

  const flushWorkEntries = (hasFollowingContent: boolean) => {
    if (pendingSegments.length === 0) return
    const segs = pendingSegments.splice(0, pendingSegments.length)
    const workEntriesInBlock = segs.flatMap((seg) =>
      seg.kind === 'work' || seg.kind === 'boundary' ? [seg.entry] : [])

    if (workEntriesInBlock.length === 0) {
      // Only pinned transition content accumulated (no work yet) — render top-level.
      for (const seg of segs) {
        if (seg.kind === 'pinned') {
          renderedItems.push(seg.node)
          lastRenderedContentKind = 'intra-turn-user'
        }
      }
      return
    }

    // The block holding the final work item stays "Working" (expanded) until the
    // turn actually ends — interim assistant text streaming in below it must not
    // flip it to "Worked"/collapsed. Earlier blocks superseded by later work do
    // collapse once their successor block exists — unless they still contain a
    // live tool (a background subagent keeps its block "Working" from a prior
    // position within the current run). Only the last run can be active: a
    // background row left 'started' by a cancelled turn must not re-expand its
    // block whenever a later turn streams. The isStreaming gate protects
    // against stuck-started items on history rehydration.
    const containsLastWorkEntry = lastWorkEntry !== undefined && workEntriesInBlock.includes(lastWorkEntry)
    const blockHasLiveToolChild = workEntriesInBlock.some((entry) => workItemHasLiveTool(entry.agentItem))
    const isActiveWorkBlock = isStreaming && isLastAgentRun && (containsLastWorkEntry || blockHasLiveToolChild)

    // Coalesce consecutive work entries into one collapsible body; pinned
    // transition content breaks the body run but keeps one shared header/toggle.
    const disclosureSegments: WorkDisclosureSegment[] = []
    let workRun: typeof workEntriesInBlock = []
    const flushWorkRun = () => {
      if (workRun.length === 0) return
      disclosureSegments.push({
        kind: 'work',
        key: `work-${workRun[0].key}`,
        node: workRun.map((entry) => entry.content),
      })
      workRun = []
    }
    for (const seg of segs) {
      if (seg.kind === 'work') {
        workRun.push(seg.entry)
      } else {
        flushWorkRun()
        disclosureSegments.push(seg.kind === 'boundary'
          ? {
              kind: 'pinned',
              key: `boundary-${seg.entry.key}`,
              node: seg.entry.content,
              // The disclosure shell already supplies the transcript inset;
              // cancel the boundary item's nested AgentItemContentShell inset.
              className: visualStyle === 'inline-start' ? '-ml-3.5 -mr-2' : '-mx-2',
            }
          : { kind: 'pinned', key: seg.key, node: seg.node })
      }
    }
    flushWorkRun()

    renderedItems.push(
      <div
        key={`${itemKey}-worked-${workBlockIndex++}`}
        className={workShellClassName}
        style={dimmedStyle}
      >
        <WorkedActivityDisclosure
          workItems={workEntriesInBlock.map((entry) => entry.agentItem)}
          isActive={isActiveWorkBlock}
          defaultOpen={isActiveWorkBlock}
          hasError={hasErrorWorkItem}
          hasFollowingContent={hasFollowingContent}
          bodyClassName={visualStyle === 'inline-start' ? '-ml-3.5 -mr-2' : '-mx-2'}
          segments={disclosureSegments}
        />
      </div>,
    )
    lastRenderedContentKind = 'agent'
  }

  const renderIntraTurnUserEntry = (entry: TUser): React.ReactNode => (
    <div
      key={`user-${entry.key}`}
      data-message-key={`user-${entry.key}`}
      className={clsx(
        visualStyle === 'inline-start' ? 'pl-2 pr-0.5 pb-2 pt-1' : 'px-1 pb-2',
        dimmedClasses,
      )}
      style={dimmedStyle}
    >
      {renderUserMessage(entry, {
        index: userMessageIndex,
        isDimmed: userMessageDimmed,
        dimOpacity: userMessageDimOpacity,
        visualStyle,
      })}
    </div>
  )

  const renderNextIntraTurnUserEntry = () => {
    const entry = intraTurnUserEntries[nextIntraTurnUserEntryIndex]
    if (!entry) return
    nextIntraTurnUserEntryIndex += 1
    renderedItems.push(renderIntraTurnUserEntry(entry))
    lastRenderedContentKind = 'intra-turn-user'
  }

  const takeNextIntraTurnUserEntry = (): TUser | null => {
    const entry = intraTurnUserEntries[nextIntraTurnUserEntryIndex]
    if (!entry) return null
    nextIntraTurnUserEntryIndex += 1
    return entry
  }

  // Pin status rows that mark an in-progress transition inside one continuous
  // work region. Steering additionally pins its user bubble; reconnecting stays
  // visible while the surrounding tool activity shares one Working/Worked
  // header and timer.
  for (const entry of renderedEntries) {
    if (entry.isWorkItem) {
      if (isSteeringTranscriptStatusItem(entry.agentItem)) {
        const bubble = takeNextIntraTurnUserEntry()
        if (bubble) {
          pendingSegments.push({
            kind: 'pinned',
            key: `user-${bubble.key}`,
            node: renderIntraTurnUserEntry(bubble),
          })
        }
        pendingSegments.push({ kind: 'boundary', entry })
        continue
      }
      if (isReconnectTranscriptStatusItem(entry.agentItem)) {
        pendingSegments.push({ kind: 'boundary', entry })
        continue
      }
      pendingSegments.push({ kind: 'work', entry })
      continue
    }

    flushWorkEntries(true)
    renderedItems.push(entry.content)
    lastRenderedContentKind = 'agent'
  }

  flushWorkEntries(Boolean(fileChangeSummary))
  // Steer bubbles whose "Steered conversation" notice has not arrived yet
  // (optimistic, pre-round-trip) render top-level at the tail.
  while (nextIntraTurnUserEntryIndex < intraTurnUserEntries.length) {
    renderNextIntraTurnUserEntry()
  }
  if (fileChangeSummary) {
    renderedItems.push(fileChangeSummary)
    lastRenderedContentKind = 'agent'
  }

  const hasIntraTurnUserEntries = intraTurnUserEntries.length > 0
  if (hasIntraTurnUserEntries && lastRenderedContentKind === 'agent') {
    renderedItems.push(
      <AgentRunCopyButton
        key={`${itemKey}-copy-response`}
        itemKey={itemKey}
        responseText={finalAgentResponseText}
        dimmedClasses={dimmedClasses}
        dimmedStyle={dimmedStyle}
        visualStyle={visualStyle}
        timeLabel={timeLabel}
        suppressCopyResponseButton={suppressCopyResponseButton}
      />,
    )
  }

  const showPlanningDuringGap = isLastAgentRun && (isAwaitingAgentEvent || isCompacting) && !hasCompactionBoundary

  return (
    <AgentRunContent
      itemKey={itemKey}
      responseText={finalAgentResponseText}
      dimmedClasses={dimmedClasses}
      dimmedStyle={dimmedStyle}
      visualStyle={visualStyle}
      timeLabel={timeLabel}
      scrollContainerRef={scrollContainerRef}
      stickyMask={stickyMask}
      suppressCopyResponseButton={suppressCopyResponseButton}
      renderTrailingCopyButton={!hasIntraTurnUserEntries}
    >
      <PlanningTransition
        hasContent={renderedItems.length > 0}
        isAwaitingMore={showPlanningDuringGap}
        planningShellClassName={workShellClassName}
        planningShellStyle={dimmedStyle}
      >
        {renderedItems}
      </PlanningTransition>
    </AgentRunContent>
  )
}

// ----------------------------------------------------------------------------
// TurnGroupContent — user message + agent run with dim/undo cascade.
// ----------------------------------------------------------------------------

interface TurnGroupContentProps<TUser extends ChatTranscriptUserEntry> {
  group: TurnGroup<TUser>
  agentFileChangeSummaryRevision: string
  index: number
  editingIndex: number | null
  undoBaseline: UndoBaseline | null
  minHeight?: number
  visualStyle: 'default' | 'inline-start'
  scrollContainerRef: React.RefObject<HTMLDivElement | null>
  stickyMask: StickyTranscriptMask | null
  isLastGroup: boolean
  stickyUserMessage: boolean
  measuredIntrinsicHeight?: number
  agentContentPlaceholderKind: AgentContentPlaceholderKind | null
  agentContentPlaceholderMinHeight: string
  animateUserMessageEntrance: boolean
  onUndoFileChanges?: (context: ChatFileChangeSummaryActionContext) => void | Promise<void>
  onReviewFileChanges?: (context: ChatFileChangeSummaryActionContext) => void | Promise<void>
  fileChangeSummaryActionsDisabled?: boolean
  suppressAgentRunCopyButton: boolean
  onTurnGroupMeasuredHeightChange: (key: string, height: number) => void
  onStickyMaskMetricsChange: (metrics: StickyTranscriptMaskMetrics) => void
  renderUserMessage: (entry: TUser, args: ChatScrollableTranscriptUserMessageRenderArgs) => React.ReactNode
  renderAgentItem: (item: AgentEventItem, isLast: boolean) => React.ReactNode
}

function resolveTurnGroupIntrinsicSize(measuredHeight: number | undefined): string {
  if (
    measuredHeight !== undefined &&
    Number.isFinite(measuredHeight) &&
    measuredHeight >= MIN_MEASURED_TURN_GROUP_HEIGHT_PX
  ) {
    return `auto ${Math.ceil(measuredHeight)}px`
  }
  return OFFSCREEN_TURN_GROUP_INTRINSIC_SIZE
}

/**
 * When a turn body is replaced by a suspended placeholder we must keep the turn
 * group occupying the same vertical space it had with real content, otherwise
 * the transcript collapses, the browser clamps `scrollTop`, and the saved scroll
 * anchor is corrupted on the next visibility flip.
 *
 * `containIntrinsicSize` (from `containOffscreen`) only reserves height while the
 * element is *off-screen*; `content-visibility: auto` lays the element out
 * normally once it is at/near the viewport — which is precisely where the user's
 * anchor sits. A real `min-height` reserves the measured height on-screen too, so
 * suspending is height-stable regardless of scroll position.
 */
function resolveSuspendedReservedHeight(measuredHeight: number | undefined): number | undefined {
  if (
    measuredHeight !== undefined &&
    Number.isFinite(measuredHeight) &&
    measuredHeight >= MIN_MEASURED_TURN_GROUP_HEIGHT_PX
  ) {
    return Math.ceil(measuredHeight)
  }
  return undefined
}

function measureTurnGroupElementHeight(element: HTMLElement): number {
  return Math.max(
    element.offsetHeight,
    element.getBoundingClientRect().height,
  )
}

function shouldContainOffscreenTurnGroup(
  isLastGroup: boolean,
  stickyUserMessage: boolean,
  measuredIntrinsicHeight: number | undefined,
): boolean {
  // Contain every off-screen turn from the first render. Gating this on
  // `measuredIntrinsicHeight !== undefined` delayed `content-visibility: auto`
  // until a turn had been measured once, so a long chat laid out and painted
  // *every* turn before virtualizing — a large first-render/scroll cost. Real
  // heights are recorded independently as turns pass through the viewport (see the
  // measurement IntersectionObserver), and `resolveTurnGroupIntrinsicSize` falls
  // back to a default until then, so immediate containment is safe.
  void measuredIntrinsicHeight
  return !isLastGroup && !stickyUserMessage
}

function buildTurnGroupStyle(
  minHeight: number | undefined,
  containOffscreen: boolean,
  measuredIntrinsicHeight: number | undefined,
): React.CSSProperties | undefined {
  if (!minHeight && !containOffscreen) return undefined
  return {
    ...(minHeight ? { minHeight } : {}),
    ...(containOffscreen
      ? {
          contentVisibility: 'auto',
          containIntrinsicSize: resolveTurnGroupIntrinsicSize(measuredIntrinsicHeight),
        }
      : {}),
  }
}

function TurnGroupContent<TUser extends ChatTranscriptUserEntry>({
  group,
  agentFileChangeSummaryRevision,
  index,
  editingIndex,
  undoBaseline,
  minHeight,
  visualStyle,
  scrollContainerRef,
  stickyMask,
  isLastGroup,
  stickyUserMessage,
  measuredIntrinsicHeight,
  agentContentPlaceholderKind,
  agentContentPlaceholderMinHeight,
  animateUserMessageEntrance,
  onUndoFileChanges,
  onReviewFileChanges,
  fileChangeSummaryActionsDisabled,
  suppressAgentRunCopyButton,
  onTurnGroupMeasuredHeightChange,
  onStickyMaskMetricsChange,
  renderUserMessage,
  renderAgentItem,
}: TurnGroupContentProps<TUser>) {
  const turnGroupRef = React.useRef<HTMLDivElement | null>(null)
  const stickyRef = React.useRef<HTMLDivElement | null>(null)
  const userMessageFrameRef = React.useRef<HTMLDivElement | null>(null)

  const isBelowEditing = editingIndex !== null && index > editingIndex
  const isBelowUndoBaseline =
    undoBaseline !== null &&
    (group.userEntry.turnIndex > undoBaseline.turnIndex ||
      (group.userEntry.turnIndex === undoBaseline.turnIndex && index > undoBaseline.listIndex))
  const isAgentContentAtUndoBaseline =
    undoBaseline !== null &&
    group.userEntry.turnIndex === undoBaseline.turnIndex &&
    index === undoBaseline.listIndex &&
    Boolean(group.agentItem)

  const isUserDimmed = isBelowEditing || isBelowUndoBaseline
  const isAgentDimmed = isBelowEditing || isBelowUndoBaseline || isAgentContentAtUndoBaseline
  const userDimmedOpacity = isBelowUndoBaseline ? 0.22 : isBelowEditing ? 0.4 : 1
  const agentDimmedOpacity =
    isBelowUndoBaseline || isAgentContentAtUndoBaseline ? 0.22 : isBelowEditing ? 0.4 : 1

  const userDimmedClasses = clsx('transition-opacity duration-150', {
    'pointer-events-none': isUserDimmed,
  })
  const userDimmedStyle = isUserDimmed ? { opacity: userDimmedOpacity } : undefined
  const agentDimmedClasses = clsx('transition-opacity duration-150', {
    'pointer-events-none': isAgentDimmed,
  })
  const agentDimmedStyle = isAgentDimmed ? { opacity: agentDimmedOpacity } : undefined

  const itemKey = `user-${group.userEntry.key}`
  const getTurnCopyText = React.useCallback(() => {
    return buildChatHistoryString(
      [group.userEntry],
      group.agentItem ? [group.agentItem.entry] : [],
    ) ?? undefined
  }, [group.agentItem, group.userEntry])
  const agentRunTimeLabel = React.useMemo(() => {
    if (!group.agentItem) return null
    return formatTranscriptTime(
      maxTimestampMs(
        getAgentRunLatestTimestampMs(group.agentItem.entry),
        getUserEntrySentAtMs(group.userEntry),
      ),
    )
  }, [group.agentItem, group.userEntry])
  const containOffscreen = shouldContainOffscreenTurnGroup(
    isLastGroup,
    stickyUserMessage,
    measuredIntrinsicHeight,
  )
  // A placeholder body (suspended/deferred) does not reflect the turn's real
  // height, so it must never overwrite the measured height the layout relies on.
  const isAgentContentPlaceheld = agentContentPlaceholderKind !== null
  const suspendedReservedHeight =
    agentContentPlaceholderKind === 'suspended'
      ? resolveSuspendedReservedHeight(measuredIntrinsicHeight)
      : undefined
  const effectiveMinHeight =
    suspendedReservedHeight !== undefined
      ? Math.max(minHeight ?? 0, suspendedReservedHeight)
      : minHeight
  const turnGroupStyle = React.useMemo(
    () => buildTurnGroupStyle(effectiveMinHeight, containOffscreen, measuredIntrinsicHeight),
    [containOffscreen, effectiveMinHeight, measuredIntrinsicHeight],
  )

  const reportTurnGroupHeight = React.useCallback((element: HTMLElement) => {
    const measuredHeight = measureTurnGroupElementHeight(element)
    if (measuredHeight >= MIN_MEASURED_TURN_GROUP_HEIGHT_PX) {
      onTurnGroupMeasuredHeightChange(group.userEntry.key, measuredHeight)
    }
  }, [group.userEntry.key, onTurnGroupMeasuredHeightChange])

  const setTurnGroupElement = React.useCallback((element: HTMLDivElement | null) => {
    turnGroupRef.current = element
    if (element && !containOffscreen && !isAgentContentPlaceheld) {
      reportTurnGroupHeight(element)
    }
  }, [containOffscreen, isAgentContentPlaceheld, reportTurnGroupHeight])

  React.useLayoutEffect(() => {
    if (containOffscreen || isAgentContentPlaceheld) return undefined
    const element = turnGroupRef.current
    if (!element) return undefined

    reportTurnGroupHeight(element)

    if (typeof ResizeObserver === 'undefined') return undefined
    const resizeObserver = new ResizeObserver(() => reportTurnGroupHeight(element))
    resizeObserver.observe(element)
    return () => resizeObserver.disconnect()
  }, [
    containOffscreen,
    isAgentContentPlaceheld,
    reportTurnGroupHeight,
  ])

  React.useLayoutEffect(() => {
    if (visualStyle !== 'inline-start' || !isLastGroup || !stickyUserMessage) return

    const stickyElement = stickyRef.current
    const userMessageFrame = userMessageFrameRef.current
    if (!stickyElement || !userMessageFrame) return

    let rafId: number | null = null

    const syncMaskHeight = () => {
      if (rafId !== null) return
      rafId = requestAnimationFrame(() => {
        rafId = null
        const stickyRect = stickyElement.getBoundingClientRect()
        const userMessageRect = userMessageFrame.getBoundingClientRect()
        const bubbleElement = userMessageFrame.querySelector<HTMLElement>(
          '[data-chat-user-message-bubble="true"]',
        )
        const bubbleRect = bubbleElement?.getBoundingClientRect() ?? userMessageRect
        const nextHeight = Math.max(
          0,
          Math.round(userMessageRect.bottom - stickyRect.top),
        )
        onStickyMaskMetricsChange({
          height: nextHeight,
          left: Math.round(bubbleRect.left),
          right: Math.round(bubbleRect.right),
        })
      })
    }

    syncMaskHeight()

    const resizeObserver = new ResizeObserver(syncMaskHeight)
    resizeObserver.observe(stickyElement)
    resizeObserver.observe(userMessageFrame)

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
      resizeObserver.disconnect()
    }
  }, [group.userEntry.key, isLastGroup, onStickyMaskMetricsChange, stickyUserMessage, visualStyle])

  return (
    <div
      ref={setTurnGroupElement}
      data-message-key={itemKey}
      data-chat-turn-group="true"
      data-chat-turn-offscreen-contained={containOffscreen ? 'true' : undefined}
      style={turnGroupStyle}
    >
      <div
        ref={stickyRef}
        className={clsx(
          stickyUserMessage && 'sticky top-0 z-10',
          visualStyle === 'inline-start' ? 'pl-2 pr-0.5 pb-1 pt-1.5' : 'px-1 pb-2',
          userDimmedClasses,
        )}
        style={userDimmedStyle}
      >
        <div
          ref={userMessageFrameRef}
          data-first-user-message-entrance={animateUserMessageEntrance ? '' : undefined}
          className={stickyUserMessage ? 'relative z-10' : undefined}
        >
          {renderUserMessage(group.userEntry, {
            index,
            isDimmed: isUserDimmed,
            dimOpacity: userDimmedOpacity,
            visualStyle,
            getCopyText: getTurnCopyText,
          })}
        </div>
      </div>

      {group.agentItem && agentContentPlaceholderKind ? (
        <AgentContentPlaceholder
          kind={agentContentPlaceholderKind}
          visualStyle={visualStyle}
          minHeight={agentContentPlaceholderMinHeight}
        />
      ) : group.agentItem ? (
        <AgentMessageContent
          item={group.agentItem}
          fileChangeSummaryRevision={agentFileChangeSummaryRevision}
          dimmedClasses={agentDimmedClasses}
          dimmedStyle={agentDimmedStyle}
          visualStyle={visualStyle}
          scrollContainerRef={scrollContainerRef}
          stickyMask={stickyMask}
          onUndoFileChanges={onUndoFileChanges}
          onReviewFileChanges={onReviewFileChanges}
          fileChangeSummaryActionsDisabled={fileChangeSummaryActionsDisabled}
          renderAgentItem={renderAgentItem}
          intraTurnUserEntries={group.intraTurnUserEntries}
          renderUserMessage={renderUserMessage}
          userMessageIndex={index}
          userMessageDimmed={isAgentDimmed}
          userMessageDimOpacity={agentDimmedOpacity}
          timeLabel={agentRunTimeLabel}
          suppressCopyResponseButton={suppressAgentRunCopyButton}
        />
      ) : null}
    </div>
  )
}

function areTurnGroupContentPropsEqual<TUser extends ChatTranscriptUserEntry>(
  prev: TurnGroupContentProps<TUser>,
  next: TurnGroupContentProps<TUser>,
): boolean {
  const agentEntryEqual =
    prev.group.agentItem?.entry === next.group.agentItem?.entry ||
    (
      prev.agentContentPlaceholderKind === 'suspended' &&
      next.agentContentPlaceholderKind === 'suspended' &&
      Boolean(prev.group.agentItem) === Boolean(next.group.agentItem)
    )

  return (
    prev.group.userEntry === next.group.userEntry &&
    agentEntryEqual &&
    prev.agentFileChangeSummaryRevision === next.agentFileChangeSummaryRevision &&
    prev.group.intraTurnUserEntries === next.group.intraTurnUserEntries &&
    prev.index === next.index &&
    prev.editingIndex === next.editingIndex &&
    prev.undoBaseline === next.undoBaseline &&
    prev.minHeight === next.minHeight &&
    prev.visualStyle === next.visualStyle &&
    prev.scrollContainerRef === next.scrollContainerRef &&
    prev.stickyMask === next.stickyMask &&
    prev.isLastGroup === next.isLastGroup &&
    prev.stickyUserMessage === next.stickyUserMessage &&
    prev.measuredIntrinsicHeight === next.measuredIntrinsicHeight &&
    prev.agentContentPlaceholderKind === next.agentContentPlaceholderKind &&
    prev.agentContentPlaceholderMinHeight === next.agentContentPlaceholderMinHeight &&
    prev.animateUserMessageEntrance === next.animateUserMessageEntrance &&
    prev.onUndoFileChanges === next.onUndoFileChanges &&
    prev.onReviewFileChanges === next.onReviewFileChanges &&
    prev.fileChangeSummaryActionsDisabled === next.fileChangeSummaryActionsDisabled &&
    prev.suppressAgentRunCopyButton === next.suppressAgentRunCopyButton &&
    prev.onTurnGroupMeasuredHeightChange === next.onTurnGroupMeasuredHeightChange &&
    prev.onStickyMaskMetricsChange === next.onStickyMaskMetricsChange &&
    prev.renderUserMessage === next.renderUserMessage &&
    prev.renderAgentItem === next.renderAgentItem
  )
}

const MemoizedTurnGroupContent = React.memo(
  TurnGroupContent,
  areTurnGroupContentPropsEqual,
) as typeof TurnGroupContent

// ----------------------------------------------------------------------------
// Scroll helpers
// ----------------------------------------------------------------------------

function isAtBottom(container: HTMLElement): boolean {
  const threshold = 50
  return container.scrollHeight - container.scrollTop - container.clientHeight <= threshold
}

function getTurnGroupKeyFromElement(element: HTMLElement): string | null {
  const messageKey = element.dataset.messageKey
  return messageKey?.startsWith('user-') ? messageKey.slice('user-'.length) : null
}

function getTurnGroupElementTop(container: HTMLElement, element: HTMLElement): number {
  const containerRect = container.getBoundingClientRect()
  const elementRect = element.getBoundingClientRect()
  return elementRect.top - containerRect.top + container.scrollTop
}

function readTranscriptScrollAnchor(container: HTMLElement): TranscriptScrollAnchor | null {
  if (isAtBottom(container)) return { kind: 'bottom' }

  const containerRect = container.getBoundingClientRect()
  let closestBeforeViewport: { key: string; top: number } | null = null

  for (const element of container.querySelectorAll<HTMLElement>('[data-chat-turn-group="true"]')) {
    const key = getTurnGroupKeyFromElement(element)
    if (!key) continue

    const elementRect = element.getBoundingClientRect()
    if (elementRect.bottom < containerRect.top) {
      closestBeforeViewport = {
        key,
        top: elementRect.top,
      }
      continue
    }

    return {
      kind: 'turn',
      key,
      offsetTop: elementRect.top - containerRect.top,
    }
  }

  return closestBeforeViewport
    ? {
        kind: 'turn',
        key: closestBeforeViewport.key,
        offsetTop: closestBeforeViewport.top - containerRect.top,
      }
    : null
}

function restoreTranscriptScrollAnchor(
  container: HTMLElement,
  anchor: TranscriptScrollAnchor,
): boolean {
  if (anchor.kind === 'bottom') {
    container.scrollTop = container.scrollHeight
    return true
  }

  const selectorKey = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(`user-${anchor.key}`)
    : `user-${anchor.key}`.replace(/"/g, '\\"')
  const element = container.querySelector<HTMLElement>(`[data-message-key="${selectorKey}"]`)
  if (!element) {
    return false
  }

  container.scrollTop = getTurnGroupElementTop(container, element) - anchor.offsetTop
  return true
}

function shouldRestoreTranscriptLayoutContinuity(
  previous: TranscriptLayoutContinuityState | null,
  next: TranscriptLayoutContinuityState,
): boolean {
  if (!previous || next.renderWindowTurnCount !== null) return false
  return previous.renderWindowTurnCount !== next.renderWindowTurnCount ||
    previous.hiddenDeferredAgentCount !== next.hiddenDeferredAgentCount ||
    previous.agentContentSuspended !== next.agentContentSuspended
}

function captureTranscriptScrollAnchor(
  container: HTMLElement,
  anchorRef: React.MutableRefObject<TranscriptScrollAnchor | null>,
  shouldAutoScrollRef: React.MutableRefObject<boolean>,
): void {
  const anchor = readTranscriptScrollAnchor(container)
  anchorRef.current = anchor
  shouldAutoScrollRef.current = anchor?.kind === 'bottom'
}

// ----------------------------------------------------------------------------
// Main component
// ----------------------------------------------------------------------------

export function ChatScrollableTranscript<TUser extends ChatTranscriptUserEntry = ChatTranscriptUserEntry>({
  userMessageEntries,
  agentRunEntries,
  modelChangeEvents = EMPTY_MODEL_CHANGE_EVENTS,
  renderUserMessage,
  renderAgentItem,
  renderEmptyState,
  renderTextSelectionLayer,
  suppressEmptyState = false,
  visualStyle = 'default',
  isAwaitingAgentEvent = false,
  isStreaming = false,
  isCompacting = false,
  sessionLifecycle,
  refreshKey,
  scrollToBottomOnMount = false,
  stickyUserMessage = false,
  suppressAgentRunCopyButton = false,
  onEditingStateChange,
  onUndoFileChanges,
  onReviewFileChanges,
  fileChangeSummaryActionsDisabled = false,
  renderWindow,
  deferHistoricalAgentContent,
  suspendAgentContent,
}: ChatScrollableTranscriptProps<TUser>) {
  const prevUserMessageCountRef = React.useRef<number>(0)
  const firstUserMessageEntranceKeyRef = React.useRef<string | null>(null)
  const prevCountsForUndoBaselineRef = React.useRef<{ user: number; agent: number }>({ user: 0, agent: 0 })
  const turnGroupMeasuredHeightByUserKeyRef = React.useRef<Map<string, number>>(new Map())

  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null)
  const shouldAutoScrollRef = React.useRef(true)
  const isAutoScrollingRef = React.useRef(false)
  // Position written by the last programmatic scroll while isAutoScrollingRef
  // was raised. A scroll event only counts as programmatic when the flag is up
  // AND the position matches this value — a coalesced event that also includes
  // user input lands elsewhere, so a user gesture is never mistaken for our own
  // write even while the streaming loop scrolls every frame.
  const lastProgrammaticScrollTopRef = React.useRef<number | null>(null)
  const prevScrollTopRef = React.useRef(0)
  const scrollInitializedRef = React.useRef(false)
  const lastRefreshKeyRef = React.useRef<number | undefined>(refreshKey)
  const pinnedScrollTopRef = React.useRef<number | null>(null)
  // While a continuity restore is settling we re-assert the saved anchor across a
  // few frames: off-screen turns lay out from their intrinsic-size estimate to
  // their real height just after we set `scrollTop`, which would otherwise leave
  // the anchor a few hundred px off. `isRestoringRef` makes the scroll handler
  // ignore these programmatic scrolls so they don't capture a half-settled anchor.
  const isRestoringRef = React.useRef(false)
  const restoreSettleRafRef = React.useRef<number | null>(null)
  const transcriptScrollAnchorRef = React.useRef<TranscriptScrollAnchor | null>(null)
  const renderWindowTurnCountRef = React.useRef<number | null>(null)
  // Tracks whether the initial deferred-agent mount phase is still in progress.
  // The per-scroll anchor scan is only consumed while a layout-continuity restore
  // can fire, so this ref lets handleScroll skip the heavy scan during steady
  // state. Updated every render once hiddenDeferredAgentCount is known.
  const hiddenDeferredAgentCountRef = React.useRef(0)
  const previousLayoutContinuityStateRef = React.useRef<TranscriptLayoutContinuityState | null>(null)
  const [lastGroupState, setLastGroupState] = React.useState<{ minHeight: number; seq: number }>({
    minHeight: 0,
    seq: 0,
  })
  const [stickyMaskScrollTop, setStickyMaskScrollTop] = React.useState(0)
  const [stickyMaskMetrics, setStickyMaskMetrics] = React.useState<StickyTranscriptMaskMetrics>({
    height: STICKY_TRANSCRIPT_MASK_DEFAULT_HEIGHT,
    left: 0,
    right: 0,
  })
  const [turnGroupMeasuredHeightVersion, bumpTurnGroupMeasuredHeightVersion] = React.useState(0)

  const [undoBaseline, setUndoBaseline] = React.useState<UndoBaseline | null>(null)

  React.useEffect(() => {
    if (visualStyle !== 'inline-start' || !stickyUserMessage) return
    const container = scrollContainerRef.current
    if (!container) return

    let rafId: number | null = null
    const syncMaskScrollTop = () => {
      if (rafId !== null) return
      rafId = requestAnimationFrame(() => {
        rafId = null
        setStickyMaskScrollTop((prev) => {
          const next = container.scrollTop
          return Math.abs(prev - next) < 0.5 ? prev : next
        })
      })
    }

    syncMaskScrollTop()
    container.addEventListener('scroll', syncMaskScrollTop, { passive: true })

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
      container.removeEventListener('scroll', syncMaskScrollTop)
    }
  }, [visualStyle, stickyUserMessage, userMessageEntries.length, agentRunEntries.length])

  React.useEffect(() => {
    const prev = prevCountsForUndoBaselineRef.current
    const next = { user: userMessageEntries.length, agent: agentRunEntries.length }

    const historyShrank = next.user < prev.user || next.agent < prev.agent
    const historyGrew = next.user > prev.user
    if (undoBaseline && (historyShrank || historyGrew)) {
      setUndoBaseline(null)
    }

    prevCountsForUndoBaselineRef.current = next
  }, [undoBaseline, userMessageEntries.length, agentRunEntries.length])

  // ----- Editing state shared via context -----

  const editingStateMapRef = React.useRef<Map<string, UserMessageEditingState>>(new Map())
  const [, setEditingStateUpdateCounter] = React.useState(0)

  const editingStateContextValue = React.useMemo(
    () => ({
      getEditingState: (messageKey: string) => editingStateMapRef.current.get(messageKey) ?? null,
      setEditingState: (messageKey: string, state: UserMessageEditingState | null) => {
        if (setUserMessageEditingState(editingStateMapRef.current, messageKey, state)) {
          setEditingStateUpdateCounter((prev) => prev + 1)
        }
      },
    }),
    [],
  )

  const requestedRenderWindowTurnCount = React.useMemo(
    () => resolveRenderWindowTurnCount(renderWindow),
    [renderWindow],
  )
  const [renderWindowAnchorCaptured, setRenderWindowAnchorCaptured] = React.useState(
    () => requestedRenderWindowTurnCount !== null,
  )
  const renderWindowTurnCount =
    requestedRenderWindowTurnCount !== null && renderWindowAnchorCaptured
      ? requestedRenderWindowTurnCount
      : null
  renderWindowTurnCountRef.current = renderWindowTurnCount

  React.useLayoutEffect(() => {
    if (requestedRenderWindowTurnCount === null) {
      if (renderWindowAnchorCaptured) setRenderWindowAnchorCaptured(false)
      return
    }

    if (renderWindowAnchorCaptured) return

    const container = scrollContainerRef.current
    if (container) {
      captureTranscriptScrollAnchor(container, transcriptScrollAnchorRef, shouldAutoScrollRef)
      prevScrollTopRef.current = container.scrollTop
    }

    setRenderWindowAnchorCaptured(true)
  }, [renderWindowAnchorCaptured, requestedRenderWindowTurnCount])

  const {
    groupedUserMessageEntries,
    groupedAgentRunEntries,
    hiddenTurnGroupCount,
    hiddenTurnGroupKeys,
  } = React.useMemo(() => {
    if (renderWindowTurnCount === null) {
      return {
        groupedUserMessageEntries: userMessageEntries,
        groupedAgentRunEntries: agentRunEntries,
        hiddenTurnGroupCount: 0,
        hiddenTurnGroupKeys: [] as string[],
      }
    }

    const topLevelUserEntries = userMessageEntries.filter((entry) => !isSteeringTranscriptUserEntry(entry))
    if (topLevelUserEntries.length <= renderWindowTurnCount) {
      return {
        groupedUserMessageEntries: userMessageEntries,
        groupedAgentRunEntries: agentRunEntries,
        hiddenTurnGroupCount: 0,
        hiddenTurnGroupKeys: [] as string[],
      }
    }

    const tailStartIndex = Math.max(0, topLevelUserEntries.length - renderWindowTurnCount)
    const anchor = transcriptScrollAnchorRef.current
    const anchorIndex = anchor?.kind === 'turn'
      ? topLevelUserEntries.findIndex((entry) => entry.key === anchor.key)
      : -1
    const renderStartIndex = anchorIndex >= 0
      ? Math.min(anchorIndex, tailStartIndex)
      : tailStartIndex
    const hiddenTopLevelEntries = topLevelUserEntries.slice(0, renderStartIndex)
    const renderedTopLevelEntries = topLevelUserEntries.slice(renderStartIndex)
    const renderedTurnIndexes = new Set(renderedTopLevelEntries.map((entry) => entry.turnIndex))

    return {
      groupedUserMessageEntries: userMessageEntries.filter((entry) => renderedTurnIndexes.has(entry.turnIndex)),
      groupedAgentRunEntries: agentRunEntries.filter((entry) => renderedTurnIndexes.has(
        entry.origin === 'agent'
          ? entry.parentTurnIndex ?? entry.turnIndex
          : entry.turnIndex,
      )),
      hiddenTurnGroupCount: topLevelUserEntries.length - renderedTopLevelEntries.length,
      hiddenTurnGroupKeys: hiddenTopLevelEntries.map((entry) => entry.key),
    }
  }, [agentRunEntries, renderWindowTurnCount, userMessageEntries])

  const renderWindowSpacerHeight = React.useMemo(() => {
    void turnGroupMeasuredHeightVersion
    if (hiddenTurnGroupKeys.length === 0) return 0
    const heightByUserKey = turnGroupMeasuredHeightByUserKeyRef.current
    return hiddenTurnGroupKeys.reduce((total, key) => {
      return total + (heightByUserKey.get(key) ?? OFFSCREEN_TURN_GROUP_FALLBACK_HEIGHT_PX)
    }, 0)
  }, [hiddenTurnGroupKeys, turnGroupMeasuredHeightVersion])

  // ----- Build combined sorted items and turn groups -----

  const allItems = React.useMemo<TranscriptItem<TUser>[]>(() => {
    const topLevelUserEntries = groupedUserMessageEntries.filter((entry) => !isSteeringTranscriptUserEntry(entry))
    const items: TranscriptItem<TUser>[] = [
      ...topLevelUserEntries.map((entry, order) => ({ kind: 'user' as const, entry, order })),
      ...groupedAgentRunEntries.map((entry, order) => ({ kind: 'agent' as const, entry, order })),
    ]

    items.sort((a, b) => {
      const turnIndexA = a.entry.turnIndex
      const turnIndexB = b.entry.turnIndex
      if (turnIndexA === turnIndexB) {
        if (a.kind === 'user' && b.kind === 'user') {
          return a.entry.messageIndex - b.entry.messageIndex
        }
        if (a.kind === 'agent' && b.kind === 'agent') {
          return a.order - b.order
        }
        return a.kind === 'user' ? -1 : 1
      }
      return turnIndexA - turnIndexB
    })

    if (userMessageEntries.length > 0) {
      const lastUserTurnIndex = userMessageEntries[userMessageEntries.length - 1].turnIndex
      const placeholderTurnIndex = sessionLifecycle?.activeTurnIndex ?? lastUserTurnIndex
      const agentRunForPlaceholderTurn = groupedAgentRunEntries.find(
        (run) => run.turnIndex === placeholderTurnIndex,
      )
      const hasAgentRunWithContent = agentRunForPlaceholderTurn && agentRunForPlaceholderTurn.items.length > 0
      const shouldShowPlaceholder =
        sessionLifecycle?.phase === 'preflighting' ||
        sessionLifecycle?.phase === 'submitted' ||
        isAwaitingAgentEvent ||
        isCompacting ||
        (isStreaming && !hasAgentRunWithContent)

      if (shouldShowPlaceholder && !hasAgentRunWithContent) {
        items.push({
          kind: 'agent',
          order: groupedAgentRunEntries.length,
          entry: {
            key: 'pending-agent-run',
            runId: 'pending',
            turnIndex: placeholderTurnIndex,
            items: [],
          },
        })
      }
    }

    return items
  }, [
    groupedUserMessageEntries,
    groupedAgentRunEntries,
    userMessageEntries,
    isAwaitingAgentEvent,
    isCompacting,
    isStreaming,
    sessionLifecycle,
  ])

  const turnGroups = React.useMemo<TurnGroup<TUser>[]>(() => {
    const groups: TurnGroup<TUser>[] = []
    const intraTurnUserEntriesByTurn = new Map<number, TUser[]>()

    for (const entry of groupedUserMessageEntries) {
      if (!isSteeringTranscriptUserEntry(entry)) continue
      const entries = intraTurnUserEntriesByTurn.get(entry.turnIndex) ?? []
      entries.push(entry)
      intraTurnUserEntriesByTurn.set(entry.turnIndex, entries)
    }

    for (const entries of intraTurnUserEntriesByTurn.values()) {
      entries.sort((a, b) => a.messageIndex - b.messageIndex)
    }

    for (const item of allItems) {
      if (item.kind === 'user') {
        groups.push({
          userEntry: item.entry,
          intraTurnUserEntries: intraTurnUserEntriesByTurn.get(item.entry.turnIndex) ?? [],
        })
      } else if (item.kind === 'agent') {
        const targetTurnIndex = item.entry.origin === 'agent'
          ? item.entry.parentTurnIndex
          : item.entry.turnIndex
        let existingGroup: TurnGroup<TUser> | undefined
        if (targetTurnIndex !== undefined) {
          for (let groupIndex = groups.length - 1; groupIndex >= 0; groupIndex -= 1) {
            if (groups[groupIndex].userEntry.turnIndex === targetTurnIndex) {
              existingGroup = groups[groupIndex]
              break
            }
          }
        }
        // Older journaled agent turns predate parentTurnIndex. They still belong
        // to the latest user turn before their own synthetic turn index.
        if (!existingGroup && item.entry.origin === 'agent') {
          for (let groupIndex = groups.length - 1; groupIndex >= 0; groupIndex -= 1) {
            if (groups[groupIndex].userEntry.turnIndex < item.entry.turnIndex) {
              existingGroup = groups[groupIndex]
              break
            }
          }
        }
        if (existingGroup) {
          existingGroup.agentItem = mergeAgentRunIntoTurn(existingGroup.agentItem, item)
        }
      }
    }

    return groups
  }, [allItems, groupedUserMessageEntries])

  const modelChangeEventsByUserKey = React.useMemo(() => {
    const eventsByUserKey = new Map<string, ChatTranscriptModelChangeEvent>()
    for (const event of modelChangeEvents) {
      eventsByUserKey.set(event.beforeUserMessageKey, event)
    }
    return eventsByUserKey
  }, [modelChangeEvents])

  const renderedTurnGroups = turnGroups
  const activeHistoricalAgentDeferral = suspendAgentContent ? undefined : deferHistoricalAgentContent
  const shouldDeferHistoricalAgentContent = Boolean(activeHistoricalAgentDeferral)
  const deferredAgentTailTurnGroups = activeHistoricalAgentDeferral
    ? clampPositiveInteger(
      activeHistoricalAgentDeferral.initialTailTurnGroups,
      MIN_DEFERRED_AGENT_TAIL_TURN_GROUPS,
      MIN_DEFERRED_AGENT_TAIL_TURN_GROUPS,
    )
    : 0
  const deferredAgentBatchSize = activeHistoricalAgentDeferral
    ? clampPositiveInteger(
      activeHistoricalAgentDeferral.batchSize,
      DEFAULT_DEFERRED_AGENT_BATCH_SIZE,
      1,
    )
    : DEFAULT_DEFERRED_AGENT_BATCH_SIZE
  const deferredAgentBatchDelayMs = activeHistoricalAgentDeferral
    ? clampPositiveInteger(
      activeHistoricalAgentDeferral.batchDelayMs,
      DEFAULT_DEFERRED_AGENT_BATCH_DELAY_MS,
      0,
    )
    : DEFAULT_DEFERRED_AGENT_BATCH_DELAY_MS
  const deferredAgentPlaceholderMinHeight =
    deferHistoricalAgentContent?.placeholderMinHeight ?? DEFAULT_DEFERRED_AGENT_PLACEHOLDER_MIN_HEIGHT
  const suspendedAgentPlaceholderMinHeight =
    suspendAgentContent?.placeholderMinHeight ?? DEFAULT_SUSPENDED_AGENT_PLACEHOLDER_MIN_HEIGHT
  const deferredAgentCandidateCount = shouldDeferHistoricalAgentContent
    ? Math.max(0, renderedTurnGroups.length - deferredAgentTailTurnGroups)
    : 0
  const hiddenDeferredAgentCount = useDeferredAgentContentHiddenCount({
    enabled: shouldDeferHistoricalAgentContent,
    candidateCount: deferredAgentCandidateCount,
    firstUserEntryKey: renderedTurnGroups[0]?.userEntry.key,
    tailTurnGroups: deferredAgentTailTurnGroups,
    batchSize: deferredAgentBatchSize,
    batchDelayMs: deferredAgentBatchDelayMs,
  })
  hiddenDeferredAgentCountRef.current = hiddenDeferredAgentCount

  const stickyTranscriptMask = React.useMemo<StickyTranscriptMask | null>(() => {
    if (visualStyle !== 'inline-start' || !stickyUserMessage) return null
    return {
      scrollTop: stickyMaskScrollTop,
      height: stickyMaskMetrics.height,
      left: stickyMaskMetrics.left,
      right: stickyMaskMetrics.right,
      layoutKey: `${lastGroupState.seq}:${renderedTurnGroups.length}:${agentRunEntries.length}:${stickyMaskMetrics.height}:${stickyMaskMetrics.left}:${stickyMaskMetrics.right}`,
    }
  }, [
    agentRunEntries.length,
    lastGroupState.seq,
    stickyMaskMetrics,
    stickyMaskScrollTop,
    stickyUserMessage,
    renderedTurnGroups.length,
    visualStyle,
  ])

  const handleStickyMaskMetricsChange = React.useCallback((metrics: StickyTranscriptMaskMetrics) => {
    setStickyMaskMetrics((prev) => {
      const heightChanged = Math.abs(prev.height - metrics.height) >= 0.5
      const leftChanged = Math.abs(prev.left - metrics.left) >= 0.5
      const rightChanged = Math.abs(prev.right - metrics.right) >= 0.5
      return heightChanged || leftChanged || rightChanged ? metrics : prev
    })
  }, [])

  const handleTurnGroupMeasuredHeightChange = React.useCallback((key: string, height: number) => {
    if (!Number.isFinite(height) || height < MIN_MEASURED_TURN_GROUP_HEIGHT_PX) return
    const nextHeight = Math.ceil(height)
    const heightByUserKey = turnGroupMeasuredHeightByUserKeyRef.current
    const prevHeight = heightByUserKey.get(key)
    if (prevHeight !== undefined && prevHeight === nextHeight) return
    heightByUserKey.set(key, nextHeight)
    bumpTurnGroupMeasuredHeightVersion((version) => version + 1)
  }, [])

  React.useLayoutEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return

    container.querySelectorAll<HTMLElement>('[data-chat-turn-group="true"]').forEach((element) => {
      if (element.dataset.chatTurnOffscreenContained === 'true') return
      const messageKey = element.dataset.messageKey
      if (!messageKey?.startsWith('user-')) return
      handleTurnGroupMeasuredHeightChange(
        messageKey.slice('user-'.length),
        measureTurnGroupElementHeight(element),
      )
    })
  }, [handleTurnGroupMeasuredHeightChange, renderedTurnGroups])

  // Record each turn's real height as it passes through the viewport. With
  // `content-visibility: auto`, off-screen turns are never laid out, so the
  // measurement above (gated on `!containOffscreen`) only ever captures the last
  // turn — leaving `renderWindow`/suspend to reserve the fallback height per hidden
  // turn and mis-place the scroll anchor on tab-switch restore by thousands of px.
  // An IntersectionObserver fires exactly when `content-visibility` has laid a turn
  // out (free — it is on/near screen), so we capture its true height with no extra
  // layout and no extra mounted DOM. Suspended/deferred placeholders are skipped so
  // we never record a collapsed height.
  React.useEffect(() => {
    const container = scrollContainerRef.current
    if (!container || typeof IntersectionObserver === 'undefined') return undefined

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const element = entry.target as HTMLElement
          if (
            element.querySelector(
              '[data-chat-suspended-agent-content="true"],[data-chat-deferred-agent-content="true"]',
            )
          ) {
            continue
          }
          const messageKey = element.dataset.messageKey
          if (!messageKey?.startsWith('user-')) continue
          handleTurnGroupMeasuredHeightChange(
            messageKey.slice('user-'.length),
            measureTurnGroupElementHeight(element),
          )
        }
      },
      { root: container, rootMargin: '400px 0px' },
    )

    container
      .querySelectorAll<HTMLElement>('[data-chat-turn-group="true"]')
      .forEach((element) => observer.observe(element))

    return () => observer.disconnect()
  }, [handleTurnGroupMeasuredHeightChange, renderedTurnGroups])

  // ----- Scroll: handle user scroll events -----

  const handleScroll = React.useCallback(() => {
    const container = scrollContainerRef.current
    if (!container) return

    // Ignore the programmatic scrolls emitted while a continuity restore settles —
    // re-asserting the anchor must not be mistaken for a user scroll (which would
    // capture a new, half-settled anchor and defeat the restore).
    if (isRestoringRef.current) {
      prevScrollTopRef.current = container.scrollTop
      return
    }

    const currentScrollTop = container.scrollTop
    const prevScrollTop = prevScrollTopRef.current
    prevScrollTopRef.current = currentScrollTop

    const isProgrammaticScroll =
      isAutoScrollingRef.current &&
      lastProgrammaticScrollTopRef.current !== null &&
      Math.abs(currentScrollTop - lastProgrammaticScrollTopRef.current) <= 1

    if (currentScrollTop < prevScrollTop) {
      // A user scroll up breaks follow mode unconditionally — no isAtBottom
      // re-check. While streaming, the auto-scroll loop keeps the viewport
      // inside the at-bottom threshold every frame, so a positional re-check
      // would discard slow upward gestures and pin the user to the bottom.
      // Re-arming is positional: scroll back down to the bottom (below).
      if (!isProgrammaticScroll) {
        pinnedScrollTopRef.current = null
        shouldAutoScrollRef.current = false
      }
    } else {
      if (isProgrammaticScroll) return
      shouldAutoScrollRef.current = isAtBottom(container)
    }

    // The O(turns) getBoundingClientRect anchor scan is only consumed while a
    // layout-continuity restore can fire: a background render window (handled by
    // the activation effect, never on scroll) or the initial deferred-agent mount
    // phase. During steady-state foreground scrolling of a long chat the anchor is
    // never read, so skipping the scan keeps the main thread free to repaint the
    // scrollbar instead of stuttering. Entering background suspend re-captures the
    // settled position in the layout-continuity effect below.
    if (renderWindowTurnCountRef.current === null && hiddenDeferredAgentCountRef.current > 0) {
      transcriptScrollAnchorRef.current = readTranscriptScrollAnchor(container)
    }
  }, [])

  // Wheel-up is unambiguous user intent to leave the bottom: it fires before
  // the scroll position changes and is never produced by the programmatic
  // scrollers, so it can break follow mode without any position bookkeeping —
  // even while the streaming loop is writing scrollTop every frame.
  const handleWheel = React.useCallback((event: WheelEvent) => {
    if (event.deltaY >= 0) return
    // Pinch-zoom and ctrl+wheel zoom arrive as wheel events with ctrlKey set;
    // they express zoom intent, not scroll intent.
    if (event.ctrlKey) return
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
    const container = scrollContainerRef.current
    if (!container) return
    // With no scrollable overflow there is nothing to disengage from, and no
    // scroll event would ever fire to re-arm follow mode.
    if (container.scrollHeight - container.clientHeight <= 1) return
    // A wheel-up consumed by a nested scrollable (an expanded terminal/diff/task
    // pane mid-scroll) does not move the transcript. Only when every scrollable
    // between the target and the container is already at its top does scroll
    // chaining reach the transcript and express intent to leave the bottom.
    for (
      let node = event.target instanceof Element ? event.target : null;
      node && node !== container;
      node = node.parentElement
    ) {
      if (node.scrollTop > 0) {
        const { overflowY } = getComputedStyle(node)
        if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') return
      }
    }
    pinnedScrollTopRef.current = null
    shouldAutoScrollRef.current = false
  }, [])

  const hasScrollContent = allItems.length > 0
  React.useEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return

    prevScrollTopRef.current = container.scrollTop
    container.addEventListener('scroll', handleScroll, { passive: true })
    container.addEventListener('wheel', handleWheel, { passive: true })

    return () => {
      container.removeEventListener('scroll', handleScroll)
      container.removeEventListener('wheel', handleWheel)
    }
  }, [handleScroll, handleWheel, hasScrollContent])

  // ----- Scroll: initial scroll to bottom on mount / refresh -----

  React.useLayoutEffect(() => {
    if (!scrollToBottomOnMount) return
    const container = scrollContainerRef.current
    if (!container) return

    if (refreshKey !== lastRefreshKeyRef.current) {
      lastRefreshKeyRef.current = refreshKey
      scrollInitializedRef.current = false
    }

    if (scrollInitializedRef.current) return
    scrollInitializedRef.current = true

    container.scrollTop = container.scrollHeight
    shouldAutoScrollRef.current = true
    transcriptScrollAnchorRef.current = { kind: 'bottom' }

    const observer = new MutationObserver((mutations) => {
      if (!shouldAutoScrollRef.current) return
      if (pinnedScrollTopRef.current !== null) return

      const hasAddedContent = mutations.some(
        (m) => m.type === 'childList' && m.addedNodes.length > 0,
      )

      if (hasAddedContent) {
        requestAnimationFrame(() => {
          if (pinnedScrollTopRef.current !== null) return
          isAutoScrollingRef.current = true
          container.scrollTop = container.scrollHeight
          lastProgrammaticScrollTopRef.current = container.scrollTop
          transcriptScrollAnchorRef.current = { kind: 'bottom' }
          requestAnimationFrame(() => {
            isAutoScrollingRef.current = false
          })
        })
      }
    })

    observer.observe(container, { childList: true, subtree: true })

    return () => observer.disconnect()
  }, [scrollToBottomOnMount, refreshKey])

  React.useLayoutEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return

    const nextContinuityState: TranscriptLayoutContinuityState = {
      renderWindowTurnCount,
      hiddenDeferredAgentCount,
      agentContentSuspended: Boolean(suspendAgentContent),
    }
    const previousContinuityState = previousLayoutContinuityStateRef.current
    previousLayoutContinuityStateRef.current = nextContinuityState

    if (shouldRestoreTranscriptLayoutContinuity(previousContinuityState, nextContinuityState)) {
      // Entering background suspend (no render window): the per-scroll anchor scan
      // is skipped during steady-state foreground scrolling, so capture the user's
      // settled position now before restoring. A background tab is not being
      // scrolled, so reading current scroll here is correct. Render-window and
      // deferred-mount transitions keep their already-fresh anchor untouched.
      if (
        nextContinuityState.agentContentSuspended &&
        !previousContinuityState?.agentContentSuspended &&
        nextContinuityState.renderWindowTurnCount === null
      ) {
        transcriptScrollAnchorRef.current = readTranscriptScrollAnchor(container)
      }
      const anchor = transcriptScrollAnchorRef.current
      if (anchor && restoreTranscriptScrollAnchor(container, anchor)) {
        prevScrollTopRef.current = container.scrollTop
        shouldAutoScrollRef.current = anchor.kind === 'bottom'

        // Re-assert across the settle window: off-screen turns finish laying out
        // (intrinsic-size estimate -> real height) over the next few frames and
        // would otherwise drift the anchor. Re-apply until the position holds for
        // two consecutive frames or the window elapses.
        if (restoreSettleRafRef.current !== null) {
          cancelAnimationFrame(restoreSettleRafRef.current)
        }
        isRestoringRef.current = true
        let frames = 0
        let stableFrames = 0
        let lastTop = container.scrollTop
        const MAX_SETTLE_FRAMES = 20
        const step = () => {
          restoreSettleRafRef.current = null
          const live = scrollContainerRef.current
          if (!live || !restoreTranscriptScrollAnchor(live, anchor)) {
            isRestoringRef.current = false
            return
          }
          const top = live.scrollTop
          frames += 1
          stableFrames = Math.abs(top - lastTop) <= 1 ? stableFrames + 1 : 0
          lastTop = top
          prevScrollTopRef.current = top
          if (stableFrames >= 2 || frames >= MAX_SETTLE_FRAMES) {
            isRestoringRef.current = false
            return
          }
          restoreSettleRafRef.current = requestAnimationFrame(step)
        }
        restoreSettleRafRef.current = requestAnimationFrame(step)
        return
      }
    }

    if (renderWindowTurnCount === null && transcriptScrollAnchorRef.current === null && container.scrollTop > 0) {
      transcriptScrollAnchorRef.current = readTranscriptScrollAnchor(container)
    }
  }, [hiddenDeferredAgentCount, renderWindowTurnCount, renderedTurnGroups, suspendAgentContent])

  React.useEffect(
    () => () => {
      if (restoreSettleRafRef.current !== null) {
        cancelAnimationFrame(restoreSettleRafRef.current)
        restoreSettleRafRef.current = null
      }
    },
    [],
  )

  // ----- Scroll: pin new user message at top, fill below -----

  const pendingScrollToUserMsgRef = React.useRef<string | null>(null)
  const isPinningRef = React.useRef(false)

  React.useEffect(() => {
    const hasNewUserMessages = userMessageEntries.length > prevUserMessageCountRef.current
    prevUserMessageCountRef.current = userMessageEntries.length

    if (!stickyUserMessage) return

    if (hasNewUserMessages && userMessageEntries.length > 0) {
      const container = scrollContainerRef.current
      if (!container) return

      pinnedScrollTopRef.current = 0
      isPinningRef.current = true
      const lastEntry = userMessageEntries[userMessageEntries.length - 1]
      pendingScrollToUserMsgRef.current = `user-${lastEntry.key}`
      setLastGroupState((prev) => ({ minHeight: container.clientHeight, seq: prev.seq + 1 }))
    }
  }, [stickyUserMessage, userMessageEntries])

  React.useLayoutEffect(() => {
    const targetKey = pendingScrollToUserMsgRef.current
    if (!targetKey || lastGroupState.minHeight === 0) return
    pendingScrollToUserMsgRef.current = null

    const container = scrollContainerRef.current
    if (!container) return

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const targetElement = container.querySelector(`[data-message-key="${targetKey}"]`)
        isAutoScrollingRef.current = true
        if (targetElement) {
          const elementRect = (targetElement as HTMLElement).getBoundingClientRect()
          const containerRect = container.getBoundingClientRect()
          const elementTop = elementRect.top - containerRect.top + container.scrollTop
          container.scrollTop = elementTop
          pinnedScrollTopRef.current = elementTop
        } else {
          container.scrollTop = container.scrollHeight
          pinnedScrollTopRef.current = null
        }
        lastProgrammaticScrollTopRef.current = container.scrollTop
        isPinningRef.current = false
        shouldAutoScrollRef.current = true
        requestAnimationFrame(() => {
          isAutoScrollingRef.current = false
        })
      })
    })
  }, [lastGroupState])

  // ----- Scroll: auto-scroll during streaming -----

  React.useEffect(() => {
    if (!isStreaming) return
    const container = scrollContainerRef.current
    if (!container) return

    let rafId: number

    const loop = () => {
      if (!shouldAutoScrollRef.current || isPinningRef.current) {
        rafId = requestAnimationFrame(loop)
        return
      }

      const pinnedTop = pinnedScrollTopRef.current

      if (pinnedTop !== null) {
        const viewportBottom = pinnedTop + container.clientHeight
        const hasOverflowed = container.scrollHeight > viewportBottom + 10
        if (hasOverflowed) {
          pinnedScrollTopRef.current = null
          setLastGroupState((prev) => ({ minHeight: 0, seq: prev.seq + 1 }))
          isAutoScrollingRef.current = true
          container.scrollTop = container.scrollHeight - container.clientHeight
          lastProgrammaticScrollTopRef.current = container.scrollTop
          requestAnimationFrame(() => {
            isAutoScrollingRef.current = false
          })
        }
      } else {
        const target = container.scrollHeight - container.clientHeight
        const current = container.scrollTop
        const distance = target - current
        if (distance > 0.5) {
          isAutoScrollingRef.current = true
          container.scrollTop = current + distance * 0.25
          lastProgrammaticScrollTopRef.current = container.scrollTop
          requestAnimationFrame(() => {
            isAutoScrollingRef.current = false
          })
        }
      }

      rafId = requestAnimationFrame(loop)
    }

    rafId = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(rafId)
  }, [isStreaming])

  // ----- Editing state context -----

  const [editingState, setEditingState] = React.useState<{ key: string | null; index: number | null }>({
    key: null,
    index: null,
  })

  const setEditingStateStable = React.useCallback(
    (state: { key: string | null; index: number | null }) => {
      setEditingState((prev) => {
        if (prev.key === state.key && prev.index === state.index) {
          return prev
        }
        return state
      })
    },
    [],
  )

  const editingContextValue = React.useMemo<ChatMessageEditingState>(
    () => ({
      editingKey: editingState.key,
      editingIndex: editingState.index,
      setEditingState: setEditingStateStable,
    }),
    [editingState, setEditingStateStable],
  )

  React.useEffect(() => {
    onEditingStateChange?.(editingState.key !== null)
  }, [editingState.key, onEditingStateChange])

  const undoBaselineContextValue = React.useMemo(
    () => ({
      baseline: undoBaseline,
      setBaseline: setUndoBaseline,
    }),
    [undoBaseline],
  )

  // ----- AgentStreamingContext -----

  const lastAgentRunKey = React.useMemo(() => {
    if (userMessageEntries.length > 0) {
      const lastUserTurnIndex = userMessageEntries[userMessageEntries.length - 1].turnIndex
      const placeholderTurnIndex = sessionLifecycle?.activeTurnIndex ?? lastUserTurnIndex
      const agentRunForLastTurn = agentRunEntries.find((run) => run.turnIndex === placeholderTurnIndex)
      const hasAgentRunWithContent = agentRunForLastTurn && agentRunForLastTurn.items.length > 0
      const shouldShowPlaceholder =
        sessionLifecycle?.phase === 'preflighting' ||
        sessionLifecycle?.phase === 'submitted' ||
        isAwaitingAgentEvent ||
        isCompacting ||
        (isStreaming && !hasAgentRunWithContent)

      if (shouldShowPlaceholder && !hasAgentRunWithContent) {
        return 'agent-pending-agent-run'
      }
    }

    if (agentRunEntries.length === 0) return null
    const lastRun = agentRunEntries[agentRunEntries.length - 1]
    return `agent-${lastRun.key}`
  }, [agentRunEntries, userMessageEntries, isAwaitingAgentEvent, isCompacting, isStreaming, sessionLifecycle])

  const planningStatusOverride = React.useMemo(
    () => computePlanningStatusOverride(isCompacting, isStreaming, agentRunEntries),
    [isStreaming, isCompacting, agentRunEntries],
  )

  // A pending user /compact turn can only compact: the planning gap (which is
  // long when the session must respawn on a resumed conversation) renders the
  // compaction divider the real row will replace, never the "Thinking" shimmer.
  const isAwaitingCompaction =
    (isAwaitingAgentEvent || isStreaming) &&
    userMessageEntries[userMessageEntries.length - 1]?.text.trim() === '/compact'

  const agentStreamingContextValue = React.useMemo<AgentStreamingContextValue>(
    () => ({
      isAwaitingAgentEvent,
      isStreaming,
      isCompacting,
      isAwaitingCompaction,
      lastAgentRunKey,
      userMessageEntries,
      agentRunEntries,
      planningStatusOverride,
    }),
    [
      isAwaitingAgentEvent,
      isStreaming,
      isCompacting,
      isAwaitingCompaction,
      lastAgentRunKey,
      userMessageEntries,
      agentRunEntries,
      planningStatusOverride,
    ],
  )

  const showEmptyState =
    userMessageEntries.length === 0 && agentRunEntries.length === 0 && !suppressEmptyState
  const shouldAnimateFirstUserMessageEntrance =
    sessionLifecycle?.phase === 'preflighting' ||
    sessionLifecycle?.phase === 'submitted' ||
    sessionLifecycle?.phase === 'streaming' ||
    isAwaitingAgentEvent ||
    isStreaming
  if (userMessageEntries.length === 0) {
    firstUserMessageEntranceKeyRef.current = null
  } else if (
    visualStyle === 'inline-start' &&
    shouldAnimateFirstUserMessageEntrance &&
    prevUserMessageCountRef.current === 0 &&
    userMessageEntries.length === 1 &&
    firstUserMessageEntranceKeyRef.current === null
  ) {
    firstUserMessageEntranceKeyRef.current = userMessageEntries[0].key
  }
  const firstUserMessageEntranceKey = firstUserMessageEntranceKeyRef.current

  return (
    <ChatMessageEditingContext.Provider value={editingContextValue}>
      <UserMessageEditingStateContext.Provider value={editingStateContextValue}>
        <UndoBaselineContext.Provider value={undoBaselineContextValue}>
          <AgentStreamingContext.Provider value={agentStreamingContextValue}>
            <div className="relative flex h-full w-full flex-col overflow-x-hidden">
              <div className="flex min-h-0 flex-1 flex-col">
                {showEmptyState ? (
                  <div
                    className={clsx(
                      'min-h-0 flex-1',
                      visualStyle === 'inline-start'
                        && 'mx-auto w-full max-w-3xl px-4 pb-[var(--chat-transcript-bottom-inset,6rem)]',
                    )}
                  >
                    {renderEmptyState ? renderEmptyState() : <ChatEmptyState />}
                  </div>
                ) : (
                  <div
                    ref={scrollContainerRef}
                    data-streaming-style-part="chat-scroll-container"
                    className={clsx(
                      'flex-1 overflow-y-auto overflow-x-hidden scrollbar-transparent',
                      visualStyle === 'inline-start' && 'px-4 pt-0 pb-[var(--chat-transcript-bottom-inset,6rem)]',
                    )}
                    style={{
                      overflowAnchor: 'none',
                      scrollbarGutter: 'stable',
                    }}
                  >
                    <div
                      className={
                        visualStyle === 'inline-start'
                          ? 'mx-auto w-full max-w-3xl'
                          : 'px-1 -mr-2 w-[calc(100%+8px)]'
                      }
                    >
                      {hiddenTurnGroupCount > 0 ? (
                        <div
                          data-chat-transcript-render-window="true"
                          data-chat-transcript-hidden-turn-group-count={hiddenTurnGroupCount}
                          data-chat-transcript-render-window-spacer-height={renderWindowSpacerHeight || undefined}
                          className={clsx(
                            renderWindowSpacerHeight > 0 && 'relative shrink-0 overflow-hidden',
                            renderWindowSpacerHeight <= 0 && (visualStyle === 'inline-start' ? 'px-2 py-3' : 'px-2 py-2'),
                            'text-xs leading-5 text-neutral-400 dark:text-neutral-500',
                          )}
                          style={renderWindowSpacerHeight > 0
                            ? { height: renderWindowSpacerHeight }
                            : undefined}
                        >
                          <div
                            className={clsx(
                              renderWindowSpacerHeight > 0 && 'absolute left-0 right-0 top-0',
                              renderWindowSpacerHeight > 0
                                ? (visualStyle === 'inline-start' ? 'px-2 py-3' : 'px-2 py-2')
                                : undefined,
                            )}
                          >
                            {renderWindow?.onShowEarlier ? (
                              <button
                                type="button"
                                onClick={renderWindow.onShowEarlier}
                                className="cursor-pointer text-(--browser-chrome-icon) underline-offset-2 hover:text-(--chat-message-text) hover:underline"
                              >
                                {renderWindow.label ?? `Show ${hiddenTurnGroupCount} earlier turns`}
                              </button>
                            ) : (
                              renderWindow?.label ?? `${hiddenTurnGroupCount} older turns not mounted while this chat is in the background.`
                            )}
                          </div>
                        </div>
                      ) : null}
                      {renderedTurnGroups.map((group, renderedIndex) => {
                        const index = hiddenTurnGroupCount + renderedIndex
                        const isLastGroup = renderedIndex === renderedTurnGroups.length - 1
                        const modelChangeEvent = modelChangeEventsByUserKey.get(group.userEntry.key)
                        const deferAgentContent =
                          !stickyUserMessage &&
                          hiddenDeferredAgentCount > 0 &&
                          renderedIndex < hiddenDeferredAgentCount
                        const agentContentPlaceholderKind: AgentContentPlaceholderKind | null = suspendAgentContent
                          ? 'suspended'
                          : deferAgentContent ? 'deferred' : null
                        const agentContentPlaceholderMinHeight = agentContentPlaceholderKind === 'suspended'
                          ? suspendedAgentPlaceholderMinHeight
                          : deferredAgentPlaceholderMinHeight
                        return (
                          <React.Fragment key={`turn-${group.userEntry.key}`}>
                            {modelChangeEvent ? (
                              <ModelChangeDivider
                                event={modelChangeEvent}
                                visualStyle={visualStyle}
                              />
                            ) : null}
                            <MemoizedTurnGroupContent
                              group={group}
                              agentFileChangeSummaryRevision={
                                isLastGroup && group.agentItem
                                  ? collectChatFileChanges(group.agentItem.entry.items)
                                    .map((file) => `${file.projectPath ?? ''}\0${file.path}\0${file.additions}\0${file.deletions}`)
                                    .join('\u0001')
                                  : ''
                              }
                              index={index}
                              editingIndex={editingState.index}
                              undoBaseline={undoBaseline}
                              minHeight={
                                stickyUserMessage && renderedIndex === renderedTurnGroups.length - 1
                                  ? lastGroupState.minHeight
                                  : undefined
                              }
                              visualStyle={visualStyle}
                              scrollContainerRef={scrollContainerRef}
                              stickyMask={stickyTranscriptMask}
                              isLastGroup={isLastGroup}
                              stickyUserMessage={stickyUserMessage}
                              measuredIntrinsicHeight={turnGroupMeasuredHeightByUserKeyRef.current.get(
                                group.userEntry.key,
                              )}
                              agentContentPlaceholderKind={agentContentPlaceholderKind}
                              agentContentPlaceholderMinHeight={agentContentPlaceholderMinHeight}
                              animateUserMessageEntrance={group.userEntry.key === firstUserMessageEntranceKey}
                              onUndoFileChanges={onUndoFileChanges}
                              onReviewFileChanges={onReviewFileChanges}
                              fileChangeSummaryActionsDisabled={fileChangeSummaryActionsDisabled}
                              suppressAgentRunCopyButton={suppressAgentRunCopyButton}
                              onTurnGroupMeasuredHeightChange={handleTurnGroupMeasuredHeightChange}
                              onStickyMaskMetricsChange={handleStickyMaskMetricsChange}
                              renderUserMessage={renderUserMessage}
                              renderAgentItem={renderAgentItem}
                            />
                          </React.Fragment>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
              {renderTextSelectionLayer ? renderTextSelectionLayer(scrollContainerRef) : null}
            </div>
          </AgentStreamingContext.Provider>
        </UndoBaselineContext.Provider>
      </UserMessageEditingStateContext.Provider>
    </ChatMessageEditingContext.Provider>
  )
}
