import * as React from 'react'
import { Virtualizer, WorkerPoolContextProvider } from '@pierre/diffs/react'
import DiffsWorkerUrl from '../project-git-diffs-worker.ts?worker&url'
import { RefreshCw, X } from 'lucide-react'

import type { ProjectGitDiffMode } from '@shared/project-git/contracts'
import { DiffFileSection } from './project-git-diff-file-section'
import { PROJECT_GIT_DIFF_RENDERED_FILE_PAGE_SIZE } from './project-git-diff-panel-constants'
import { BranchCompareSelector, DiffScopeSelector } from './project-git-diff-panel-controls'
import type { FileEntry, ProjectGitDiffPanelProps } from './project-git-diff-panel-types'
import { DIFF_THEME } from './project-git-diff-rendering'
import { useProjectGitDiffData, useDiffHeaderTotals } from './use-project-git-diff-data'
import { useProjectGitPreferredEditor } from './use-project-git-preferred-editor'

const PROJECT_GIT_TRACE_ENABLED = import.meta.env.VITE_INSPECTOR_PROJECT_GIT_TRACE === '1'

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

const INITIAL_RENDERED_FILE_LIMIT = PROJECT_GIT_DIFF_RENDERED_FILE_PAGE_SIZE
const RENDERED_FILE_INCREMENT = PROJECT_GIT_DIFF_RENDERED_FILE_PAGE_SIZE
const INITIAL_SCROLL_PRESERVATION_SUPPRESSION_MS = 1600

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
  const virtualizerHostRef = React.useRef<HTMLDivElement | null>(null)
  const selectedTargetFiles = React.useMemo(
    () => hasLoadedSelectedTarget ? state.files : [],
    [hasLoadedSelectedTarget, state.files],
  )
  const selectedTargetError = hasLoadedSelectedTarget ? state.error : null
  const { totals, hasTotals, partialTotals } = useDiffHeaderTotals(selectedTargetFiles)
  const [renderedFileLimit, setRenderedFileLimit] = React.useState(INITIAL_RENDERED_FILE_LIMIT)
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
  const fileListIdentity = `${state.loadedTarget?.projectPath ?? projectPath}|${state.loadedTarget?.mode ?? ''}|${state.loadedTarget?.baseBranch ?? ''}|${state.baseCommitOid ?? ''}|${state.changeVersion ?? ''}|${selectedTargetFiles.length}|${selectedTargetFiles[0]?.key ?? ''}|${selectedTargetFiles.at(-1)?.key ?? ''}`
  const scrollTargetIdentity = `${state.loadedTarget?.projectPath ?? projectPath}|${state.loadedTarget?.mode ?? ''}|${state.loadedTarget?.baseBranch ?? ''}|${state.baseCommitOid ?? ''}`
  const previousScrollTargetIdentityRef = React.useRef<string | null>(null)
  const [suppressInitialScrollPreservation, setSuppressInitialScrollPreservation] = React.useState(false)

  React.useEffect(() => {
    setRenderedFileLimit(INITIAL_RENDERED_FILE_LIMIT)
  }, [fileListIdentity])

  React.useEffect(() => {
    if (initialFileIndex < 0) return
    setRenderedFileLimit((current) => Math.max(current, initialFileIndex + 1))
  }, [initialFileIndex])

  React.useEffect(() => {
    if (hasLoadedSelectedTarget && selectedTargetFiles.length > 0) return
    previousScrollTargetIdentityRef.current = null
    setSuppressInitialScrollPreservation(false)
  }, [hasLoadedSelectedTarget, selectedTargetFiles.length])

  const visibleFiles = React.useMemo(
    () => selectedTargetFiles.slice(0, renderedFileLimit),
    [renderedFileLimit, selectedTargetFiles],
  )
  useSharedViewportFileLoader({
    enabled: hasLoadedSelectedTarget,
    files: visibleFiles,
    rootHostRef: virtualizerHostRef,
    onRequestLoad: requestFileLoad,
  })
  const hiddenFileCount = Math.max(selectedTargetFiles.length - visibleFiles.length, 0)
  const nextFileCount = Math.min(RENDERED_FILE_INCREMENT, hiddenFileCount)
  const loadMoreFiles = React.useCallback(() => {
    setRenderedFileLimit((current) => Math.min(current + RENDERED_FILE_INCREMENT, selectedTargetFiles.length))
  }, [selectedTargetFiles.length])
  const hasInitialAutoPreviewLoads = React.useMemo(
    () => visibleFiles.some(isInitialAutoPreviewLoad),
    [visibleFiles],
  )
  const diffScrollerStyle = React.useMemo(
    () => ({
      ...DIFF_SCROLLER_STYLE,
      overflowAnchor: suppressInitialScrollPreservation ? 'none' : undefined,
    }) as React.CSSProperties,
    [suppressInitialScrollPreservation],
  )
  React.useLayoutEffect(() => {
    if (!hasLoadedSelectedTarget || selectedTargetFiles.length === 0) return undefined
    if (normalizedInitialFilePath) return undefined
    if (previousScrollTargetIdentityRef.current === scrollTargetIdentity) return undefined
    previousScrollTargetIdentityRef.current = scrollTargetIdentity
    setSuppressInitialScrollPreservation(true)
    scrollDiffPanelToTop(virtualizerHostRef.current)

    let frameOne = 0
    let frameTwo = 0
    frameOne = window.requestAnimationFrame(() => {
      scrollDiffPanelToTop(virtualizerHostRef.current)
      frameTwo = window.requestAnimationFrame(() => {
        scrollDiffPanelToTop(virtualizerHostRef.current)
      })
    })

    return () => {
      window.cancelAnimationFrame(frameOne)
      window.cancelAnimationFrame(frameTwo)
    }
  }, [hasLoadedSelectedTarget, normalizedInitialFilePath, scrollTargetIdentity, selectedTargetFiles.length])

  React.useLayoutEffect(() => {
    if (!normalizedInitialFilePath || initialFileIndex < 0) return undefined
    if (renderedFileLimit <= initialFileIndex) return undefined

    let frameOne = 0
    let frameTwo = 0
    frameOne = window.requestAnimationFrame(() => {
      frameTwo = window.requestAnimationFrame(() => {
        scrollDiffPanelToFile(virtualizerHostRef.current, normalizedInitialFilePath)
      })
    })

    return () => {
      window.cancelAnimationFrame(frameOne)
      window.cancelAnimationFrame(frameTwo)
    }
  }, [initialFileIndex, normalizedInitialFilePath, renderedFileLimit])

  React.useEffect(() => {
    if (!suppressInitialScrollPreservation) return undefined
    if (hasInitialAutoPreviewLoads) {
      const timeoutId = window.setTimeout(() => {
        setSuppressInitialScrollPreservation(false)
      }, INITIAL_SCROLL_PRESERVATION_SUPPRESSION_MS)
      return () => window.clearTimeout(timeoutId)
    }

    let frameOne = 0
    let frameTwo = 0
    frameOne = window.requestAnimationFrame(() => {
      frameTwo = window.requestAnimationFrame(() => {
        setSuppressInitialScrollPreservation(false)
      })
    })

    return () => {
      window.cancelAnimationFrame(frameOne)
      window.cancelAnimationFrame(frameTwo)
    }
  }, [hasInitialAutoPreviewLoads, suppressInitialScrollPreservation])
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
            <div ref={virtualizerHostRef} className="h-full min-h-0 min-w-0 overflow-hidden">
              <Virtualizer
                className={DIFF_SCROLLER_CLASS_NAME}
                style={diffScrollerStyle}
                contentClassName="flex min-w-0 w-full flex-col"
              >
                {visibleFiles.map((entry) => (
                  <DiffFileSection
                    key={entry.key}
                    fileKey={entry.key}
                    filePath={entry.path}
                    entry={entry}
                    projectPath={projectPath}
                    preferredEditor={preferredEditor}
                    preserveScrollOnBodyReady={!suppressInitialScrollPreservation}
                    onRequestLoad={requestFileLoad}
                  />
                ))}
                {hiddenFileCount > 0 ? (
                  <LoadMoreDiffFiles
                    key="load-more-diff-files"
                    hiddenFileCount={hiddenFileCount}
                    nextFileCount={nextFileCount}
                    onLoadMore={loadMoreFiles}
                  />
                ) : null}
              </Virtualizer>
            </div>
          </WorkerPoolContextProvider>
        )}
      </main>
    </section>
  )
}

function isInitialAutoPreviewLoad(file: FileEntry): boolean {
  return file.load.kind === 'pending'
    || (file.load.kind === 'loading' && !file.load.reason)
}

function scrollDiffPanelToTop(host: HTMLDivElement | null) {
  const scroller = getDiffPanelScroller(host)
  if (!scroller) return
  scroller.scrollTop = 0
}

function scrollDiffPanelToFile(host: HTMLDivElement | null, filePath: string) {
  const scroller = getDiffPanelScroller(host)
  if (!scroller) return
  const target = scroller.querySelector<HTMLElement>(`[data-project-git-diff-file-path="${cssEscape(filePath)}"]`)
  target?.scrollIntoView({ block: 'start' })
}

function getDiffPanelScroller(host: HTMLDivElement | null): HTMLElement | null {
  const scroller = host?.firstElementChild
  return scroller instanceof HTMLElement ? scroller : null
}

function normalizeDiffTargetFilePath(path?: string | null): string | null {
  const normalized = path?.trim().replace(/\\/g, '/').replace(/^\/+/, '')
  return normalized ? normalized : null
}

function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value)
  return value.replace(/["\\]/g, '\\$&')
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

function LoadMoreDiffFiles({
  hiddenFileCount,
  nextFileCount,
  onLoadMore,
}: {
  hiddenFileCount: number
  nextFileCount: number
  onLoadMore: () => void
}) {
  return (
    <div
      className="flex items-center justify-between gap-3 border-b px-3 py-2 text-[11px]"
      style={{
        background: 'var(--diffs-bg, #fff)',
        borderColor: 'var(--window-c-separator, #e5e5e5)',
      }}
    >
      <span className="min-w-0 truncate text-neutral-500 dark:text-neutral-400">
        {hiddenFileCount.toLocaleString()} more files
      </span>
      <button
        type="button"
        className="shrink-0 rounded border px-2 py-1 font-medium text-neutral-700 transition-colors hover:bg-neutral-50 dark:text-neutral-200 dark:hover:bg-neutral-900"
        style={{ borderColor: 'var(--window-c-separator, #e5e5e5)' }}
        onClick={onLoadMore}
      >
        Load {nextFileCount.toLocaleString()} more diffs
      </button>
    </div>
  )
}

function useSharedViewportFileLoader({
  enabled,
  files,
  rootHostRef,
  onRequestLoad,
}: {
  enabled: boolean
  files: Array<{ key: string, load: { kind: string } }>
  rootHostRef: React.RefObject<HTMLDivElement | null>
  onRequestLoad: (fileKey: string) => void
}) {
  const pendingFileKeys = React.useMemo(
    () => files
      .filter((file) => file.load.kind === 'pending' || file.load.kind === 'refreshing')
      .map((file) => file.key),
    [files],
  )
  const pendingFileKey = pendingFileKeys.join('|')

  React.useEffect(() => {
    if (!enabled || pendingFileKey.length === 0) return undefined
    const animationFrame = window.requestAnimationFrame(() => {
      for (const fileKey of pendingFileKeys) {
        onRequestLoad(fileKey)
      }
    })

    const root = rootHostRef.current?.firstElementChild
    if (!(root instanceof HTMLElement)) {
      return () => window.cancelAnimationFrame(animationFrame)
    }

    const pendingNodes = Array.from(
      root.querySelectorAll<HTMLElement>('[data-project-git-diff-load-pending="true"]'),
    )
    if (pendingNodes.length === 0) {
      return () => window.cancelAnimationFrame(animationFrame)
    }

    if (!('IntersectionObserver' in window)) {
      return () => window.cancelAnimationFrame(animationFrame)
    }

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting && entry.intersectionRatio <= 0) continue
        const node = entry.target
        if (!(node instanceof HTMLElement)) continue
        const fileKey = node.dataset.projectGitDiffFileKey
        if (!fileKey) continue
        onRequestLoad(fileKey)
        observer.unobserve(node)
      }
    }, {
      root,
      rootMargin: '800px 0px',
      threshold: 0,
    })

    for (const node of pendingNodes) {
      observer.observe(node)
    }
    return () => {
      window.cancelAnimationFrame(animationFrame)
      observer.disconnect()
    }
  }, [enabled, onRequestLoad, pendingFileKey, pendingFileKeys, rootHostRef])
}
