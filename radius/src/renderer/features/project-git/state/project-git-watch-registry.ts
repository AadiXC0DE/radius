import type { ProjectGitChangedEvent } from '@shared/project-git/contracts'

export interface ProjectGitChangeWatchApi {
  watchChanges: (request: { projectPath: string }) => Promise<{
    success: boolean
    watchId?: string | null
  }>
  unwatchChanges: (request: { watchId: string }) => Promise<unknown> | void
  onChanged: (callback: (event: ProjectGitChangedEvent) => void) => () => void
}

export interface ProjectGitChangeWatchSubscriber {
  onChanged: (event: ProjectGitChangedEvent) => void
  onReady?: (watchId: string) => void
}

type WatchEntry = {
  api: ProjectGitChangeWatchApi
  disposed: boolean
  projectPath: string
  stopListening: () => void
  subscribers: Set<ProjectGitChangeWatchSubscriber>
  watchId: string | null
}

const activeWatchesByProject = new Map<string, WatchEntry>()

function normalizeProjectPath(projectPath: string): string {
  return projectPath.trim()
}

function startWatch(entry: WatchEntry): void {
  entry.stopListening = entry.api.onChanged((event) => {
    if (entry.disposed || !entry.watchId) return
    if (event.watchId !== entry.watchId || event.projectPath !== entry.projectPath) return
    for (const subscriber of entry.subscribers) subscriber.onChanged(event)
  })

  void entry.api.watchChanges({ projectPath: entry.projectPath }).then((response) => {
    if (!response.success || !response.watchId) return
    if (entry.disposed) {
      void entry.api.unwatchChanges({ watchId: response.watchId })
      return
    }
    entry.watchId = response.watchId
    for (const subscriber of entry.subscribers) subscriber.onReady?.(response.watchId)
  }).catch(() => {
    // Live updates are best-effort; callers retain their explicit refresh paths.
  })
}

export function acquireProjectGitChangeWatch(
  projectPath: string,
  api: ProjectGitChangeWatchApi,
  subscriber: ProjectGitChangeWatchSubscriber,
): () => void {
  const normalizedProjectPath = normalizeProjectPath(projectPath)
  if (!normalizedProjectPath) return () => {}

  let entry = activeWatchesByProject.get(normalizedProjectPath)
  if (!entry) {
    entry = {
      api,
      disposed: false,
      projectPath: normalizedProjectPath,
      stopListening: () => {},
      subscribers: new Set(),
      watchId: null,
    }
    activeWatchesByProject.set(normalizedProjectPath, entry)
    startWatch(entry)
  }

  entry.subscribers.add(subscriber)
  if (entry.watchId) {
    const watchId = entry.watchId
    queueMicrotask(() => {
      if (!entry?.disposed && entry.subscribers.has(subscriber)) subscriber.onReady?.(watchId)
    })
  }

  let released = false
  return () => {
    if (released) return
    released = true
    if (!entry) return
    entry.subscribers.delete(subscriber)
    if (entry.subscribers.size > 0) return

    entry.disposed = true
    activeWatchesByProject.delete(normalizedProjectPath)
    entry.stopListening()
    if (entry.watchId) {
      void entry.api.unwatchChanges({ watchId: entry.watchId })
      entry.watchId = null
    }
  }
}

export function getActiveProjectGitWatchPaths(): string[] {
  return Array.from(activeWatchesByProject.keys())
}
