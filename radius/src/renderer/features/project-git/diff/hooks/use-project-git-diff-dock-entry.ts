import * as React from 'react'

import {
  getProjectGitDiffDockEntry,
  projectGitDiffDockStore,
  type ProjectGitDiffDockStoreEntry,
} from '../lib/project-git-diff-dock-store'

export function useProjectGitDiffDockEntry(
  storeKey: string,
  defaultWidthPx: number,
): ProjectGitDiffDockStoreEntry {
  React.useSyncExternalStore(
    projectGitDiffDockStore.subscribe,
    projectGitDiffDockStore.getSnapshot,
    projectGitDiffDockStore.getSnapshot,
  )
  return getProjectGitDiffDockEntry(storeKey, defaultWidthPx)
}
