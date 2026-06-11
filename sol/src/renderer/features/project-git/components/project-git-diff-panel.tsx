import * as React from 'react'
import { WorkerPoolContextProvider } from '@pierre/diffs/react'
import DiffsWorkerUrl from '../project-git-diffs-worker.ts?worker&url'
import { RefreshCw, X } from 'lucide-react'

import type { ProjectGitDiffMode } from '@shared/project-git/contracts'
import { DiffFileSection } from './project-git-diff-file-section'
import { BranchCompareSelector, DiffScopeSelector } from './project-git-diff-panel-controls'
import type { ProjectGitDiffPanelProps } from './project-git-diff-panel-types'
import { DIFF_THEME } from './project-git-diff-rendering'
import { estimateDiffRowHeight, explainDiffRowHeight } from './project-git-diff-row-height'
import { useProjectGitDiffData, useDiffHeaderTotals } from './use-project-git-diff-data'
import { useProjectGitPreferredEditor } from './use-project-git-preferred-editor'
import { VirtualList, type VirtualListHandle, type VirtualListRow } from './project-git-virtual-list'

const PROJECT_GIT_TRACE_ENABLED = import.meta.env.VITE_INSPECTOR_PROJECT_GIT_TRACE === '1'

// Height instrumentation: always on in dev. Events go to the console AND,
// through the main process, to /tmp/sol-project-git-height-trace.jsonl so
// they can be inspected without touching DevTools.
function isHeightTraceEnabled(): boolean {
  return import.meta.env.DEV || PROJECT_GIT_TRACE_ENABLED
}

function logHeightTrace(event: string, details: Record<string, unknown>) {
  console.info(`[project-git:height] ${event}`, details)
  try {
    window.browserShell?.projectGit?.reportHeightTrace?.({ event, ...details })
  } catch {
    // Instrumentation must never break the panel.
  }
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

/**
 * Splits a measured row into its visual parts so the trace shows which part
 * arrives late: our slotted file header, the placeholder/skeleton body, and
 * Pierre's diffs-container element (header + body once rendered).
 */
function measureRowBreakdown(element: HTMLElement): Record<string, number | boolean> {
  const diffsElement = element.querySelector('diffs-container') as HTMLElement | null
  const header = (element.querySelector('[data-project-git-diff-custom-header]')
    ?? diffsElement?.shadowRoot?.querySelector('[data-project-git-diff-custom-header]')
    ?? null) as HTMLElement | null
  const placeholderBody = element.querySelector('[data-project-git-diff-placeholder-body]') as HTMLElement | null
  return {
    headerPx: round1(header?.getBoundingClientRect().height ?? 0),
    headerPresent: header !== null,
    placeholderBodyPx: round1(placeholderBody?.getBoundingClientRect().height ?? 0),
    diffsElementPx: round1(diffsElement?.getBoundingClientRect().height ?? 0),
    diffsElementPresent: diffsElement !== null,
  }
}

function traceProjectGit(event: string, details: Record<string, unknown> = {}) {
  if (!PROJECT_GIT_TRACE_ENABLED) return
  console.info('[project-git:diff-panel]', event, details)
}

const DIFF_WORKER_POOL_OPTIONS = {
  workerFactory: () => new Worker(DiffsWorkerUrl, { type: 'module' }),
  poolSize: 4,
} as const

const DIFF_HIGHLIGHTER_OPTIONS = {
  theme: DIFF_THEME,
  lineDiffType: 'word-alt',
} as const

const DIFF_SCROLLER_STYLE = {
  scrollbarColor: 'rgba(115, 115, 115, 0.35) transparent',
} as React.CSSProperties

const DIFF_SCROLLER_CLASS_NAME = [
  'browser-shell-diff-scroller h-full min-h-0 min-w-0 overflow-x-hidden overflow-y-scroll',
  'border-t border-[var(--window-c-separator,#e5e5e5)]',
  '[scrollbar-width:thin]',
  '[&::-webkit-scrollbar]:h-2',
  '[&::-webkit-scrollbar]:w-2',
  '[&::-webkit-scrollbar-track]:bg-transparent',
  '[&::-webkit-scrollbar-thumb]:rounded-full',
  '[&::-webkit-scrollbar-thumb]:border-2',
  '[&::-webkit-scrollbar-thumb]:border-solid',
  '[&::-webkit-scrollbar-thumb]:border-transparent',
  '[&::-webkit-scrollbar-thumb]:bg-neutral-500/35',
  '[&::-webkit-scrollbar-thumb]:bg-clip-content',
  'dark:[&::-webkit-scrollbar-thumb]:bg-neutral-400/35',
].join(' ')

export function ProjectGitDiffPanel({
  initialFilePath,
  projectPath,
  onClose,
  onInitialContentReady,
}: ProjectGitDiffPanelProps) {
  React.useEffect(() => {
    traceProjectGit('mount', { projectPath })
    if (isHeightTraceEnabled()) logHeightTrace('panel-mounted', { projectPath })
    return () => traceProjectGit('unmount', { projectPath })
  }, [projectPath])

  const {
    branchOptionsState,
    hasLoadedSelectedTarget,
    loadBranchOptions,
    refreshDiffPanel,
    requestFileLoad,
    selectBaseBranch,
    selectDiffMode,
    selectedBaseBranch,
    selectedDiffMode,
    state,
  } = useProjectGitDiffData({ projectPath, onInitialContentReady })
  const preferredEditor = useProjectGitPreferredEditor()
  const listRef = React.useRef<VirtualListHandle | null>(null)
  const selectedTargetFiles = React.useMemo(
    () => hasLoadedSelectedTarget ? state.files : [],
    [hasLoadedSelectedTarget, state.files],
  )
  const selectedTargetError = hasLoadedSelectedTarget ? state.error : null
  const { totals, hasTotals, partialTotals } = useDiffHeaderTotals(selectedTargetFiles)
  const normalizedInitialFilePath = React.useMemo(
    () => normalizeDiffTargetFilePath(initialFilePath),
    [initialFilePath],
  )
  const initialFileIndex = React.useMemo(
    () => normalizedInitialFilePath
      ? selectedTargetFiles.findIndex((file) => normalizeDiffTargetFilePath(file.path) === normalizedInitialFilePath)
      : -1,
    [normalizedInitialFilePath, selectedTargetFiles],
  )
  const scrollTargetIdentity = `${state.loadedTarget?.projectPath ?? projectPath}|${state.loadedTarget?.mode ?? ''}|${state.loadedTarget?.baseBranch ?? ''}|${state.baseCommitOid ?? ''}`
  const previousScrollTargetIdentityRef = React.useRef<string | null>(null)

  const listRows = React.useMemo<VirtualListRow[]>(
    () => selectedTargetFiles.map((entry) => ({
      key: entry.key,
      estimatedHeight: estimateDiffRowHeight(entry),
    })),
    [selectedTargetFiles],
  )

  // Height instrumentation: log every estimate change (expected) and every
  // ResizeObserver measurement (rendered) per file, with the estimate's
  // source and terms, so estimate-vs-reality mismatches are attributable.
  const loggedEstimatesRef = React.useRef(new Map<string, string>())
  React.useEffect(() => {
    if (!isHeightTraceEnabled()) return
    const logged = loggedEstimatesRef.current
    const liveKeys = new Set<string>()
    for (const entry of selectedTargetFiles) {
      liveKeys.add(entry.key)
      const explanation = explainDiffRowHeight(entry)
      const fingerprint = `${entry.load.kind}|${explanation.source}|${explanation.height}`
      if (logged.get(entry.key) === fingerprint) continue
      logged.set(entry.key, fingerprint)
      logHeightTrace('estimate', {
        path: entry.path,
        loadKind: entry.load.kind,
        source: explanation.source,
        estimated: explanation.height,
        lineRows: explanation.lineRows,
        separators: explanation.separators,
        additions: entry.additions,
        deletions: entry.deletions,
        hunkStats: entry.patchHunkStats ?? null,
      })
    }
    for (const key of Array.from(logged.keys())) {
      if (!liveKeys.has(key)) logged.delete(key)
    }
  }, [selectedTargetFiles])

  const handleRowMeasured = React.useCallback((measurement: {
    key: string
    measuredHeight: number
    estimatedHeight: number | null
    element: HTMLElement
  }) => {
    if (!isHeightTraceEnabled()) return
    const entry = selectedTargetFiles.find((file) => file.key === measurement.key)
    const explanation = entry ? explainDiffRowHeight(entry) : null
    const delta = measurement.estimatedHeight !== null
      ? Math.round((measurement.measuredHeight - measurement.estimatedHeight) * 10) / 10
      : null
    logHeightTrace('measured', {
      path: entry?.path ?? measurement.key,
      loadKind: entry?.load.kind,
      source: explanation?.source,
      estimated: measurement.estimatedHeight,
      measured: Math.round(measurement.measuredHeight * 10) / 10,
      delta,
      lineRows: explanation?.lineRows ?? null,
      separators: explanation?.separators ?? null,
      hunkStats: entry?.patchHunkStats ?? null,
      ...measureRowBreakdown(measurement.element),
    })
  }, [selectedTargetFiles])

  // Position the list exactly once per loaded target: at the requested file
  // when one was given, at the top otherwise. Exact arithmetic through the
  // virtual list — heights are known before content renders.
  React.useLayoutEffect(() => {
    if (!hasLoadedSelectedTarget || selectedTargetFiles.length === 0) return
    if (previousScrollTargetIdentityRef.current === scrollTargetIdentity) return
    if (normalizedInitialFilePath && initialFileIndex < 0) return
    previousScrollTargetIdentityRef.current = scrollTargetIdentity
    if (initialFileIndex >= 0) {
      listRef.current?.scrollToIndex(initialFileIndex)
    } else {
      listRef.current?.scrollToTop()
    }
  }, [
    hasLoadedSelectedTarget,
    initialFileIndex,
    normalizedInitialFilePath,
    scrollTargetIdentity,
    selectedTargetFiles.length,
  ])

  React.useEffect(() => {
    if (hasLoadedSelectedTarget && selectedTargetFiles.length > 0) return
    previousScrollTargetIdentityRef.current = null
  }, [hasLoadedSelectedTarget, selectedTargetFiles.length])

  // Lazy body loads are driven by the virtual list's overscan window: any
  // pending row entering it gets requested; the data hook bounds concurrency.
  const [visibleRange, setVisibleRange] = React.useState<{ startIndex: number; endIndex: number } | null>(null)
  const handleVisibleRangeChange = React.useCallback((startIndex: number, endIndex: number) => {
    setVisibleRange((current) =>
      current && current.startIndex === startIndex && current.endIndex === endIndex
        ? current
        : { startIndex, endIndex },
    )
  }, [])

  React.useEffect(() => {
    if (!visibleRange || !hasLoadedSelectedTarget) return
    for (
      let index = visibleRange.startIndex;
      index <= visibleRange.endIndex && index < selectedTargetFiles.length;
      index += 1
    ) {
      const entry = selectedTargetFiles[index]
      if (entry.load.kind === 'pending' || entry.load.kind === 'refreshing') {
        requestFileLoad(entry.key)
      }
    }
  }, [hasLoadedSelectedTarget, requestFileLoad, selectedTargetFiles, visibleRange])

  const renderListRow = React.useCallback((row: VirtualListRow, index: number) => {
    const entry = selectedTargetFiles[index]
    if (!entry || entry.key !== row.key) return null
    return (
      <DiffFileSection
        fileKey={entry.key}
        filePath={entry.path}
        entry={entry}
        projectPath={projectPath}
        preferredEditor={preferredEditor}
        onRequestLoad={requestFileLoad}
      />
    )
  }, [preferredEditor, projectPath, requestFileLoad, selectedTargetFiles])

  const showSelectedTargetContent = hasLoadedSelectedTarget
  const showLoadingState = !showSelectedTargetContent
  const currentBranchFromOptions = React.useMemo(
    () => branchOptionsState.currentBranch
      ?? branchOptionsState.branches.find((branch) => branch.isCurrent)?.name
      ?? null,
    [branchOptionsState.branches, branchOptionsState.currentBranch],
  )
  const displayedCurrentBranch = showSelectedTargetContent
    ? state.currentBranch ?? currentBranchFromOptions
    : currentBranchFromOptions ?? state.currentBranch
  const displayedBaseBranch = selectedBaseBranch
    ?? (showSelectedTargetContent ? state.baseBranch : null)
    ?? branchOptionsState.defaultBranch

  return (
    <section className="browser-shell-diff-panel relative flex h-full w-full min-w-0 flex-col overflow-hidden" aria-label="Diff viewer">
      <header className="relative z-50 flex shrink-0 flex-col overflow-visible border-b" style={{ borderColor: 'var(--window-c-separator, #e5e5e5)' }}>
        <div className="grid h-[37px] shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1 pl-2 pr-1">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center text-[13px] font-normal text-neutral-800 dark:text-neutral-100">
            <DiffScopeSelector
              mode={selectedDiffMode}
              onSelectMode={selectDiffMode}
            />
            {hasTotals ? (
              <div
                data-project-git-diff-toolbar-totals=""
                className="ml-2 flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap tabular-nums"
              >
                {totals.additions > 0 ? (
                  <span className="min-w-0 overflow-hidden text-ellipsis text-green-600 dark:text-green-400">+{totals.additions}</span>
                ) : null}
                {totals.deletions > 0 ? (
                  <span className="min-w-0 overflow-hidden text-ellipsis text-red-500 dark:text-red-400">-{totals.deletions}</span>
                ) : null}
                {partialTotals ? <span className="shrink-0 text-neutral-400 dark:text-neutral-500">…</span> : null}
              </div>
            ) : null}
          </div>
          <div data-project-git-diff-toolbar-actions="" className="flex shrink-0 items-center">
            <button
              type="button"
              className="grid size-7 shrink-0 place-items-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
              onClick={refreshDiffPanel}
              disabled={state.loading}
              aria-label="Refresh diffs"
            >
              <RefreshCw className={state.loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
            </button>
            <button
              type="button"
              className="grid size-7 shrink-0 place-items-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
              onClick={onClose}
              aria-label="Close diff viewer"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>
        {selectedDiffMode === 'branch' ? (
          <div className="flex h-8 shrink-0 items-center pb-1 pl-3.5 pr-2">
            <BranchCompareSelector
              branches={branchOptionsState.branches}
              currentBranch={displayedCurrentBranch}
              baseBranch={displayedBaseBranch}
              className="w-full"
              loading={branchOptionsState.loading}
              error={branchOptionsState.error}
              onRetry={loadBranchOptions}
              onSelectBaseBranch={selectBaseBranch}
            />
          </div>
        ) : null}
      </header>

      {selectedTargetError ? (
        <div className="border-b px-3 py-2 text-xs text-red-600 dark:text-red-400" style={{ borderColor: 'var(--window-c-separator, #e5e5e5)' }}>
          {selectedTargetError}
        </div>
      ) : null}

      <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-white dark:bg-neutral-950">
        {showLoadingState ? (
          <DiffPanelStatusMessage
            title="Loading diffs"
            subtitle="Checking changes..."
          />
        ) : selectedTargetFiles.length === 0 ? (
          <EmptyDiffState mode={selectedDiffMode} />
        ) : (
          <WorkerPoolContextProvider
            poolOptions={DIFF_WORKER_POOL_OPTIONS}
            highlighterOptions={DIFF_HIGHLIGHTER_OPTIONS}
          >
            <VirtualList
              ref={listRef}
              rows={listRows}
              renderRow={renderListRow}
              className={DIFF_SCROLLER_CLASS_NAME}
              style={DIFF_SCROLLER_STYLE}
              onVisibleRangeChange={handleVisibleRangeChange}
              onRowMeasured={handleRowMeasured}
            />
          </WorkerPoolContextProvider>
        )}
      </main>
    </section>
  )
}

function normalizeDiffTargetFilePath(path?: string | null): string | null {
  const normalized = path?.trim().replace(/\\/g, '/').replace(/^\/+/, '')
  return normalized ? normalized : null
}

function EmptyDiffState({ mode }: { mode: ProjectGitDiffMode }) {
  const copy = getEmptyDiffCopy(mode)
  return (
    <DiffPanelStatusMessage
      title={copy.title}
      subtitle={copy.subtitle}
    />
  )
}

function DiffPanelStatusMessage({
  title,
  subtitle,
}: {
  title: string
  subtitle: string
}) {
  return (
    <div className="absolute inset-0 flex min-h-0 flex-col items-center justify-center px-6 text-center">
      <div className="text-[13px] font-medium leading-5 text-neutral-700 dark:text-neutral-200">
        {title}
      </div>
      <div className="mt-1 text-[12px] leading-5 text-neutral-400 dark:text-neutral-500">
        {subtitle}
      </div>
    </div>
  )
}

function getEmptyDiffCopy(mode: ProjectGitDiffMode): { title: string; subtitle: string } {
  if (mode === 'staged') {
    return {
      title: 'No staged changes',
      subtitle: 'Accept edits to stage them',
    }
  }
  if (mode === 'unstaged') {
    return {
      title: 'No unstaged changes',
      subtitle: 'Make edits to see them here',
    }
  }
  return {
    title: 'No branch changes',
    subtitle: 'This branch matches the selected base',
  }
}
