/**
 * Pre-warms the project diff as soon as a project is attached to a tab,
 * before the diff dock is ever opened: starts a project-git change watch
 * (which enables the main-process enumerate cache) and enumerates the
 * default diff target, re-enumerating when the project changes. By the time
 * the user opens the dock, enumerate is a warm cache hit and every row's
 * height is already exact from the enumerate-time patch hunk stats — the
 * file list paints in one frame instead of after a spinner.
 *
 * Prewarms are reference-counted per project so several tabs attached to
 * the same project share one watch and one enumerate stream.
 */
import * as React from 'react'

import type { ProjectGitChangedEvent } from '@shared/project-git/contracts'

/** Coalesce bursts of change events into one background re-enumerate. */
const PREWARM_REENUMERATE_DEBOUNCE_MS = 250

/** The diff panel's initial target; keep in sync with useProjectGitDiffData. */
const PREWARM_DIFF_MODE = 'branch'

export interface ProjectGitPrewarmApi {
  watchChanges: (request: { projectPath: string }) => Promise<{ success: boolean; watchId?: string }>
  unwatchChanges: (request: { watchId: string }) => void
  onChanged: (callback: (event: ProjectGitChangedEvent) => void) => () => void
  enumerate: (projectPath: string) => void
}

type PrewarmEntry = {
  refCount: number
  dispose: () => void
}

const activePrewarmsByProject = new Map<string, PrewarmEntry>()

/** Visible for tests. */
export function getActivePrewarmProjectPaths(): string[] {
  return Array.from(activePrewarmsByProject.keys())
}

/**
 * Starts (or joins) the prewarm for a project. Returns a release function;
 * the underlying watch and subscriptions stop when the last holder releases.
 */
export function acquireProjectGitDiffPrewarm(
  projectPath: string,
  api: ProjectGitPrewarmApi,
): () => void {
  const existing = activePrewarmsByProject.get(projectPath)
  if (existing) {
    existing.refCount += 1
  } else {
    activePrewarmsByProject.set(projectPath, {
      refCount: 1,
      dispose: startPrewarm(projectPath, api),
    })
  }

  let released = false
  return () => {
    if (released) return
    released = true
    const entry = activePrewarmsByProject.get(projectPath)
    if (!entry) return
    entry.refCount -= 1
    if (entry.refCount <= 0) {
      activePrewarmsByProject.delete(projectPath)
      entry.dispose()
    }
  }
}

function startPrewarm(projectPath: string, api: ProjectGitPrewarmApi): () => void {
  let disposed = false
  let watchId: string | null = null
  let reenumerateTimer: ReturnType<typeof setTimeout> | null = null

  const stopListening = api.onChanged((event) => {
    if (disposed) return
    if (watchId === null || event.watchId !== watchId) return
    if (reenumerateTimer) clearTimeout(reenumerateTimer)
    reenumerateTimer = setTimeout(() => {
      reenumerateTimer = null
      if (!disposed) api.enumerate(projectPath)
    }, PREWARM_REENUMERATE_DEBOUNCE_MS)
  })

  void api.watchChanges({ projectPath }).then((response) => {
    if (!response?.success || !response.watchId) return
    if (disposed) {
      api.unwatchChanges({ watchId: response.watchId })
      return
    }
    watchId = response.watchId
    // Enumerate only after the watch is registered: the main process only
    // caches enumerate responses for actively watched projects.
    api.enumerate(projectPath)
  }).catch(() => {
    // Prewarm is best-effort: without the watch the panel just loads cold.
  })

  return () => {
    disposed = true
    if (reenumerateTimer) {
      clearTimeout(reenumerateTimer)
      reenumerateTimer = null
    }
    stopListening()
    if (watchId) {
      api.unwatchChanges({ watchId })
      watchId = null
    }
  }
}

function makeBrowserShellPrewarmApi(): ProjectGitPrewarmApi | null {
  const projectGit = window.browserShell?.projectGit
  if (!projectGit) return null
  return {
    watchChanges: (request) => projectGit.watchChanges(request),
    unwatchChanges: (request) => {
      void projectGit.unwatchChanges(request)
    },
    onChanged: (callback) => projectGit.onChanged(callback),
    enumerate: (targetProjectPath) => {
      void projectGit
        .branchDiffEnumerate({ projectPath: targetProjectPath, mode: PREWARM_DIFF_MODE })
        .catch(() => {})
    },
  }
}

/** Prewarm the diff for the attached project while this component is mounted. */
export function useProjectGitDiffPrewarm(projectPath: string | null): void {
  React.useEffect(() => {
    if (!projectPath) return undefined
    const api = makeBrowserShellPrewarmApi()
    if (!api) return undefined
    return acquireProjectGitDiffPrewarm(projectPath, api)
  }, [projectPath])
}
