/**
 * UI cache for the most recently attached agent workspaces, used to populate
 * the newtab project dropdown. Main process owns the durable state in
 * `~/.sol-browser/state/recent-workspaces.json`; localStorage is read only as
 * a one-time migration source for older builds.
 */

import { createExternalStore } from '@renderer/shared/state/create-external-store'
import type { BrowserShellWorkspaceKind } from '@shared/worktrees/contracts'
import type { BrowserShellRecentWorkspaceRecord } from '@shared/workspaces/recent-workspaces'

export type RecentProject = BrowserShellRecentWorkspaceRecord

const LEGACY_STORAGE_KEY = 'browser-shell.recent-projects.v1'
const MAX_RECENT_PROJECTS = 8
let hasHydratedDurableState = false

function canUseLegacyStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function canUseRecentWorkspacesApi(): boolean {
  return typeof window !== 'undefined' && Boolean(window.browserShell?.recentWorkspaces)
}

function normalizeRecentProjects(entries: readonly RecentProject[]): readonly RecentProject[] {
  return entries
    .filter(
      (entry): entry is RecentProject =>
        !!entry &&
        typeof entry.path === 'string' &&
        typeof entry.name === 'string' &&
        typeof entry.lastOpened === 'number',
    )
    .map((entry) => ({
      path: entry.path,
      name: entry.name,
      lastOpened: entry.lastOpened,
      ...((entry.kind === 'worktree' || entry.kind === 'project') ? { kind: entry.kind } : {}),
      ...(typeof entry.workspaceId === 'string' ? { workspaceId: entry.workspaceId } : {}),
      ...(typeof entry.sourceProjectPath === 'string' ? { sourceProjectPath: entry.sourceProjectPath } : {}),
    }))
    .sort((a, b) => b.lastOpened - a.lastOpened)
    .slice(0, MAX_RECENT_PROJECTS)
}

function readLegacyPersisted(): readonly RecentProject[] {
  if (!canUseLegacyStorage()) return []
  try {
    const raw = window.localStorage.getItem(LEGACY_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return normalizeRecentProjects(parsed as RecentProject[])
  } catch {
    return []
  }
}

function clearLegacyPersisted(): void {
  if (!canUseLegacyStorage()) return
  try {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY)
  } catch {
    // Legacy cleanup is best-effort.
  }
}

function deriveNameFromPath(path: string): string {
  const normalized = path.replace(/[\\/]+$/, '')
  return normalized.split(/[\\/]/).pop() || path
}

function applyDurableSnapshot(entries: readonly RecentProject[]): void {
  base.setState(normalizeRecentProjects(entries))
}

async function migrateLegacyProjects(
  legacyProjects: readonly RecentProject[],
  currentProjects: readonly RecentProject[],
): Promise<void> {
  if (!canUseRecentWorkspacesApi()) return
  const existingPaths = new Set(currentProjects.map((entry) => entry.path))
  const missing = legacyProjects.filter((entry) => !existingPaths.has(entry.path))
  if (missing.length === 0) {
    clearLegacyPersisted()
    return
  }

  for (const entry of [...missing].reverse()) {
    await window.browserShell.recentWorkspaces.record({
      path: entry.path,
      name: entry.name,
      lastOpened: entry.lastOpened,
      ...(entry.kind ? { kind: entry.kind } : {}),
      ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
      ...(entry.sourceProjectPath ? { sourceProjectPath: entry.sourceProjectPath } : {}),
    })
  }
  clearLegacyPersisted()
}

function activateDurableRecentProjects(): () => void {
  if (!canUseRecentWorkspacesApi()) return () => {}
  let cancelled = false
  const unsubscribe = window.browserShell.recentWorkspaces.onChanged((response) => {
    if (!cancelled && response.success) {
      applyDurableSnapshot(response.recentWorkspaces)
    }
  })

  void (async () => {
    const legacyProjects = hasHydratedDurableState ? [] : readLegacyPersisted()
    const response = await window.browserShell.recentWorkspaces.list()
    if (cancelled || !response.success) return
    hasHydratedDurableState = true
    const currentProjects = normalizeRecentProjects(response.recentWorkspaces)
    applyDurableSnapshot(currentProjects)
    await migrateLegacyProjects(legacyProjects, currentProjects)
    if (cancelled) return
    const migrated = await window.browserShell.recentWorkspaces.list()
    if (!cancelled && migrated.success) {
      applyDurableSnapshot(migrated.recentWorkspaces)
    }
  })().catch(() => {
    // The renderer keeps the best-known in-memory snapshot if IPC is unavailable.
  })

  return () => {
    cancelled = true
    unsubscribe()
  }
}

const base = createExternalStore<readonly RecentProject[]>({
  initial: readLegacyPersisted,
  onActivate: activateDurableRecentProjects,
})

export const recentProjectsStore = {
  getSnapshot: base.getSnapshot,
  subscribe: base.subscribe,

  /** Push a project to the head of the list, deduplicating by path. */
  recordProjectOpen(
    path: string,
    name: string,
    options: {
      kind?: BrowserShellWorkspaceKind
      workspaceId?: string
      sourceProjectPath?: string
    } = {},
  ): readonly RecentProject[] {
    if (!path) return base.getSnapshot()
    const trimmedName = name.trim() || deriveNameFromPath(path)
    const lastOpened = Date.now()
    base.setState((prev) => {
      const next: RecentProject = {
        path,
        name: trimmedName,
        lastOpened,
        ...(options.kind ? { kind: options.kind } : {}),
        ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
        ...(options.sourceProjectPath ? { sourceProjectPath: options.sourceProjectPath } : {}),
      }
      const filtered = prev.filter((entry) => entry.path !== path)
      return [next, ...filtered].slice(0, MAX_RECENT_PROJECTS)
    })
    if (canUseRecentWorkspacesApi()) {
      void window.browserShell.recentWorkspaces.record({
        path,
        name: trimmedName,
        lastOpened,
        ...options,
      }).then((response) => {
        if (response.success) applyDurableSnapshot(response.recentWorkspaces)
      }).catch(() => {
        // Optimistic in-memory update is enough until the next successful hydrate.
      })
    }
    return base.getSnapshot()
  },

  remove(path: string): readonly RecentProject[] {
    base.setState((prev) => {
      const next = prev.filter((entry) => entry.path !== path)
      return next.length === prev.length ? prev : next
    })
    if (canUseRecentWorkspacesApi()) {
      void window.browserShell.recentWorkspaces.remove({ path }).then((response) => {
        if (response.success) applyDurableSnapshot(response.recentWorkspaces)
      }).catch(() => {
        // Optimistic in-memory update is enough until the next successful hydrate.
      })
    }
    return base.getSnapshot()
  },

  clear(): void {
    base.setState((prev) => (prev.length === 0 ? prev : []))
    if (canUseRecentWorkspacesApi()) {
      void window.browserShell.recentWorkspaces.clear().then((response) => {
        if (response.success) applyDurableSnapshot(response.recentWorkspaces)
      }).catch(() => {
        // Optimistic in-memory update is enough until the next successful hydrate.
      })
    }
  },
}
