import * as React from 'react'
import type {
  ProjectGitBranchDiffFileResponse,
  ProjectGitChangedEvent,
  ProjectGitDiffMode,
} from '@shared/project-git/contracts'
import type {
  BranchOptionsState,
  DiffPanelState,
  DiffTarget,
  DiffTotals,
  FileEntry,
  FileLoadState,
} from '../lib/project-git-diff-panel-types'
import { parseFileDiffOffThread, parseFilePatchOffThread } from '../lib/project-git-diff-parse-client'
import {
  AUTO_LOAD_MAX_CONCURRENT_FILE_BODIES,
  EMPTY_BRANCH_OPTIONS_STATE,
  EMPTY_STATE,
  beginLoadingState,
  calculateDiffTotals,
  calculateSummaryMetrics,
  clearSummaryRefresh,
  commitSummaryError,
  commitSummaryException,
  commitSummarySuccess,
  createDiffTarget,
  diffTargetsEqual,
  hasDiffTotals,
  hasPartialDiffTotals,
  hasPendingDiffTotals,
  isLargeSummary,
  loadFileEntry,
  makeFileBodyBatchKey,
  makeTargetKey,
  patchSummarySuccess,
  syncSelectedTargetState,
  updateFileLoad,
  updateFileLoads,
} from '../lib/project-git-diff-data-state'

const FILE_BODY_BATCH_DELAY_MS = 16
const AUTO_RELOAD_FILE_LIMIT = 500
const AUTO_RELOAD_DIFF_PANEL = import.meta.env.VITE_INSPECTOR_PROJECT_GIT_AUTO_RELOAD === '1'
const PROJECT_GIT_TRACE_ENABLED = import.meta.env.VITE_INSPECTOR_PROJECT_GIT_TRACE === '1'

function traceProjectGit(event: string, details: Record<string, unknown> = {}) {
  if (!PROJECT_GIT_TRACE_ENABLED) return
  console.info('[project-git:diff-data]', event, details)
}

type PendingFileBodyRequest = {
  fileKey: string
  target: FileEntry
  resolve: (response: ProjectGitBranchDiffFileResponse) => void
  reject: (error: Error) => void
}

type FileBodyBatchState = {
  key: string | null
  target: DiffTarget | null
  timeoutId: number | null
  requests: Map<string, PendingFileBodyRequest>
}

export function useProjectGitDiffData({
  projectPath,
  onInitialContentReady,
}: {
  projectPath: string
  onInitialContentReady?: () => void
}) {
  const [state, setState] = React.useState<DiffPanelState>(EMPTY_STATE)
  const [branchOptionsState, setBranchOptionsState] =
    React.useState<BranchOptionsState>(EMPTY_BRANCH_OPTIONS_STATE)
  const [requestedBaseBranch, setRequestedBaseBranch] =
    React.useState<{ projectPath: string, branch: string } | null>(null)
  const [selectedDiffMode, setSelectedDiffMode] =
    React.useState<ProjectGitDiffMode>('branch')
  const [collapsedFiles, setCollapsedFiles] = React.useState<Set<string>>(() => new Set())
  const [hasStartedLoad, setHasStartedLoad] = React.useState(false)
  const requestIdRef = React.useRef(0)
  const branchRequestIdRef = React.useRef(0)
  const isDiffReloadingRef = React.useRef(false)
  const reloadAgainAfterCurrentRef = React.useRef(false)
  const loadDiffRef = React.useRef<(() => Promise<void>) | null>(null)
  const patchSummaryRef = React.useRef<((event: ProjectGitChangedEvent) => Promise<boolean>) | null>(null)
  // Fetches in flight, keyed by file key. Cleared when we start a fresh load.
  const inflightRef = React.useRef(new Map<string, Promise<void>>())
  const autoLoadQueueRef = React.useRef<string[]>([])
  const autoLoadActiveKeysRef = React.useRef(new Set<string>())
  const fileBodyBatchRef = React.useRef<FileBodyBatchState>({
    key: null,
    target: null,
    timeoutId: null,
    requests: new Map(),
  })
  const automaticLoadCommitFrameRef = React.useRef<number | null>(null)
  const pendingAutomaticLoadCommitsRef = React.useRef(new Map<string, FileLoadState>())
  const initialContentReadyRef = React.useRef(false)
  const stateRef = React.useRef(state)
  const selectedBaseBranch =
    requestedBaseBranch?.projectPath === projectPath ? requestedBaseBranch.branch : null
  const requestedTarget = React.useMemo(
    () => createDiffTarget(
      projectPath,
      selectedDiffMode,
      selectedDiffMode === 'branch' ? selectedBaseBranch : null,
    ),
    [projectPath, selectedBaseBranch, selectedDiffMode],
  )
  const requestedTargetRef = React.useRef(requestedTarget)

  React.useEffect(() => {
    requestedTargetRef.current = requestedTarget
  }, [requestedTarget])

  React.useEffect(() => {
    stateRef.current = state
  }, [state])

  const clearPendingAutomaticLoadCommits = React.useCallback(() => {
    if (automaticLoadCommitFrameRef.current !== null) {
      window.cancelAnimationFrame(automaticLoadCommitFrameRef.current)
      automaticLoadCommitFrameRef.current = null
    }
    pendingAutomaticLoadCommitsRef.current.clear()
  }, [])

  const flushPendingAutomaticLoadCommits = React.useCallback(() => {
    automaticLoadCommitFrameRef.current = null
    const updates = Array.from(
      pendingAutomaticLoadCommitsRef.current,
      ([fileKey, load]) => ({ fileKey, load }),
    )
    pendingAutomaticLoadCommitsRef.current.clear()
    if (updates.length === 0) return
    setState((current) => updateFileLoads(current, updates))
  }, [])

  const queueAutomaticLoadCommit = React.useCallback((fileKey: string, load: FileLoadState) => {
    pendingAutomaticLoadCommitsRef.current.set(fileKey, load)
    if (automaticLoadCommitFrameRef.current !== null) return
    automaticLoadCommitFrameRef.current = window.requestAnimationFrame(flushPendingAutomaticLoadCommits)
  }, [flushPendingAutomaticLoadCommits])

  const clearFileBodyBatch = React.useCallback((reason = 'Diff target changed.') => {
    const batch = fileBodyBatchRef.current
    if (batch.timeoutId !== null) {
      window.clearTimeout(batch.timeoutId)
    }
    for (const pending of batch.requests.values()) {
      pending.reject(new Error(reason))
    }
    fileBodyBatchRef.current = {
      key: null,
      target: null,
      timeoutId: null,
      requests: new Map(),
    }
  }, [])

  const flushFileBodyBatch = React.useCallback(() => {
    const batch = fileBodyBatchRef.current
    const target = batch.target
    const pendingRequests = Array.from(batch.requests.values())
    if (batch.timeoutId !== null) {
      window.clearTimeout(batch.timeoutId)
    }
    fileBodyBatchRef.current = {
      key: null,
      target: null,
      timeoutId: null,
      requests: new Map(),
    }
    if (!target || pendingRequests.length === 0) return

    let batchPromise: Promise<{ success: boolean; files: ProjectGitBranchDiffFileResponse[]; error?: string }>
    try {
      const files = pendingRequests.map((pending) => ({
        path: pending.target.path,
        mode: pending.target.mode,
        baseBlobOid: pending.target.baseBlobOid,
        currentBlobOid: pending.target.currentBlobOid,
      }))
      const loadedState = stateRef.current
      const snapshotBaseCommitOid =
        diffTargetsEqual(loadedState.loadedTarget, target) ? loadedState.baseCommitOid : null
      batchPromise = typeof window.browserShell.projectGit.branchDiffFiles === 'function'
        ? window.browserShell.projectGit.branchDiffFiles({
          projectPath: target.projectPath,
          files,
          baseCommitOid: snapshotBaseCommitOid,
        })
        : Promise.all(files.map((file) =>
          window.browserShell.projectGit.branchDiffFile({
            projectPath: target.projectPath,
            ...file,
          })
        )).then((responses) => ({
          success: true,
          files: responses,
        }))
    } catch (error) {
      const normalizedError = error instanceof Error ? error : new Error(String(error))
      pendingRequests.forEach((pending) => pending.reject(normalizedError))
      return
    }

    void batchPromise.then((response) => {
      pendingRequests.forEach((pending, index) => {
        const fileResponse = response.files[index]
        if (fileResponse) {
          pending.resolve(fileResponse)
          return
        }
        pending.reject(new Error(response.success ? 'Failed to load file diff.' : response.error))
      })
    }).catch((error) => {
      const normalizedError = error instanceof Error ? error : new Error(String(error))
      pendingRequests.forEach((pending) => pending.reject(normalizedError))
    })
  }, [])

  const requestBatchedFileBody = React.useCallback((
    target: DiffTarget,
    file: FileEntry,
  ): Promise<ProjectGitBranchDiffFileResponse> => new Promise((resolve, reject) => {
    const key = makeFileBodyBatchKey(target)
    const batch = fileBodyBatchRef.current
    if (batch.key !== null && batch.key !== key) {
      clearFileBodyBatch()
    }

    const nextBatch = fileBodyBatchRef.current
    const existing = nextBatch.requests.get(file.key)
    if (existing) {
      existing.reject(new Error('Superseded by a newer file diff request.'))
    }
    nextBatch.key = key
    nextBatch.target = target
    nextBatch.requests.set(file.key, {
      fileKey: file.key,
      target: file,
      resolve,
      reject,
    })
    if (nextBatch.timeoutId === null) {
      nextBatch.timeoutId = window.setTimeout(flushFileBodyBatch, FILE_BODY_BATCH_DELAY_MS)
    }
  }), [clearFileBodyBatch, flushFileBodyBatch])

  React.useEffect(() => {
    initialContentReadyRef.current = false
    setHasStartedLoad(false)
  }, [projectPath])

  React.useEffect(() => () => {
    clearFileBodyBatch('Diff panel unmounted.')
    clearPendingAutomaticLoadCommits()
  }, [clearFileBodyBatch, clearPendingAutomaticLoadCommits])

  const loadDiff = React.useCallback(async () => {
    if (!projectPath) {
      setState(EMPTY_STATE)
      return
    }

    const target = requestedTarget
    const requestId = ++requestIdRef.current
    isDiffReloadingRef.current = true
    reloadAgainAfterCurrentRef.current = false
    clearFileBodyBatch()
    clearPendingAutomaticLoadCommits()
    inflightRef.current = new Map()
    autoLoadQueueRef.current = []
    autoLoadActiveKeysRef.current = new Set()
    setHasStartedLoad(true)
    setState((current) => beginLoadingState(current, target, requestId))
    const startedAt = performance.now()
    traceProjectGit('load:start', {
      requestId,
      projectPath: target.projectPath,
      mode: target.mode,
      baseBranch: target.baseBranch,
    })

    try {
      const response = await window.browserShell.projectGit.branchDiffEnumerate({
        projectPath: target.projectPath,
        mode: target.mode,
        baseBranch: target.baseBranch,
      })
      if (requestId !== requestIdRef.current || !diffTargetsEqual(target, requestedTargetRef.current)) return

      traceProjectGit('load:enumerate-response', {
        requestId,
        target,
        success: response.success,
        fileCount: response.success ? response.files.length : 0,
        error: response.success ? null : response.error,
        elapsedMs: Math.round(performance.now() - startedAt),
      })

      if (!response.success) {
        setState((current) => commitSummaryError(current, target, response, requestId))
        return
      }

      const targetKey = makeTargetKey(target)
      const summaryMetrics = calculateSummaryMetrics(response.files)

      traceProjectGit('load:headers-ready', {
        requestId,
        target,
        fileCount: response.files.length,
        largeSummary: isLargeSummary(summaryMetrics),
        knownChangedLines: summaryMetrics.knownChangedLines,
        knownChangedBytes: summaryMetrics.knownChangedBytes,
        elapsedMs: Math.round(performance.now() - startedAt),
      })

      setState((current) => commitSummarySuccess(current, target, targetKey, response, requestId))
    } catch (error) {
      if (requestId !== requestIdRef.current || !diffTargetsEqual(target, requestedTargetRef.current)) return
      traceProjectGit('load:error', {
        requestId,
        target,
        elapsedMs: Math.round(performance.now() - startedAt),
        message: error instanceof Error ? error.message : String(error),
      })
      setState((current) => commitSummaryException(current, target, error, requestId))
    } finally {
      if (requestId === requestIdRef.current) {
        isDiffReloadingRef.current = false
        if (reloadAgainAfterCurrentRef.current) {
          reloadAgainAfterCurrentRef.current = false
          void loadDiff()
        }
      }
    }
  }, [clearFileBodyBatch, clearPendingAutomaticLoadCommits, projectPath, requestedTarget])

  React.useEffect(() => {
    loadDiffRef.current = loadDiff
  }, [loadDiff])

  const loadBranchOptions = React.useCallback(async () => {
    if (!projectPath) {
      setBranchOptionsState(EMPTY_BRANCH_OPTIONS_STATE)
      return
    }

    const requestId = ++branchRequestIdRef.current
    setBranchOptionsState((current) => ({ ...current, loading: true, error: null }))

    try {
      const response = await window.browserShell.projectGit.status({ projectPath })
      if (requestId !== branchRequestIdRef.current) return

      if (!response.success || !response.isGitRepository) {
        setBranchOptionsState({
          loading: false,
          branches: [],
          currentBranch: null,
          defaultBranch: null,
          error: response.success ? 'Folder is not inside a git repository.' : response.error,
        })
        return
      }

      setBranchOptionsState({
        loading: false,
        branches: response.branches,
        currentBranch: response.currentBranch,
        defaultBranch: response.defaultBranch,
        error: null,
      })
    } catch (error) {
      if (requestId !== branchRequestIdRef.current) return
      setBranchOptionsState({
        loading: false,
        branches: [],
        currentBranch: null,
        defaultBranch: null,
        error: error instanceof Error ? error.message : 'Unable to load branches.',
      })
    }
  }, [projectPath])

  const patchSummaryForChangedPaths = React.useCallback(async (event: ProjectGitChangedEvent): Promise<boolean> => {
    const paths = Array.isArray(event.paths) ? event.paths : []
    if (paths.length === 0) return false

    const current = stateRef.current
    const target = current.loadedTarget
    const targetKey = current.selectedTargetKey
    if (!target || !targetKey) return false
    if (!current.summariesByTargetKey[targetKey]) return false
    if (!diffTargetsEqual(target, requestedTargetRef.current)) return false

    const requestId = ++requestIdRef.current
    setState((previous) => syncSelectedTargetState({
      ...previous,
      loadingSummaryKeys: {
        ...previous.loadingSummaryKeys,
        [targetKey]: requestId,
      },
      loadingTarget: target,
    }, target, targetKey))

    try {
      const response = await window.browserShell.projectGit.branchDiffPathSummary({
        projectPath: target.projectPath,
        mode: target.mode,
        baseBranch: target.baseBranch,
        paths,
      })
      if (requestIdRef.current !== requestId) return true
      if (!response.success) {
        setState((previous) => clearSummaryRefresh(previous, targetKey, requestId))
        return false
      }
      setState((previous) =>
        patchSummarySuccess(
          clearSummaryRefresh(previous, targetKey, requestId),
          target,
          targetKey,
          response,
        )
      )
      return true
    } catch {
      if (requestIdRef.current === requestId) {
        setState((previous) => clearSummaryRefresh(previous, targetKey, requestId))
      }
      return false
    }
  }, [])

  React.useEffect(() => {
    patchSummaryRef.current = patchSummaryForChangedPaths
  }, [patchSummaryForChangedPaths])

  useProjectGitAutoReload({
    projectPath,
    enabled: AUTO_RELOAD_DIFF_PANEL
      && diffTargetsEqual(state.loadedTarget, requestedTarget)
      && state.files.length > 0
      && state.files.length <= AUTO_RELOAD_FILE_LIMIT,
    isDiffReloadingRef,
    loadDiffRef,
    patchSummaryRef,
    reloadAgainAfterCurrentRef,
  })

  React.useEffect(() => {
    void loadDiff()
  }, [loadDiff])

  React.useEffect(() => {
    void loadBranchOptions()
  }, [loadBranchOptions])

  React.useEffect(() => {
    if (!onInitialContentReady) return undefined
    if (!hasStartedLoad || state.loading || initialContentReadyRef.current) return undefined
    const hasRenderableContent = state.files.length === 0
      || state.files.some((file) =>
        file.load.kind === 'ready'
        || file.load.kind === 'refreshing'
        || file.load.kind === 'pending'
        || file.load.kind === 'deferred'
        || file.load.kind === 'too-large'
        || file.load.kind === 'binary'
        || file.load.kind === 'error'
      )
    if (!state.error && !hasRenderableContent) return undefined

    initialContentReadyRef.current = true
    traceProjectGit('initial-content-ready:schedule', {
      projectPath,
      fileCount: state.files.length,
      hasError: Boolean(state.error),
    })
    let frameOne = 0
    let frameTwo = 0

    frameOne = window.requestAnimationFrame(() => {
      frameTwo = window.requestAnimationFrame(() => {
        onInitialContentReady()
      })
    })

    return () => {
      window.cancelAnimationFrame(frameOne)
      window.cancelAnimationFrame(frameTwo)
    }
  }, [hasStartedLoad, onInitialContentReady, state.error, state.files, state.loading])

  // Drop collapsed-file entries that no longer exist after a refresh.
  React.useEffect(() => {
    setCollapsedFiles((current) => {
      if (current.size === 0) return current

      const visibleKeys = new Set(state.files.map((file) => file.key))
      const next = new Set<string>()
      current.forEach((fileKey) => {
        if (visibleKeys.has(fileKey)) next.add(fileKey)
      })

      return next.size === current.size ? current : next
    })
  }, [state.files])

  const refreshDiffPanel = React.useCallback(() => {
    void loadDiff()
    void loadBranchOptions()
  }, [loadBranchOptions, loadDiff])

  const selectBaseBranch = React.useCallback((branchName: string) => {
    if (!projectPath) return
    const target = createDiffTarget(projectPath, 'branch', branchName)
    const requestId = ++requestIdRef.current
    clearFileBodyBatch()
    clearPendingAutomaticLoadCommits()
    inflightRef.current = new Map()
    autoLoadQueueRef.current = []
    autoLoadActiveKeysRef.current = new Set()
    setState((current) => beginLoadingState(current, target, requestId))
    setRequestedBaseBranch({ projectPath, branch: branchName })
  }, [clearFileBodyBatch, clearPendingAutomaticLoadCommits, projectPath])

  const selectDiffMode = React.useCallback((mode: ProjectGitDiffMode) => {
    const target = createDiffTarget(
      projectPath,
      mode,
      mode === 'branch' ? selectedBaseBranch : null,
    )
    const requestId = ++requestIdRef.current
    clearFileBodyBatch()
    clearPendingAutomaticLoadCommits()
    inflightRef.current = new Map()
    autoLoadQueueRef.current = []
    autoLoadActiveKeysRef.current = new Set()
    setState((current) => beginLoadingState(current, target, requestId))
    setSelectedDiffMode(mode)
  }, [clearFileBodyBatch, clearPendingAutomaticLoadCommits, projectPath, selectedBaseBranch])

  const toggleFileCollapsed = React.useCallback((fileKey: string) => {
    setCollapsedFiles((current) => {
      const next = new Set(current)
      if (next.has(fileKey)) {
        next.delete(fileKey)
      } else {
        next.add(fileKey)
      }
      return next
    })
  }, [])

  const drainAutoLoadQueueRef = React.useRef<() => void>(() => undefined)
  const startFileLoad = React.useCallback((fileKey: string, target: FileEntry, automatic: boolean) => {
    const requestId = requestIdRef.current
    const loadTarget = stateRef.current.loadedTarget
    if (!loadTarget) return
    if (inflightRef.current.has(fileKey)) return

    if (automatic) {
      autoLoadActiveKeysRef.current.add(fileKey)
    }

    if (!automatic && target.load.kind !== 'refreshing') {
      setState((current) =>
        updateFileLoad(
          current,
          fileKey,
          target.load.kind === 'deferred'
            ? { kind: 'loading', reason: target.load.reason }
            : { kind: 'loading' },
        ),
      )
    }

    const promise = loadFileEntry(
      projectPath,
      target,
      { automatic, parseDiff: parseFileDiffOffThread, parsePatch: parseFilePatchOffThread },
      () => requestBatchedFileBody(loadTarget, target),
      traceProjectGit,
    )
      .then((load) => {
        // Stale request: a refresh happened while we were fetching.
        if (requestId !== requestIdRef.current || !diffTargetsEqual(loadTarget, requestedTargetRef.current)) return
        if (automatic) {
          queueAutomaticLoadCommit(fileKey, load)
          return
        }
        setState((current) => updateFileLoad(current, fileKey, load))
      })
      .catch((error) => {
        if (requestId !== requestIdRef.current || !diffTargetsEqual(loadTarget, requestedTargetRef.current)) return
        const load: FileLoadState = {
          kind: 'error',
          message: error instanceof Error ? error.message : 'Failed to load file diff.',
        }
        if (automatic) {
          queueAutomaticLoadCommit(fileKey, load)
          return
        }
        setState((current) => updateFileLoad(current, fileKey, load))
      })
      .finally(() => {
        inflightRef.current.delete(fileKey)
        if (automatic) {
          autoLoadActiveKeysRef.current.delete(fileKey)
          drainAutoLoadQueueRef.current()
        }
      })

    inflightRef.current.set(fileKey, promise)
  }, [projectPath, queueAutomaticLoadCommit, requestBatchedFileBody])

  const drainAutoLoadQueue = React.useCallback(() => {
    const current = stateRef.current
    if (current.loading) return
    if (!diffTargetsEqual(current.loadedTarget, requestedTargetRef.current)) return

    while (
      autoLoadActiveKeysRef.current.size < AUTO_LOAD_MAX_CONCURRENT_FILE_BODIES
      && autoLoadQueueRef.current.length > 0
    ) {
      const nextFileKey = autoLoadQueueRef.current.shift()
      if (!nextFileKey || inflightRef.current.has(nextFileKey)) continue
      const target = current.files.find((file) => file.key === nextFileKey)
      if (!target || target.load.kind !== 'pending') continue
      startFileLoad(nextFileKey, target, true)
    }
  }, [startFileLoad])

  React.useEffect(() => {
    drainAutoLoadQueueRef.current = drainAutoLoadQueue
  }, [drainAutoLoadQueue])

  // Lazy per-file fetch: kicked off when a card mounts (it's in the
  // virtualized window) or when a previously-failed entry is retried.
  const requestFileLoad = React.useCallback((fileKey: string) => {
    stateRef.current = state
    if (state.loading) return
    if (!diffTargetsEqual(state.loadedTarget, requestedTarget)) return
    if (inflightRef.current.has(fileKey)) return

    const target = state.files.find((file) => file.key === fileKey)
    if (!target) return
    if (
      target.load.kind === 'loading'
      || target.load.kind === 'ready'
      || target.load.kind === 'binary'
      || target.load.kind === 'too-large'
    ) return
    if (target.load.kind === 'deferred' && !target.load.canLoad) return

    if (target.load.kind === 'refreshing') {
      startFileLoad(fileKey, target, true)
      return
    }

    if (target.load.kind === 'pending') {
      if (!autoLoadQueueRef.current.includes(fileKey)) {
        autoLoadQueueRef.current.push(fileKey)
      }
      drainAutoLoadQueue()
      return
    }

    startFileLoad(fileKey, target, false)
  }, [
    drainAutoLoadQueue,
    requestedTarget,
    startFileLoad,
    state.files,
    state.loadedTarget,
    state.loading,
  ])

  const requestedTargetKey = makeTargetKey(requestedTarget)
  const hasLoadedSelectedTarget = Boolean(state.summariesByTargetKey[requestedTargetKey])
    && diffTargetsEqual(state.selectedTarget, requestedTarget)
  const isLoadingSelectedTarget = Boolean(state.loadingSummaryKeys[requestedTargetKey])
    && diffTargetsEqual(state.loadingTarget, requestedTarget)

  return {
    branchOptionsState,
    collapsedFiles,
    hasLoadedSelectedTarget,
    isLoadingSelectedTarget,
    loadBranchOptions,
    refreshDiffPanel,
    requestFileLoad,
    requestedTarget,
    selectBaseBranch,
    selectDiffMode,
    selectedBaseBranch,
    selectedDiffMode,
    state,
    toggleFileCollapsed,
  }
}

export function useDiffHeaderTotals(files: FileEntry[]): {
  totals: DiffTotals
  hasTotals: boolean
  partialTotals: boolean
} {
  const rawTotals = React.useMemo(() => calculateDiffTotals(files), [files])
  const hasPendingTotals = React.useMemo(() => files.some(hasPendingDiffTotals), [files])
  const partialTotals = React.useMemo(() => files.some(hasPartialDiffTotals), [files])
  const lastVisibleTotalsRef = React.useRef<DiffTotals>({ additions: 0, deletions: 0 })
  const hasRawTotals = hasDiffTotals(rawTotals)
  const hasLastVisibleTotals = hasDiffTotals(lastVisibleTotalsRef.current)
  const totals = hasPendingTotals && !hasRawTotals && hasLastVisibleTotals
    ? lastVisibleTotalsRef.current
    : rawTotals

  React.useEffect(() => {
    if (hasRawTotals || !hasPendingTotals) {
      lastVisibleTotalsRef.current = rawTotals
    }
  }, [hasPendingTotals, hasRawTotals, rawTotals])

  return {
    totals,
    hasTotals: hasDiffTotals(totals),
    partialTotals,
  }
}

function useProjectGitAutoReload({
  projectPath,
  enabled,
  isDiffReloadingRef,
  loadDiffRef,
  patchSummaryRef,
  reloadAgainAfterCurrentRef,
}: {
  projectPath: string
  enabled: boolean
  isDiffReloadingRef: React.MutableRefObject<boolean>
  loadDiffRef: React.MutableRefObject<(() => Promise<void>) | null>
  patchSummaryRef: React.MutableRefObject<((event: ProjectGitChangedEvent) => Promise<boolean>) | null>
  reloadAgainAfterCurrentRef: React.MutableRefObject<boolean>
}) {
  const autoReloadTimerRef = React.useRef<number | null>(null)
  const watchIdRef = React.useRef<string | null>(null)

  const clearAutoReloadTimer = React.useCallback(() => {
    if (!autoReloadTimerRef.current) return
    window.clearTimeout(autoReloadTimerRef.current)
    autoReloadTimerRef.current = null
  }, [])

  const scheduleAutoReload = React.useCallback((event: ProjectGitChangedEvent) => {
    if (isDiffReloadingRef.current) {
      reloadAgainAfterCurrentRef.current = true
      return
    }

    clearAutoReloadTimer()
    autoReloadTimerRef.current = window.setTimeout(() => {
      autoReloadTimerRef.current = null
      if (isDiffReloadingRef.current) {
        reloadAgainAfterCurrentRef.current = true
        return
      }
      const runReload = async () => {
        const hasPathSummary = Array.isArray(event.paths) && event.paths.length > 0
        if (hasPathSummary && patchSummaryRef.current) {
          isDiffReloadingRef.current = true
          const handled = await patchSummaryRef.current(event).catch(() => false)
          isDiffReloadingRef.current = false
          if (handled) {
            if (reloadAgainAfterCurrentRef.current) {
              reloadAgainAfterCurrentRef.current = false
              void loadDiffRef.current?.()
            }
            return
          }
        }
        void loadDiffRef.current?.()
      }
      void runReload()
    }, 250)
  }, [clearAutoReloadTimer, isDiffReloadingRef, loadDiffRef, patchSummaryRef, reloadAgainAfterCurrentRef])

  React.useEffect(() => {
    if (!projectPath || !enabled) return

    let disposed = false
    let localWatchId: string | null = null

    const stopListening = window.browserShell.projectGit.onChanged((event: ProjectGitChangedEvent) => {
      if (disposed) return
      if (event.watchId !== watchIdRef.current) return
      if (event.projectPath !== projectPath) return
      scheduleAutoReload(event)
    })

    void window.browserShell.projectGit.watchChanges({ projectPath }).then((response) => {
      if (!response.success) return
      localWatchId = response.watchId

      if (disposed) {
        void window.browserShell.projectGit.unwatchChanges({ watchId: response.watchId })
        return
      }

      watchIdRef.current = response.watchId
    }).catch(() => {
      // The diff panel still supports manual refresh if the watcher fails.
    })

    return () => {
      disposed = true
      clearAutoReloadTimer()
      reloadAgainAfterCurrentRef.current = false
      if (watchIdRef.current === localWatchId) {
        watchIdRef.current = null
      }
      stopListening()
      if (localWatchId) {
        void window.browserShell.projectGit.unwatchChanges({ watchId: localWatchId })
      }
    }
  }, [clearAutoReloadTimer, enabled, projectPath, reloadAgainAfterCurrentRef, scheduleAutoReload])
}
