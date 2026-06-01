/**
 * Persistent store for the most recently attached agent projects, used to
 * populate the newtab project dropdown. Lives in the host renderer's
 * localStorage so the list survives reloads, app restarts, and is shared
 * across all open newtab content views.
 */

import { createExternalStore } from '@renderer/shared/state/create-external-store'

export type RecentProject = {
  path: string
  name: string
  lastOpened: number
}

const STORAGE_KEY = 'browser-shell.recent-projects.v1'
const MAX_RECENT_PROJECTS = 8

function canUseStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function readPersisted(): readonly RecentProject[] {
  if (!canUseStorage()) return []
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (entry): entry is RecentProject =>
          !!entry
          && typeof (entry as RecentProject).path === 'string'
          && typeof (entry as RecentProject).name === 'string'
          && typeof (entry as RecentProject).lastOpened === 'number',
      )
      .sort((a, b) => b.lastOpened - a.lastOpened)
      .slice(0, MAX_RECENT_PROJECTS)
  } catch {
    return []
  }
}

function persist(state: readonly RecentProject[]): void {
  if (!canUseStorage()) return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Persistence is best-effort.
  }
}

function deriveNameFromPath(path: string): string {
  const normalized = path.replace(/[\\/]+$/, '')
  return normalized.split(/[\\/]/).pop() || path
}

const base = createExternalStore<readonly RecentProject[]>({
  initial: readPersisted,
  persist,
})

export const recentProjectsStore = {
  getSnapshot: base.getSnapshot,
  subscribe: base.subscribe,

  /** Push a project to the head of the list, deduplicating by path. */
  recordProjectOpen(path: string, name: string): readonly RecentProject[] {
    if (!path) return base.getSnapshot()
    const trimmedName = name.trim() || deriveNameFromPath(path)
    base.setState((prev) => {
      const next: RecentProject = { path, name: trimmedName, lastOpened: Date.now() }
      const filtered = prev.filter((entry) => entry.path !== path)
      return [next, ...filtered].slice(0, MAX_RECENT_PROJECTS)
    })
    return base.getSnapshot()
  },

  remove(path: string): readonly RecentProject[] {
    base.setState((prev) => {
      const next = prev.filter((entry) => entry.path !== path)
      return next.length === prev.length ? prev : next
    })
    return base.getSnapshot()
  },

  clear(): void {
    base.setState((prev) => (prev.length === 0 ? prev : []))
  },
}
