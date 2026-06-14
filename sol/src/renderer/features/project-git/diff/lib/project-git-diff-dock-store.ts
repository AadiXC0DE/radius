import * as React from 'react'

import { createExternalStore } from '@renderer/shared/state/create-external-store'

import {
  CLOSED_PROJECT_GIT_DIFF_DOCK_STATE,
  type ProjectGitDiffDockState,
} from './project-git-diff-dock-state'

/**
 * Diff dock open/width state keyed by `<surface>:<browserTabId>`, so an
 * open diff drawer survives its provider unmounting on browser-tab
 * switches (only the active tab's React tree is rendered). Entries are
 * evicted when the owning browser tab is destroyed.
 */
export interface ProjectGitDiffDockStoreEntry {
  dockState: ProjectGitDiffDockState
  widthPx: number
}

const store = createExternalStore<ReadonlyMap<string, ProjectGitDiffDockStoreEntry>>({
  initial: new Map(),
})

const defaultEntries = new Map<number, ProjectGitDiffDockStoreEntry>()

function defaultEntry(defaultWidthPx: number): ProjectGitDiffDockStoreEntry {
  let entry = defaultEntries.get(defaultWidthPx)
  if (!entry) {
    entry = { dockState: CLOSED_PROJECT_GIT_DIFF_DOCK_STATE, widthPx: defaultWidthPx }
    defaultEntries.set(defaultWidthPx, entry)
  }
  return entry
}

export function useProjectGitDiffDockEntry(
  storeKey: string,
  defaultWidthPx: number,
): ProjectGitDiffDockStoreEntry {
  const entries = React.useSyncExternalStore(store.subscribe, store.getSnapshot)
  return entries.get(storeKey) ?? defaultEntry(defaultWidthPx)
}

export function updateProjectGitDiffDockEntry(
  storeKey: string,
  defaultWidthPx: number,
  updater: (entry: ProjectGitDiffDockStoreEntry) => ProjectGitDiffDockStoreEntry,
): void {
  store.setState((previous) => {
    const current = previous.get(storeKey) ?? defaultEntry(defaultWidthPx)
    const next = updater(current)
    if (next === current) return previous
    const map = new Map(previous)
    map.set(storeKey, next)
    return map
  })
}

export function evictProjectGitDiffDockEntry(storeKey: string): void {
  store.setState((previous) => {
    if (!previous.has(storeKey)) return previous
    const map = new Map(previous)
    map.delete(storeKey)
    return map
  })
}
