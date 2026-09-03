import type {
  ProjectGitChangedEvent,
  ProjectGitStatusRequest,
  ProjectGitStatusResponse,
} from '@shared/project-git/contracts'
import {
  cacheProjectGitSurfaceStatus,
  getCachedProjectGitSurfaceStatus,
} from '../../tabs/internal-pages/project-git-surface-state'
import {
  acquireProjectGitChangeWatch,
  type ProjectGitChangeWatchApi,
} from './project-git-watch-registry'
import { debugProjectGitBranchSync } from '../debug/project-git-branch-sync-debug'

export type ProjectGitLiveStatusReason = 'snapshot' | 'initial' | 'head-change' | 'command'

export interface ProjectGitLiveStatusUpdate {
  reason: ProjectGitLiveStatusReason
  response: ProjectGitStatusResponse
}

export interface ProjectGitLiveStatusApi extends ProjectGitChangeWatchApi {
  status: (request: ProjectGitStatusRequest) => Promise<ProjectGitStatusResponse>
}

type StatusListener = (update: ProjectGitLiveStatusUpdate) => void

type LiveStatusEntry = {
  api: ProjectGitLiveStatusApi
  disposed: boolean
  listeners: Set<StatusListener>
  projectPath: string
  queuedReason: ProjectGitLiveStatusReason | null
  refreshPromise: Promise<ProjectGitStatusResponse> | null
  releaseWatch: () => void
  response: ProjectGitStatusResponse | null
  revision: number
}

const activeStatusByProject = new Map<string, LiveStatusEntry>()

function normalizeProjectPath(projectPath: string): string {
  return projectPath.trim()
}

function browserShellProjectGitApi(): ProjectGitLiveStatusApi {
  return window.browserShell.projectGit
}

export function isProjectGitHeadChange(event: ProjectGitChangedEvent): boolean {
  return event.reason.split(',').some((reason) => {
    const separatorIndex = reason.indexOf(':')
    const metadataPath = separatorIndex >= 0 ? reason.slice(separatorIndex + 1) : reason
    return metadataPath === 'HEAD'
  })
}

function applyCurrentBranch(
  response: ProjectGitStatusResponse,
  currentBranch: string | null,
): ProjectGitStatusResponse | null {
  if (!response.success) return null
  const hasCurrentBranch = currentBranch
    ? response.branches.some((branch) => branch.name === currentBranch)
    : true
  const branches = response.branches.map((branch) => ({
    ...branch,
    isCurrent: branch.name === currentBranch,
    uncommittedFileCount: branch.name === currentBranch ? response.dirtyFileCount : 0,
  }))
  if (currentBranch && !hasCurrentBranch) {
    branches.unshift({
      name: currentBranch,
      isCurrent: true,
      uncommittedFileCount: response.dirtyFileCount,
    })
  }
  return {
    ...response,
    currentBranch,
    branches,
  }
}

function notifyEntry(
  entry: LiveStatusEntry,
  response: ProjectGitStatusResponse,
  reason: ProjectGitLiveStatusReason,
): void {
  if (entry.disposed) return
  entry.response = response
  debugProjectGitBranchSync('live-status:notify', {
    projectPath: entry.projectPath,
    reason,
    revision: entry.revision,
    listenerCount: entry.listeners.size,
    success: response.success,
    currentBranch: response.currentBranch,
  })
  cacheProjectGitSurfaceStatus(response)
  const update = { response, reason } as const
  for (const listener of entry.listeners) listener(update)
}

function refreshEntry(
  entry: LiveStatusEntry,
  reason: ProjectGitLiveStatusReason,
): Promise<ProjectGitStatusResponse> {
  if (entry.refreshPromise) {
    if (reason === 'head-change') entry.queuedReason = 'head-change'
    return entry.refreshPromise
  }

  const startedAtRevision = entry.revision
  const refreshPromise = entry.api.status({ projectPath: entry.projectPath })
    .then((response) => {
      if (entry.revision === startedAtRevision) notifyEntry(entry, response, reason)
      return response
    })
    .finally(() => {
      if (entry.refreshPromise !== refreshPromise) return
      entry.refreshPromise = null
      const queuedReason = entry.queuedReason
      entry.queuedReason = null
      if (queuedReason && !entry.disposed) {
        void refreshEntry(entry, queuedReason).catch(() => {})
      }
    })
  entry.refreshPromise = refreshPromise
  return refreshPromise
}

function createEntry(projectPath: string, api: ProjectGitLiveStatusApi): LiveStatusEntry {
  const cached = getCachedProjectGitSurfaceStatus(projectPath)?.response ?? null
  const entry: LiveStatusEntry = {
    api,
    disposed: false,
    listeners: new Set(),
    projectPath,
    queuedReason: null,
    refreshPromise: null,
    releaseWatch: () => {},
    response: cached,
    revision: 0,
  }
  entry.releaseWatch = acquireProjectGitChangeWatch(projectPath, api, {
    onChanged: (event) => {
      if (!isProjectGitHeadChange(event)) return
      if (Object.hasOwn(event, 'currentBranch') && entry.response) {
        const patched = applyCurrentBranch(entry.response, event.currentBranch ?? null)
        if (patched) {
          entry.revision += 1
          notifyEntry(entry, patched, 'head-change')
          return
        }
      }
      void refreshEntry(entry, 'head-change').catch(() => {})
    },
  })
  return entry
}

export function subscribeProjectGitLiveStatus(
  projectPath: string,
  listener: StatusListener,
  api: ProjectGitLiveStatusApi = browserShellProjectGitApi(),
): () => void {
  const normalizedProjectPath = normalizeProjectPath(projectPath)
  if (!normalizedProjectPath) return () => {}

  let entry = activeStatusByProject.get(normalizedProjectPath)
  const shouldRefresh = !entry
  if (!entry) {
    entry = createEntry(normalizedProjectPath, api)
    activeStatusByProject.set(normalizedProjectPath, entry)
  }
  entry.listeners.add(listener)

  if (entry.response) {
    const response = entry.response
    queueMicrotask(() => {
      if (!entry?.disposed && entry.listeners.has(listener)) {
        listener({ response, reason: 'snapshot' })
      }
    })
  }
  if (shouldRefresh || (!entry.response && !entry.refreshPromise)) {
    void refreshEntry(entry, 'initial').catch(() => {})
  }

  let released = false
  return () => {
    if (released) return
    released = true
    if (!entry) return
    entry.listeners.delete(listener)
    if (entry.listeners.size > 0) return
    entry.disposed = true
    entry.releaseWatch()
    activeStatusByProject.delete(normalizedProjectPath)
  }
}

export function refreshProjectGitLiveStatus(
  projectPath: string,
  api: ProjectGitLiveStatusApi = browserShellProjectGitApi(),
): Promise<ProjectGitStatusResponse> {
  const normalizedProjectPath = normalizeProjectPath(projectPath)
  const entry = activeStatusByProject.get(normalizedProjectPath)
  if (entry) return refreshEntry(entry, 'command')
  return api.status({ projectPath: normalizedProjectPath }).then((response) => {
    cacheProjectGitSurfaceStatus(response)
    return response
  })
}

export function publishProjectGitLiveStatus(
  response: ProjectGitStatusResponse,
  reason: ProjectGitLiveStatusReason = 'command',
): void {
  const projectPath = normalizeProjectPath(response.projectPath)
  if (!projectPath) return
  const entry = activeStatusByProject.get(projectPath)
  debugProjectGitBranchSync('live-status:publish', {
    projectPath,
    reason,
    hasActiveEntry: Boolean(entry),
    success: response.success,
    currentBranch: response.currentBranch,
  })
  if (entry) {
    entry.revision += 1
    notifyEntry(entry, response, reason)
    return
  }
  cacheProjectGitSurfaceStatus(response)
}
