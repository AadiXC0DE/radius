import * as React from 'react'

import type { ProjectGitDiffStatsChangedMessage } from '@shared/internal-pages/contracts/diffs'

export type ProjectGitDiffTabStats = {
  additions: number
  deletions: number
  partialTotals?: boolean
}

export type ProjectGitDiffLineStatsLike = {
  additions: unknown
  deletions: unknown
}

type ProjectGitDiffTabStatsSnapshot = Record<number, ProjectGitDiffTabStats | undefined>

const listeners = new Set<() => void>()
let snapshot: ProjectGitDiffTabStatsSnapshot = {}

function normalizeCount(value: unknown): number {
  const count = Number(value)
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
}

function normalizeStats(
  message: Pick<ProjectGitDiffStatsChangedMessage, 'additions' | 'deletions' | 'partialTotals'>,
): ProjectGitDiffTabStats {
  return {
    additions: normalizeCount(message.additions),
    deletions: normalizeCount(message.deletions),
    ...(message.partialTotals === true ? { partialTotals: true } : {}),
  }
}

function statsEqual(left: ProjectGitDiffTabStats | undefined, right: ProjectGitDiffTabStats | undefined): boolean {
  return (left?.additions ?? 0) === (right?.additions ?? 0) &&
    (left?.deletions ?? 0) === (right?.deletions ?? 0) &&
    (left?.partialTotals ?? false) === (right?.partialTotals ?? false)
}

function emitChange(): void {
  for (const listener of listeners) listener()
}

export function setProjectGitDiffTabStats(
  tabId: number,
  message: Pick<ProjectGitDiffStatsChangedMessage, 'additions' | 'deletions' | 'partialTotals'>,
): void {
  const nextStats = normalizeStats(message)
  const currentStats = snapshot[tabId]
  if (statsEqual(currentStats, nextStats)) return
  snapshot = {
    ...snapshot,
    [tabId]: nextStats,
  }
  emitChange()
}

export function setProjectGitDiffTabStatsFromFiles(
  tabId: number,
  files: readonly ProjectGitDiffLineStatsLike[] | null | undefined,
): void {
  if (!files?.length) return
  const totals = files.reduce(
    (acc, file) => ({
      additions: acc.additions + normalizeCount(file.additions),
      deletions: acc.deletions + normalizeCount(file.deletions),
    }),
    { additions: 0, deletions: 0 },
  )
  setProjectGitDiffTabStats(tabId, totals)
}

export function clearProjectGitDiffTabStats(tabId: number): void {
  if (!snapshot[tabId]) return
  const nextSnapshot = { ...snapshot }
  delete nextSnapshot[tabId]
  snapshot = nextSnapshot
  emitChange()
}

export function pruneProjectGitDiffTabStats(liveTabIds: ReadonlySet<number>): void {
  const staleTabIds = Object.keys(snapshot)
    .map(Number)
    .filter((tabId) => !liveTabIds.has(tabId))
  if (staleTabIds.length === 0) return

  const nextSnapshot = { ...snapshot }
  for (const tabId of staleTabIds) delete nextSnapshot[tabId]
  snapshot = nextSnapshot
  emitChange()
}

export function subscribeProjectGitDiffTabStats(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getProjectGitDiffTabStatsSnapshot(): ProjectGitDiffTabStatsSnapshot {
  return snapshot
}

export const projectGitDiffTabStatsStore = {
  getSnapshot: getProjectGitDiffTabStatsSnapshot,
  subscribe: subscribeProjectGitDiffTabStats,
}

export function useProjectGitDiffTabStatsSnapshot(): ProjectGitDiffTabStatsSnapshot {
  return React.useSyncExternalStore(
    subscribeProjectGitDiffTabStats,
    getProjectGitDiffTabStatsSnapshot,
    getProjectGitDiffTabStatsSnapshot,
  )
}
