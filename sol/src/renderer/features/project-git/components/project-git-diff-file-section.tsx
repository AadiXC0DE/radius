import * as React from 'react'
import { FileDiff, VirtualizerContext } from '@pierre/diffs/react'
import type { FileDiffMetadata } from '@pierre/diffs'

import type { ProjectGitOpenFileExternalApp } from '@shared/project-git/contracts'
import { ProjectGitDiffFileHeader } from './project-git-diff-file-header'
import { DiffFilePlaceholderBody } from './project-git-diff-placeholder'
import { DIFF_OPTIONS, DIFF_STYLE } from './project-git-diff-rendering'
import type { FileEntry, FileLoadState } from './project-git-diff-panel-types'

type DiffFileSectionProps = {
  fileKey: string
  entry: FileEntry
  projectPath: string
  preferredEditor: ProjectGitOpenFileExternalApp
  collapsed: boolean
  preserveScrollOnBodyReady: boolean
  onToggleCollapsed: (fileKey: string) => void
  onRequestLoad: (fileKey: string) => void
}

const DIFF_FILE_STYLE = {
  ...DIFF_STYLE,
  display: 'block',
  minWidth: 0,
} satisfies React.CSSProperties

export const DiffFileSection = React.memo(function DiffFileSection({
  fileKey,
  entry,
  projectPath,
  preferredEditor,
  collapsed,
  preserveScrollOnBodyReady,
  onToggleCollapsed,
  onRequestLoad,
}: DiffFileSectionProps) {
  const toggleCollapsed = React.useCallback(() => {
    onToggleCollapsed(fileKey)
  }, [fileKey, onToggleCollapsed])

  const openFile = React.useCallback(async () => {
    await window.browserShell.projectGit.openFile({
      projectPath,
      filePath: entry.path,
      app: preferredEditor,
    })
  }, [entry.path, preferredEditor, projectPath])

  const rowRef = React.useRef<HTMLDivElement | null>(null)
  usePreserveScrollAnchorOnLoadChange(rowRef, entry.load.kind, preserveScrollOnBodyReady)

  const bodyMetadata = entry.bodyMetadata
  const hasRenderedBody = bodyMetadata !== null
  const renderedBodyIdentity = bodyMetadata ? getRenderedBodyIdentity(entry, bodyMetadata) : null
  const isLoadPending = entry.load.kind === 'pending' || entry.load.kind === 'refreshing'
  const renderedMetadata = React.useMemo(
    () => bodyMetadata ?? placeholderMetadata(entry),
    [bodyMetadata, entry],
  )
  const shouldShowPlaceholderBody = !collapsed && !hasRenderedBody
  const shouldRenderPlainDiffBody = hasRenderedBody

  const fileDiff = (
    <FileDiff
      key={`${shouldRenderPlainDiffBody ? 'plain' : 'virtual'}:${renderedBodyIdentity ?? 'placeholder'}`}
      className="block w-full min-w-0"
      fileDiff={renderedMetadata}
      options={getDiffOptions(collapsed)}
      style={DIFF_FILE_STYLE}
      renderCustomHeader={() => (
        <ProjectGitDiffFileHeader
          additions={entry.additions}
          collapsed={collapsed}
          deletions={entry.deletions}
          filePath={entry.path}
          hasLineStats={entry.hasLineStats}
          onOpenFile={openFile}
          onToggleCollapsed={toggleCollapsed}
          status={entry.status}
        />
      )}
    />
  )

  return (
    <div
      className="relative w-full min-w-0"
      ref={rowRef}
      data-project-git-diff-file-key={fileKey}
      data-project-git-diff-load-kind={entry.load.kind}
      data-project-git-diff-load-pending={isLoadPending ? 'true' : undefined}
      data-project-git-diff-placeholder={shouldShowPlaceholderBody ? 'true' : undefined}
    >
      {shouldRenderPlainDiffBody ? (
        <VirtualizerContext.Provider value={undefined}>
          {fileDiff}
        </VirtualizerContext.Provider>
      ) : fileDiff}
      {shouldShowPlaceholderBody ? (
        <DiffFilePlaceholderBody
          entry={entry}
          onRetry={() => onRequestLoad(fileKey)}
        />
      ) : null}
    </div>
  )
})

function getRenderedBodyIdentity(entry: FileEntry, metadata: FileDiffMetadata): string {
  return `${entry.exactBodyKey}:${metadata.cacheKey ?? entry.revisionBodyKey}`
}

function usePreserveScrollAnchorOnLoadChange(
  rowRef: React.RefObject<HTMLDivElement | null>,
  loadKind: FileLoadState['kind'],
  enabled: boolean,
) {
  const previousSnapshotRef = React.useRef<{
    height: number
    loadKind: FileLoadState['kind']
    scrollParent: HTMLElement
    top: number
  } | null>(null)

  React.useLayoutEffect(() => {
    const row = rowRef.current
    const scrollParent = row ? findScrollParent(row) : null
    if (!row || !scrollParent) return

    const previousSnapshot = previousSnapshotRef.current
    const rowRect = row.getBoundingClientRect()
    if (
      enabled
      && previousSnapshot
      && previousSnapshot.scrollParent === scrollParent
      && shouldPreserveScrollAnchor(previousSnapshot.loadKind, loadKind)
    ) {
      preserveScrollPositionForRowChange(previousSnapshot, rowRect, scrollParent)
    }

    previousSnapshotRef.current = {
      height: row.getBoundingClientRect().height,
      loadKind,
      scrollParent,
      top: row.getBoundingClientRect().top,
    }
  })
}

function shouldPreserveScrollAnchor(
  previousLoadKind: FileLoadState['kind'],
  nextLoadKind: FileLoadState['kind'],
): boolean {
  const wasPlaceholder = previousLoadKind !== 'ready' && previousLoadKind !== 'refreshing'
  const isRenderedBody = nextLoadKind === 'ready' || nextLoadKind === 'refreshing'
  return wasPlaceholder && isRenderedBody
}

function preserveScrollPositionForRowChange(
  previousSnapshot: {
    height: number
    top: number
  },
  nextRowRect: DOMRect,
  scrollParent: HTMLElement,
) {
  const viewportRect = scrollParent.getBoundingClientRect()
  const previousBottom = previousSnapshot.top + previousSnapshot.height

  if (previousBottom <= viewportRect.top) {
    const heightDelta = nextRowRect.height - previousSnapshot.height
    if (Math.abs(heightDelta) > 0.5) {
      scrollParent.scrollTop += heightDelta
    }
    return
  }

  if (!isRowNearScrollViewport(nextRowRect, scrollParent)) return
  const topDelta = nextRowRect.top - previousSnapshot.top
  if (Math.abs(topDelta) > 0.5) {
    scrollParent.scrollTop += topDelta
  }
}

function findScrollParent(node: HTMLElement): HTMLElement | null {
  let current: HTMLElement | null = node.parentElement
  while (current) {
    const overflowY = window.getComputedStyle(current).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll') return current
    current = current.parentElement
  }
  return null
}

function isRowNearScrollViewport(rowRect: DOMRect, scrollParent: HTMLElement): boolean {
  const viewportRect = scrollParent.getBoundingClientRect()
  const bufferPx = viewportRect.height * 0.5
  return rowRect.bottom >= viewportRect.top - bufferPx
    && rowRect.top <= viewportRect.bottom + bufferPx
}
function getDiffOptions(collapsed: boolean) {
  return collapsed ? { ...DIFF_OPTIONS, collapsed: true } : DIFF_OPTIONS
}

function placeholderMetadata(entry: FileEntry): FileDiffMetadata {
  return {
    name: entry.path,
    type: toPierreChangeType(entry.status),
    hunks: [],
    splitLineCount: 0,
    unifiedLineCount: 0,
    isPartial: true,
    deletionLines: [],
    additionLines: [],
    cacheKey: `project-git-placeholder:${entry.key}`,
  }
}

function toPierreChangeType(status: FileEntry['status']): FileDiffMetadata['type'] {
  if (status === 'added') return 'new'
  if (status === 'deleted') return 'deleted'
  return 'change'
}
