import type { TabGroup } from '../groups/tab-groups'
import type { TabSlotsState } from '../lib/tab-slots'
import type { WorkspaceSnapshot } from './tab-workspace-model'

// Stage-A parity instrument (specs/tab-workspace-model-spec.md §10): compares
// the workspace model's composed snapshot against the rendered legacy
// projection after each React commit. Divergences are the flip-readiness
// signal — every warning is either a missed fold path or a legacy repair
// mechanism the model deliberately does not reproduce (spec §7 ledger).

const WORKSPACE_MODEL_PARITY_STORAGE_KEY = 'browser-shell:workspace-model-parity'

export function isWorkspaceModelParityEnabled(): boolean {
  if (!import.meta.env?.DEV) return false
  if (import.meta.env?.VITE_RADIUS_WORKSPACE_MODEL_PARITY === '1') return true
  if (typeof window === 'undefined') return false
  try {
    return (
      window.localStorage.getItem(WORKSPACE_MODEL_PARITY_STORAGE_KEY) === '1' ||
      window.sessionStorage.getItem(WORKSPACE_MODEL_PARITY_STORAGE_KEY) === '1'
    )
  } catch {
    return false
  }
}

export type RenderedTabProjection = {
  orderedTabIds: readonly number[]
  activeTabId: number | null
  groups: readonly TabGroup[]
  splits: TabSlotsState
}

export function workspaceModelParityMismatches(
  snapshot: WorkspaceSnapshot,
  rendered: RenderedTabProjection,
): string[] {
  const mismatches: string[] = []
  if (
    snapshot.orderedTabIds.length !== rendered.orderedTabIds.length ||
    snapshot.orderedTabIds.some((tabId, index) => tabId !== rendered.orderedTabIds[index])
  ) {
    mismatches.push('order')
  }
  if (snapshot.activeTabId !== rendered.activeTabId) {
    mismatches.push('active')
  }
  // Containers fold the exact committed references, so identity divergence
  // means a commit path bypassed the fold effect.
  if (snapshot.groups !== rendered.groups) {
    mismatches.push('groups')
  }
  if (snapshot.splits !== rendered.splits) {
    mismatches.push('splits')
  }
  return mismatches
}
