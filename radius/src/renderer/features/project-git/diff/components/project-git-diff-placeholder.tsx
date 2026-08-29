import * as React from 'react'

import type { DiffThemeType } from '../lib/project-git-diff-rendering'
import type { FileDeferredLoadReason, FileEntry } from '../lib/project-git-diff-panel-types'
import { estimateAutoLoadDiffBodyHeight } from '../lib/project-git-diff-row-height'

type SkeletonSegment = {
  key: string
  width: number
}

type SkeletonRow = {
  key: string
  indent: number
  gap: number
  segments: SkeletonSegment[]
}

const DIFF_BODY_SKELETON_ROWS: SkeletonRow[] = [
  {
    key: 'one',
    indent: 0,
    gap: 12,
    segments: [
      { key: 'a', width: 66 },
      { key: 'b', width: 140 },
    ],
  },
  {
    key: 'two',
    indent: 18,
    gap: 8,
    segments: [
      { key: 'a', width: 140 },
      { key: 'b', width: 174 },
    ],
  },
  {
    key: 'three',
    indent: 18,
    gap: 8,
    segments: [
      { key: 'a', width: 102 },
      { key: 'b', width: 52 },
      { key: 'c', width: 74 },
    ],
  },
  {
    key: 'four',
    indent: 0,
    gap: 0,
    segments: [{ key: 'a', width: 38 }],
  },
]
const DIFF_BODY_SKELETON_MIN_ANCHOR_WIDTH = 30
const DIFF_CODE_SKELETON_ROW_PATTERNS = [
  [34, 22, 14],
  [48, 18],
  [26, 36, 16],
  [58, 20],
  [18, 44, 24],
  [42, 28],
  [30, 18, 26],
  [52, 16],
] as const
// 103 content + the wrapper's 2px border-y = the row model's 105px
// placeholder body; also stops the deferred card oscillating while its
// width-driven skeleton bars settle.
const DIFF_PLACEHOLDER_MIN_BODY_HEIGHT = 103
const DIFF_PLACEHOLDER_LINE_HEIGHT = 18
const DIFF_PLACEHOLDER_MAX_SKELETON_ROWS = 40
// The DiffFilePlaceholderBody wrapper draws border-y (1px + 1px); subtract it
// so the reserved box totals exactly the estimated body height.
const DIFF_PLACEHOLDER_BORDER_HEIGHT = 2
// Skeleton row pitch: min-h-[18px] rows in a gap-1.5 (6px) flex column.
const DIFF_PLACEHOLDER_ROW_PITCH = DIFF_PLACEHOLDER_LINE_HEIGHT + 6
// Vertical chrome around skeleton rows: py-3 (24) + h-8 header (32) + mt-3
// (12) minus the final row's absent gap (6).
const DIFF_PLACEHOLDER_SKELETON_CHROME_HEIGHT = 62
export function DiffFilePlaceholderBody({
  entry,
  onRetry,
  themeType,
}: {
  entry: FileEntry
  onRetry: () => void
  themeType: DiffThemeType
}) {
  const isError = entry.load.kind === 'error'
  const isBinary = entry.load.kind === 'binary'
  const isTooLarge = entry.load.kind === 'too-large'
  const isDeferred = entry.load.kind === 'deferred'
  const isAutoPreviewPending =
    entry.load.kind === 'pending'
    || (entry.load.kind === 'loading' && !entry.load.reason)
  const isLoading = entry.load.kind === 'loading' && !isAutoPreviewPending
  const placeholderSurfaceStyle = React.useMemo<React.CSSProperties>(() => ({
    backgroundColor: themeType === 'dark' ? '#181818' : '#ffffff',
    borderColor: themeType === 'dark' ? '#262626' : '#e5e5e5',
  }), [themeType])
  return (
    <div
      data-project-git-diff-placeholder-body=""
      className="border-y border-neutral-200 bg-white text-[11px] dark:border-neutral-800 dark:bg-[#181818]"
      style={placeholderSurfaceStyle}
    >
      {isError ? (
        <div className="px-4 py-2 leading-4 text-red-500 dark:text-red-400">
          {entry.load.kind === 'error' ? entry.load.message : 'Failed to load.'}{' '}
          <button type="button" className="underline" onClick={onRetry}>Retry</button>
        </div>
      ) : isBinary ? (
        <div className="px-4 py-2 leading-4 text-neutral-500 dark:text-neutral-400">Binary file not shown.</div>
      ) : isTooLarge ? (
        <TooLargeDiffBody entry={entry} />
      ) : isDeferred ? (
        <DeferredDiffBody entry={entry} onLoad={onRetry} />
      ) : isAutoPreviewPending ? (
        <AutoPreviewReserveBody entry={entry} />
      ) : isLoading ? (
        <LoadingDiffBody entry={entry} />
      ) : null}
    </div>
  )
}

function AutoPreviewReserveBody({ entry }: { entry: FileEntry }) {
  const reservedBodyHeight = estimatePlaceholderBodyHeight(entry)
  return (
    <div
      aria-hidden="true"
      className="overflow-hidden"
      style={{ height: reservedBodyHeight }}
    >
      <DiffCodeSkeleton entry={entry} reservedBodyHeight={reservedBodyHeight} />
    </div>
  )
}

function TooLargeDiffBody({ entry }: { entry: FileEntry }) {
  if (entry.load.kind !== 'too-large') return null
  return (
    <DiffPlaceholderFrame entry={entry}>
      <div className="text-[14px] font-semibold text-neutral-500 dark:text-neutral-400">
        {entry.load.title ?? 'Diff too large'}
      </div>
      <div className="text-[12px] text-neutral-600 dark:text-neutral-400">{entry.load.message}</div>
    </DiffPlaceholderFrame>
  )
}

function DeferredDiffBody({
  entry,
  onLoad,
}: {
  entry: FileEntry
  onLoad: () => void
}) {
  if (entry.load.kind !== 'deferred') return null

  const copy = getDeferredDiffCopy(entry)
  return (
    <DiffPlaceholderFrame entry={entry}>
      {entry.load.canLoad ? (
        <button
          type="button"
          className="text-[14px] font-semibold text-blue-600 transition-colors hover:text-blue-700 hover:underline dark:text-blue-400 dark:hover:text-blue-300"
          onClick={onLoad}
        >
          {copy.buttonLabel}
        </button>
      ) : null}
      <div className="text-[12px] text-neutral-600 dark:text-neutral-400">{copy.message}</div>
    </DiffPlaceholderFrame>
  )
}

function LoadingDiffBody({ entry }: { entry: FileEntry }) {
  const reservedBodyHeight = estimatePlaceholderBodyHeight(entry)
  return (
    <div
      aria-hidden="true"
      className="overflow-hidden"
      style={{ height: reservedBodyHeight }}
    >
      <DiffCodeSkeleton entry={entry} reservedBodyHeight={reservedBodyHeight} />
    </div>
  )
}

function DiffPlaceholderFrame({
  children,
  entry,
}: {
  children: React.ReactNode
  entry: FileEntry
}) {
  const reservedBodyHeight = estimatePlaceholderBodyHeight(entry)
  return (
    <div
      className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 overflow-hidden px-4 py-3 text-center"
      style={{ minHeight: reservedBodyHeight }}
    >
      <DiffBodySkeleton />
      <div className="col-start-2 flex min-w-0 max-w-full flex-col items-center gap-1">
        {children}
      </div>
      <div aria-hidden="true" className="col-start-3 min-w-0" />
    </div>
  )
}

function estimatePlaceholderBodyHeight(entry: FileEntry): number {
  if (!shouldReservePlaceholderBodyHeight(entry)) return DIFF_PLACEHOLDER_MIN_BODY_HEIGHT
  if (!entry.hasLineStats) return DIFF_PLACEHOLDER_MIN_BODY_HEIGHT

  // Fill the exact space the virtual list reserved for this row from the
  // same line stats (minus the wrapper border), so the skeleton row measures
  // exactly what was reserved and the arriving body moves nothing.
  return Math.max(
    DIFF_PLACEHOLDER_LINE_HEIGHT,
    estimateAutoLoadDiffBodyHeight(entry) - DIFF_PLACEHOLDER_BORDER_HEIGHT,
  )
}

function shouldReservePlaceholderBodyHeight(entry: FileEntry): boolean {
  if (entry.load.kind === 'pending') return true
  return entry.load.kind === 'loading'
}

function DiffBodySkeleton() {
  const [containerRef, containerWidth] = useElementWidth<HTMLDivElement>()
  const barClassName = 'h-2 rounded bg-neutral-100 dark:bg-neutral-800/70'
  const rows = React.useMemo(() => getVisibleSkeletonRows(containerWidth), [containerWidth])

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none col-start-1 max-h-[62px] w-full max-w-[300px] overflow-hidden justify-self-start"
    >
      <div className="flex flex-col gap-2">
        {rows.map((row) => (
          <div
            key={row.key}
            className="flex"
            style={{ gap: row.gap, marginLeft: row.indent }}
          >
            {row.segments.map((segment) => (
              <div
                key={segment.key}
                className={barClassName}
                style={{ width: segment.width }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

function DiffCodeSkeleton({
  entry,
  reservedBodyHeight,
}: {
  entry: FileEntry
  reservedBodyHeight: number
}) {
  const rowCount = getCodeSkeletonRowCount(reservedBodyHeight)
  return (
    <div className="min-w-0 px-6 py-3">
      <div className="grid h-8 grid-cols-[44px_minmax(0,1fr)] items-center rounded-md bg-neutral-100/80 dark:bg-neutral-900/80">
        <div className="mx-auto h-2 w-4 rounded bg-neutral-200 dark:bg-neutral-800" />
        <div className="h-2 w-40 max-w-[45%] rounded bg-neutral-200 dark:bg-neutral-800" />
      </div>
      <div className="mt-3 flex min-w-0 flex-col gap-1.5">
        {Array.from({ length: rowCount }, (_, index) => (
          <DiffCodeSkeletonRow key={index} entry={entry} index={index} />
        ))}
      </div>
    </div>
  )
}

function DiffCodeSkeletonRow({
  entry,
  index,
}: {
  entry: FileEntry
  index: number
}) {
  const pattern = DIFF_CODE_SKELETON_ROW_PATTERNS[index % DIFF_CODE_SKELETON_ROW_PATTERNS.length]
  const tone = getCodeSkeletonTone(entry, index)
  const rowBackgroundClassName =
    tone === 'add'
      ? 'bg-green-500/[0.045] dark:bg-green-400/[0.08]'
      : tone === 'delete'
        ? 'bg-red-500/[0.045] dark:bg-red-400/[0.08]'
        : ''
  const markerClassName =
    tone === 'add'
      ? 'bg-green-500/60 dark:bg-green-400/60'
      : tone === 'delete'
        ? 'bg-red-500/60 dark:bg-red-400/60'
        : 'bg-transparent'

  return (
    <div className={['grid min-h-[18px] grid-cols-[4px_38px_minmax(0,1fr)] items-center', rowBackgroundClassName].join(' ')}>
      <div className={['h-full min-h-[18px]', markerClassName].join(' ')} />
      <div className="justify-self-end pr-3">
        <div className="h-2 w-4 rounded bg-neutral-100 dark:bg-neutral-800/70" />
      </div>
      <div className="flex min-w-0 items-center gap-2">
        {pattern.map((width, segmentIndex) => (
          <div
            key={segmentIndex}
            className="h-2 max-w-full rounded bg-neutral-100 dark:bg-neutral-800/70"
            style={{ width: `${width}%` }}
          />
        ))}
      </div>
    </div>
  )
}

function getCodeSkeletonRowCount(reservedBodyHeight: number): number {
  // As many full rows as fit inside the fixed reserved box; the box clips
  // anything beyond, so never overflow it with extra rows.
  const availableHeight = reservedBodyHeight - DIFF_PLACEHOLDER_SKELETON_CHROME_HEIGHT
  return Math.max(
    1,
    Math.min(DIFF_PLACEHOLDER_MAX_SKELETON_ROWS, Math.floor(availableHeight / DIFF_PLACEHOLDER_ROW_PITCH)),
  )
}

function getCodeSkeletonTone(entry: FileEntry, index: number): 'add' | 'delete' | 'neutral' {
  const changedLineCount = entry.additions + entry.deletions
  if (changedLineCount <= 0) return 'neutral'
  const changedRowFrequency = changedLineCount <= 6 ? 3 : 4
  if (index % changedRowFrequency !== changedRowFrequency - 1) return 'neutral'
  if (entry.deletions <= 0) return 'add'
  if (entry.additions <= 0) return 'delete'
  return index % 2 === 0 ? 'delete' : 'add'
}

function useElementWidth<T extends HTMLElement>() {
  const ref = React.useRef<T | null>(null)
  const [width, setWidth] = React.useState(0)

  React.useLayoutEffect(() => {
    const node = ref.current
    if (!node) return undefined

    const updateWidth = () => {
      setWidth(Math.floor(node.getBoundingClientRect().width))
    }

    updateWidth()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateWidth)
      return () => window.removeEventListener('resize', updateWidth)
    }

    const observer = new ResizeObserver(updateWidth)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return [ref, width] as const
}

function getVisibleSkeletonRows(containerWidth: number): SkeletonRow[] {
  if (containerWidth <= 0) return []

  return DIFF_BODY_SKELETON_ROWS.flatMap((row) => {
    const firstSegment = row.segments[0]
    if (!firstSegment) return []

    const indent = Math.min(
      row.indent,
      Math.max(containerWidth - DIFF_BODY_SKELETON_MIN_ANCHOR_WIDTH, 0),
    )
    const availableWidth = Math.max(containerWidth - indent, 0)
    if (availableWidth < DIFF_BODY_SKELETON_MIN_ANCHOR_WIDTH) return []

    const segments: SkeletonSegment[] = [
      {
        ...firstSegment,
        width: Math.min(firstSegment.width, availableWidth),
      },
    ]
    let consumedWidth = segments[0].width

    for (const segment of row.segments.slice(1)) {
      const nextWidth = consumedWidth + row.gap + segment.width
      if (nextWidth > availableWidth) break
      segments.push(segment)
      consumedWidth = nextWidth
    }

    return [{ ...row, indent, segments }]
  })
}

function getDeferredDiffCopy(entry: FileEntry): { message: string; buttonLabel: string } {
  if (entry.load.kind !== 'deferred') {
    return { message: 'Large diffs are not rendered by default.', buttonLabel: 'Load diff' }
  }

  return {
    message: getDeferredDiffDescription(entry.load.reason),
    buttonLabel: 'Load diff',
  }
}

function getDeferredDiffDescription(reason: FileDeferredLoadReason): string {
  switch (reason) {
    case 'manual-load':
      return 'Diff body paused.'
    case 'large-diff':
      return 'Large diffs are not rendered by default.'
    case 'large-file':
      return 'Large diffs are not rendered by default.'
    case 'medium-file':
      return 'Large diffs are not rendered by default.'
    case 'huge-file':
      return 'Large diffs are not rendered by default.'
    case 'content-size':
      return 'Diff content is larger than the automatic preview limit.'
    case 'unknown-size':
      return 'Diff size will be checked when loaded.'
    default:
      return 'Large diffs are not rendered by default.'
  }
}
