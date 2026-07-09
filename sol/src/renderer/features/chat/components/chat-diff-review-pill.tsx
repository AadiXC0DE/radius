import * as React from 'react'
import { FileDiff } from 'lucide-react'

import type { AgentRunEntry } from '@inspector/chat-core'
import {
  collectFileChanges,
  type ChatFileChangeSummaryFile,
} from '@inspector/chat-ui'
import type {
  ProjectGitChangedEvent,
  ProjectGitDiffMode,
  ProjectGitStatusResponse,
} from '@shared/project-git/contracts'

const BRANCH_DIFF_REFRESH_DEBOUNCE_MS = 700
const CHAT_DIFF_PILL_DEBUG_RUN_ID = 'chat-diff-review-pill-v1'
const CHAT_DIFF_PILL_DEBUG_HYPOTHESIS_ID = 'missing-diff-pill'

type ChatDiffPillDebugWindow = Window & {
  browserShell?: {
    debugLog?: (payload: {
      runId: string
      hypothesisId: string
      location: string
      message: string
      data: Record<string, unknown>
    }) => Promise<boolean>
  }
}

type BranchDiffSummary = {
  mode: ProjectGitDiffMode
  fileCount: number
  additions: number
  deletions: number
  lineStatsReady: boolean
}

type FileStats = {
  additions: number
  deletions: number
}

type TurnScanDebugEntry = {
  runId: string | null
  turnId: string | null
  skippedStreamingRun: boolean
  itemCount: number
  fileCount: number | null
  firstPaths: string[]
}

type TurnScanResult = {
  action: ChatDiffReviewPillAction | null
  entries: TurnScanDebugEntry[]
  hiddenReason: string | null
}

export function logChatDiffPill(stage: string, detail: Record<string, unknown> = {}): void {
  const payload = {
    at: new Date().toISOString(),
    ...detail,
  }
  console.info('[browser-shell:chat-diff-pill]', stage, payload)
  const debugLog = (window as ChatDiffPillDebugWindow).browserShell?.debugLog
  if (typeof debugLog !== 'function') return
  void debugLog({
    runId: CHAT_DIFF_PILL_DEBUG_RUN_ID,
    hypothesisId: CHAT_DIFF_PILL_DEBUG_HYPOTHESIS_ID,
    location: `renderer:${stage}`,
    message: stage,
    data: {
      level: 'info',
      ...payload,
    },
  }).catch(() => {})
}

export type ChatDiffReviewPillAction =
  | {
      source: 'turn'
      run: AgentRunEntry
      turnId: string | null
      files: ChatFileChangeSummaryFile[]
      fileCount: number
      additions: number
      deletions: number
      lineStatsReady?: true
    }
  | {
      source: 'branch'
      mode: ProjectGitDiffMode
      files: []
      fileCount: number
      additions: number
      deletions: number
      lineStatsReady: boolean
    }

interface UseChatDiffReviewPillActionOptions {
  agentRuns: readonly AgentRunEntry[]
  isStreaming: boolean
  projectPath: string | null | undefined
  enabled?: boolean
}

interface ChatDiffReviewPillProps {
  action: ChatDiffReviewPillAction | null
  onClick: (action: ChatDiffReviewPillAction) => void
  variant?: 'pill' | 'newtab-control'
}

function sumFiles(files: readonly FileStats[]): Omit<BranchDiffSummary, 'mode' | 'lineStatsReady'> {
  return files.reduce(
    (total, file) => ({
      fileCount: total.fileCount + 1,
      additions: total.additions + Math.max(0, Number(file.additions) || 0),
      deletions: total.deletions + Math.max(0, Number(file.deletions) || 0),
    }),
    { fileCount: 0, additions: 0, deletions: 0 },
  )
}

function summarizeStatus(response: ProjectGitStatusResponse): BranchDiffSummary | null {
  if (!response.success || response.dirtyFileCount <= 0) return null
  return {
    mode: 'unstaged',
    fileCount: response.dirtyFileCount,
    additions: 0,
    deletions: 0,
    lineStatsReady: false,
  }
}

function useBranchDiffSummary(
  projectPath: string | null | undefined,
  enabled: boolean,
): BranchDiffSummary | null {
  const normalizedProjectPath = projectPath?.trim() || null
  const [summary, setSummary] = React.useState<BranchDiffSummary | null>(null)
  const requestIdRef = React.useRef(0)

  const refresh = React.useCallback(async () => {
    if (!enabled || !normalizedProjectPath) {
      logChatDiffPill('branch-summary:skip', {
        enabled,
        normalizedProjectPath,
        reason: !enabled ? 'disabled' : 'missing-project-path',
      })
      setSummary(null)
      return
    }

    const requestId = ++requestIdRef.current
    const summarizeMode = async (mode: ProjectGitDiffMode): Promise<BranchDiffSummary | null> => {
      try {
        logChatDiffPill('branch-summary:mode:start', {
          requestId,
          projectPath: normalizedProjectPath,
          mode,
        })
        const response = await window.browserShell.projectGit.branchDiffEnumerate({
          projectPath: normalizedProjectPath,
          mode,
        })
        if (!response.success) {
          logChatDiffPill('branch-summary:mode:failure', {
            requestId,
            projectPath: normalizedProjectPath,
            mode,
            error: response.error,
            errorType: response.errorType,
            isGitRepository: response.isGitRepository,
            currentBranch: response.currentBranch,
            baseBranch: response.baseBranch,
          })
          return null
        }
        const next = sumFiles(response.files)
        logChatDiffPill('branch-summary:mode:success', {
          requestId,
          projectPath: normalizedProjectPath,
          mode,
          currentBranch: response.currentBranch,
          baseBranch: response.baseBranch,
          baseCommitOid: response.baseCommitOid,
          changeVersion: response.changeVersion ?? null,
          fileCount: next.fileCount,
          additions: next.additions,
          deletions: next.deletions,
          firstPaths: response.files.slice(0, 12).map((file) => file.path),
        })
        return next.fileCount > 0 ? { mode, ...next, lineStatsReady: true } : null
      } catch (error) {
        logChatDiffPill('branch-summary:mode:error', {
          requestId,
          projectPath: normalizedProjectPath,
          mode,
          message: error instanceof Error ? error.message : String(error),
        })
        return null
      }
    }

    const summarizeDirtyStatus = async (): Promise<BranchDiffSummary | null> => {
      try {
        logChatDiffPill('branch-summary:status:start', {
          requestId,
          projectPath: normalizedProjectPath,
        })
        const response = await window.browserShell.projectGit.status({
          projectPath: normalizedProjectPath,
        })
        const next = summarizeStatus(response)
        logChatDiffPill('branch-summary:status:success', {
          requestId,
          projectPath: normalizedProjectPath,
          isGitRepository: response.isGitRepository,
          currentBranch: response.currentBranch,
          defaultBranch: response.defaultBranch,
          dirtyFileCount: response.dirtyFileCount,
          fileCount: next?.fileCount ?? 0,
          lineStatsReady: false,
          error: response.success ? null : response.error,
          errorType: response.success ? null : response.errorType,
        })
        return next
      } catch (error) {
        logChatDiffPill('branch-summary:status:error', {
          requestId,
          projectPath: normalizedProjectPath,
          message: error instanceof Error ? error.message : String(error),
        })
        return null
      }
    }

    const status = await summarizeDirtyStatus()
    if (requestId !== requestIdRef.current) {
      logChatDiffPill('branch-summary:stale-after-status', {
        requestId,
        latestRequestId: requestIdRef.current,
        projectPath: normalizedProjectPath,
      })
      return
    }
    if (status) {
      logChatDiffPill('branch-summary:status:fallback-selected', {
        requestId,
        projectPath: normalizedProjectPath,
        selectedMode: status.mode,
        fileCount: status.fileCount,
        lineStatsReady: false,
      })
      setSummary(status)
    }

    const [branch, unstaged, staged] = await Promise.all([
      summarizeMode('branch'),
      summarizeMode('unstaged'),
      summarizeMode('staged'),
    ])
    if (requestId !== requestIdRef.current) {
      logChatDiffPill('branch-summary:stale', {
        requestId,
        latestRequestId: requestIdRef.current,
        projectPath: normalizedProjectPath,
      })
      return
    }
    const nextSummary = unstaged ?? staged ?? branch ?? status ?? null
    logChatDiffPill('branch-summary:selected', {
      requestId,
      projectPath: normalizedProjectPath,
      selectedMode: nextSummary?.mode ?? null,
      fileCount: nextSummary?.fileCount ?? 0,
      additions: nextSummary?.additions ?? 0,
      deletions: nextSummary?.deletions ?? 0,
      lineStatsReady: nextSummary?.lineStatsReady ?? null,
      branchFileCount: branch?.fileCount ?? 0,
      unstagedFileCount: unstaged?.fileCount ?? 0,
      stagedFileCount: staged?.fileCount ?? 0,
      statusFileCount: status?.fileCount ?? 0,
      hiddenReason: nextSummary ? null : 'no-files-in-any-mode',
    })
    setSummary(nextSummary)
  }, [enabled, normalizedProjectPath])

  React.useEffect(() => {
    void refresh()
  }, [refresh])

  React.useEffect(() => {
    if (!enabled || !normalizedProjectPath) return undefined

    let disposed = false
    let watchId: string | null = null
    let refreshTimer: ReturnType<typeof window.setTimeout> | null = null

    logChatDiffPill('watch:start', {
      projectPath: normalizedProjectPath,
    })

    const scheduleRefresh = (reason: Record<string, unknown>) => {
      if (disposed) return
      if (refreshTimer !== null) window.clearTimeout(refreshTimer)
      logChatDiffPill('watch:schedule-refresh', {
        projectPath: normalizedProjectPath,
        debounceMs: BRANCH_DIFF_REFRESH_DEBOUNCE_MS,
        ...reason,
      })
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null
        void refresh()
      }, BRANCH_DIFF_REFRESH_DEBOUNCE_MS)
    }

    const unsubscribe = window.browserShell.projectGit.onChanged((event: ProjectGitChangedEvent) => {
      if (event.projectPath !== normalizedProjectPath && event.watchId !== watchId) return
      logChatDiffPill('watch:event', {
        projectPath: normalizedProjectPath,
        eventProjectPath: event.projectPath,
        eventWatchId: event.watchId,
        currentWatchId: watchId,
        source: event.source,
        reason: event.reason,
        changeVersion: event.changeVersion,
        paths: event.paths?.slice(0, 20) ?? [],
      })
      scheduleRefresh({ source: 'project-git-changed', changeVersion: event.changeVersion })
    })

    void window.browserShell.projectGit.watchChanges({ projectPath: normalizedProjectPath })
      .then((response) => {
        logChatDiffPill('watch:response', {
          projectPath: normalizedProjectPath,
          success: response.success,
          watchId: response.watchId ?? null,
          changeVersion: response.changeVersion,
          error: response.success ? null : response.error,
          errorType: response.success ? null : response.errorType,
        })
        if (!response.success || !response.watchId) return
        if (disposed) {
          void window.browserShell.projectGit.unwatchChanges({ watchId: response.watchId })
          return
        }
        watchId = response.watchId
      })
      .catch((error) => {
        logChatDiffPill('watch:error', {
          projectPath: normalizedProjectPath,
          message: error instanceof Error ? error.message : String(error),
        })
      })

    return () => {
      disposed = true
      logChatDiffPill('watch:cleanup', {
        projectPath: normalizedProjectPath,
        watchId,
      })
      unsubscribe()
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer)
        refreshTimer = null
      }
      if (watchId) {
        void window.browserShell.projectGit.unwatchChanges({ watchId })
        watchId = null
      }
    }
  }, [enabled, normalizedProjectPath, refresh])

  return summary
}

export function useChatDiffReviewPillAction({
  agentRuns,
  isStreaming,
  projectPath,
  enabled = true,
}: UseChatDiffReviewPillActionOptions): ChatDiffReviewPillAction | null {
  const branchSummary = useBranchDiffSummary(projectPath, enabled)
  const turnScan = React.useMemo<TurnScanResult>(() => {
    const entries: TurnScanDebugEntry[] = []
    if (!enabled) {
      return { action: null, entries, hiddenReason: 'disabled' }
    }
    if (agentRuns.length === 0) {
      return { action: null, entries, hiddenReason: 'no-agent-runs' }
    }
    const streamingRun = isStreaming ? agentRuns[agentRuns.length - 1] : null

    for (let index = agentRuns.length - 1; index >= 0; index -= 1) {
      const run = agentRuns[index]
      if (!run) continue
      if (run === streamingRun) {
        entries.push({
          runId: run.runId ?? null,
          turnId: run.turnId ?? null,
          skippedStreamingRun: true,
          itemCount: run.items.length,
          fileCount: null,
          firstPaths: [],
        })
        continue
      }
      const files = collectFileChanges(run.items)
      entries.push({
        runId: run.runId,
        turnId: run.turnId ?? null,
        skippedStreamingRun: false,
        itemCount: run.items.length,
        fileCount: files.length,
        firstPaths: files.slice(0, 12).map((file) => file.path),
      })
      if (files.length === 0) continue
      const totals = sumFiles(files)
      return {
        action: {
          source: 'turn',
          run,
          turnId: run.turnId ?? null,
          files,
          fileCount: totals.fileCount,
          additions: totals.additions,
          deletions: totals.deletions,
        },
        entries,
        hiddenReason: null,
      }
    }

    return { action: null, entries, hiddenReason: 'no-turn-file-changes' }
  }, [agentRuns, enabled, isStreaming])
  const latestTurnAction = turnScan.action

  const action = React.useMemo<ChatDiffReviewPillAction | null>(() => (
    latestTurnAction
      ? latestTurnAction
      : !branchSummary || branchSummary.fileCount === 0
        ? null
        : {
            source: 'branch',
            mode: branchSummary.mode,
            files: [],
            fileCount: branchSummary.fileCount,
            additions: branchSummary.additions,
            deletions: branchSummary.deletions,
            lineStatsReady: branchSummary.lineStatsReady,
          }
  ), [branchSummary, latestTurnAction])

  React.useEffect(() => {
    logChatDiffPill('turn-scan:summary', {
      enabled,
      isStreaming,
      agentRunCount: agentRuns.length,
      scannedRunCount: turnScan.entries.length,
      hiddenReason: turnScan.hiddenReason,
      selectedRunId: latestTurnAction?.source === 'turn' ? latestTurnAction.run.runId : null,
      selectedTurnId: latestTurnAction?.source === 'turn' ? latestTurnAction.turnId : null,
      selectedFileCount: latestTurnAction?.source === 'turn' ? latestTurnAction.fileCount : 0,
      entries: turnScan.entries.slice(0, 20),
    })
  }, [
    agentRuns.length,
    enabled,
    isStreaming,
    latestTurnAction,
    turnScan,
  ])

  React.useEffect(() => {
    logChatDiffPill('action:selected', {
      enabled,
      projectPath: projectPath?.trim() || null,
      isStreaming,
      agentRunCount: agentRuns.length,
      branchMode: branchSummary?.mode ?? null,
      branchFileCount: branchSummary?.fileCount ?? 0,
      branchLineStatsReady: branchSummary?.lineStatsReady ?? null,
      turnRunId: latestTurnAction?.source === 'turn' ? latestTurnAction.run.runId : null,
      turnFileCount: latestTurnAction?.source === 'turn' ? latestTurnAction.fileCount : 0,
      selectedSource: action?.source ?? null,
      selectedMode: action?.source === 'branch' ? action.mode : null,
      selectedFileCount: action?.fileCount ?? 0,
      hiddenReason: action
        ? null
        : !enabled
          ? 'disabled'
          : !(projectPath?.trim())
            ? 'missing-project-path'
            : isStreaming && agentRuns.length > 0 && !branchSummary
              ? 'streaming-run-and-no-branch-summary'
              : turnScan.hiddenReason ?? 'no-turn-or-branch-files',
    })
  }, [
    action,
    agentRuns.length,
    branchSummary,
    enabled,
    isStreaming,
    latestTurnAction,
    projectPath,
    turnScan.hiddenReason,
  ])

  return action
}

export function ChatDiffReviewPill({ action, onClick, variant = 'pill' }: ChatDiffReviewPillProps) {
  React.useEffect(() => {
    logChatDiffPill('pill:render', {
      rendered: Boolean(action),
      variant,
      source: action?.source ?? null,
      mode: action?.source === 'branch' ? action.mode : null,
      fileCount: action?.fileCount ?? 0,
      additions: action?.additions ?? 0,
      deletions: action?.deletions ?? 0,
    })
  }, [action, variant])

  if (!action) return null

  const fileLabel = action.fileCount === 1 ? '1 file' : `${action.fileCount} files`
  const label = action.source === 'turn' ? 'Review diffs' : 'View diffs'
  const lineStatsReady = action.source === 'turn' || action.lineStatsReady
  const additionsLabel = lineStatsReady ? `+${action.additions}` : '+...'
  const deletionsLabel = lineStatsReady ? `-${action.deletions}` : '-...'
  const ariaLabel = lineStatsReady
    ? `${label}, ${fileLabel}, ${action.additions} additions and ${action.deletions} deletions`
    : `${label}, ${fileLabel}, line counts loading`
  const handleClick = () => {
    logChatDiffPill('pill:click', {
      variant,
      source: action.source,
      mode: action.source === 'branch' ? action.mode : null,
      fileCount: action.fileCount,
      additions: action.additions,
      deletions: action.deletions,
      lineStatsReady,
    })
    onClick(action)
  }

  if (variant === 'newtab-control') {
    return (
      <button
        type="button"
        data-chat-diff-review-pill=""
        className="newtab-bottom-control"
        aria-label={ariaLabel}
        title={ariaLabel}
        onClick={handleClick}
      >
        <FileDiff size={15} strokeWidth={1.8} aria-hidden="true" />
        <span className="tabular-nums text-emerald-600 dark:text-emerald-400">{additionsLabel}</span>
        <span className="tabular-nums text-red-500 dark:text-red-400">{deletionsLabel}</span>
      </button>
    )
  }

  return (
    <button
      type="button"
      data-chat-diff-review-pill=""
      className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border border-[var(--chat-input-border)] bg-[var(--chat-input-bg)] px-2.5 text-xs font-medium text-[var(--theme-fg-primary)] backdrop-blur transition-colors hover:bg-[var(--browser-chrome-hover-bg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--chat-input-send-bg)]"
      aria-label={ariaLabel}
      title={ariaLabel}
      onClick={handleClick}
    >
      <FileDiff className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="shrink-0 tabular-nums text-emerald-600 dark:text-emerald-400">{additionsLabel}</span>
      <span className="shrink-0 tabular-nums text-red-500 dark:text-red-400">{deletionsLabel}</span>
    </button>
  )
}
