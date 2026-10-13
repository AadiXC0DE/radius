import assert from 'node:assert/strict'
import test from 'node:test'

import {
  activeTabIdFromNativeSnapshot,
  classifyNativeWindowSnapshot,
  compareNativeWindowSnapshotToProjection,
} from '../../src/renderer/features/tabs/runtime/renderer-native-tab-snapshot-policy.ts'
import {
  tabSlotsFromTabIds,
  type TabSlotsState,
} from '../../src/renderer/features/tabs/lib/tab-slots.ts'
import type { BrowserTab } from '../../src/renderer/features/tabs/runtime/browser-tab-model.ts'

function snapshotState(
  id: number,
  activeTabId: number | null,
): ElectronWebContentsObservedState & { id: number } {
  return {
    autoDiscardable: true,
    audible: false,
    browserTabId: id,
    browserWindowId: 1,
    canGoBack: false,
    canGoForward: false,
    discarded: false,
    frozen: false,
    groupId: -1,
    highlighted: id === activeTabId,
    id,
    loading: false,
    materialized: true,
    muted: false,
    needsAttention: false,
    openerTabId: -1,
    pinned: id === activeTabId,
    title: `Tab ${id}`,
    url: `https://example.com/${id}`,
  }
}

function snapshot(
  revision: number,
  ids: readonly number[],
): BrowserShellElectronWebContentsCurrentWindowSnapshot {
  return {
    activeTabId: ids[0] ?? null,
    cause: null,
    groups: [],
    handles: [],
    ids: [...ids],
    layout: tabSlotsFromTabIds(ids, ids[0] ?? null),
    layoutRevision: revision,
    membershipComplete: true,
    revision,
    states: ids.map((id) => snapshotState(id, ids[0] ?? null)),
    validation: { issues: [], valid: true },
  }
}

function browserTabFromState(
  state: ElectronWebContentsObservedState & { id: number },
  activeTabId: number | null,
): BrowserTab {
  return {
    active: state.id === activeTabId,
    audible: state.audible ?? false,
    autoDiscardable: state.autoDiscardable ?? true,
    browserOpenerTabId: state.openerTabId ?? -1,
    browserTabId: state.browserTabId ?? state.id,
    browserWindowId: state.browserWindowId ?? 1,
    canGoBack: state.canGoBack ?? false,
    canGoForward: state.canGoForward ?? false,
    devToolsOpened: false,
    discarded: state.discarded ?? false,
    favicons: [],
    frozen: state.frozen ?? false,
    groupId: state.groupId ?? -1,
    highlighted: state.highlighted ?? false,
    loadProgress: 0,
    loading: state.loading ?? false,
    materialized: state.materialized ?? true,
    mediaCapture: {
      beingCaptured: false,
      beingMirrored: false,
      capturingAudio: false,
      capturingDisplay: false,
      capturingTab: false,
      capturingVideo: false,
      capturingWindow: false,
    },
    metadata: state.metadata,
    muted: state.muted ?? false,
    needsAttention: state.needsAttention ?? false,
    openerTabId: state.openerTabId ?? -1,
    pinned: state.pinned ?? false,
    tabId: state.id,
    title: state.title ?? '',
    url: state.url ?? '',
    webContentsId: state.id,
  }
}

function classify(
  nativeSnapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot,
  options: {
    acceptedIds?: readonly number[]
    acceptedRevision?: number
    currentTabs?: readonly BrowserTab[]
    foldedRevision?: number
    hasFoldedSnapshot?: boolean
    pendingRevision?: number | null
    workspaceRevision?: number
    missingVisibleHandleIds?: readonly number[]
  } = {},
) {
  const activeTabId = activeTabIdFromNativeSnapshot(nativeSnapshot)
  const currentTabs = options.currentTabs ?? nativeSnapshot.states.map((state) => (
    browserTabFromState(state, activeTabId)
  ))
  const currentLayout = nativeSnapshot.layout as TabSlotsState
  const structuralComparison = compareNativeWindowSnapshotToProjection(nativeSnapshot, {
    activeContentViewCellId: currentLayout.focusedCellId,
    activeTabId,
    groups: [],
    ids: options.acceptedIds ?? nativeSnapshot.ids,
    layout: currentLayout,
    pinnedTabIds: nativeSnapshot.states
      .filter((state) => state.pinned === true)
      .map((state) => state.id),
  })
  return classifyNativeWindowSnapshot(nativeSnapshot, {
    coalesced: false,
    pendingRevision: options.pendingRevision ?? null,
  }, {
    acceptedLayoutRevision: nativeSnapshot.layoutRevision,
    acceptedProjection: {
      ids: options.acceptedIds ?? nativeSnapshot.ids,
      known: true,
    },
    acceptedTabRevision: options.acceptedRevision ?? nativeSnapshot.revision - 1,
    currentTabs,
    foldedSnapshotRevision: options.foldedRevision ?? 0,
    hasFoldedSnapshot: options.hasFoldedSnapshot ?? false,
    structuralComparison,
    workspaceNativeRevision: options.workspaceRevision ?? 0,
    missingVisibleHandleIds: options.missingVisibleHandleIds ?? [],
  })
}

test('structural comparison preserves stable single-tab identities', () => {
  const currentLayout = tabSlotsFromTabIds([1, 2], 1)
  const nativeSnapshot = snapshot(4, [1, 2])
  const comparison = compareNativeWindowSnapshotToProjection(nativeSnapshot, {
    activeContentViewCellId: currentLayout.focusedCellId,
    activeTabId: 1,
    groups: [],
    ids: [1, 2],
    layout: currentLayout,
    pinnedTabIds: [1],
  })

  assert.equal(comparison.matches, true)
  assert.equal(comparison.projectedLayout, currentLayout)
  assert.equal(comparison.activeTabId, 1)
})

test('snapshot fast paths reconcile missing visible handles even when tab structure already matches', () => {
  const current = snapshot(12, [1, 2])
  assert.equal(classify(current, { missingVisibleHandleIds: [1] }).disposition, 'reconcile')
  const tabs = current.states.map((state) => browserTabFromState(state, 1))
  current.states[0].materialized = false
  assert.equal(classify(current, { currentTabs: tabs, missingVisibleHandleIds: [1] }).disposition, 'reconcile')
  current.states[0].materialized = true
  current.states[0].frozen = true
  assert.equal(classify(current, { currentTabs: tabs, missingVisibleHandleIds: [1] }).disposition, 'reconcile')
})

test('missing visible handles do not bypass rejected membership or stale snapshot fences', () => {
  const current = snapshot(12, [1, 2])
  assert.equal(classify(current, { missingVisibleHandleIds: [1], workspaceRevision: 12 }).disposition, 'reject-stale')
  assert.equal(classify(current, { missingVisibleHandleIds: [1], pendingRevision: 13 }).disposition, 'reject-stale')
  current.membershipComplete = false
  assert.equal(classify(current, { missingVisibleHandleIds: [1], acceptedIds: [1, 2, 3] }).disposition, 'reject-membership')
})

test('structural comparison reports each mismatched ownership dimension', () => {
  const currentLayout = tabSlotsFromTabIds([1, 2], 1)
  const comparison = compareNativeWindowSnapshotToProjection(snapshot(4, [1, 2]), {
    activeContentViewCellId: 'stale-cell',
    activeTabId: 2,
    groups: [],
    ids: [2, 1],
    layout: currentLayout,
    pinnedTabIds: [],
  })

  assert.equal(comparison.matches, false)
  assert.equal(comparison.idsMatch, false)
  assert.equal(comparison.activeMatches, false)
  assert.equal(comparison.activeContentViewCellMatches, false)
  assert.equal(comparison.pinnedProjectionMatches, false)
})

test('active identity prefers the focused split leaf when multiple panes are highlighted', () => {
  const splitSnapshot = snapshot(7, [1, 2])
  splitSnapshot.activeTabId = null
  splitSnapshot.states = [
    { id: 1, highlighted: true },
    { id: 2, highlighted: true },
  ]
  splitSnapshot.layout = {
    activeSlotId: 'slot',
    focusedCellId: 'cell-2',
    slots: [{
      id: 'slot',
      root: {
        axis: 'horizontal',
        children: [
          { id: 'cell-1', kind: 'leaf', tabId: 1 },
          { id: 'cell-2', kind: 'leaf', tabId: 2 },
        ],
        id: 'split',
        kind: 'split',
      },
    }],
  }

  assert.equal(activeTabIdFromNativeSnapshot(splitSnapshot, 2), 2)
})

test('snapshot admission rejects incomplete membership replacement', () => {
  const nativeSnapshot = snapshot(8, [1, 2])
  nativeSnapshot.membershipComplete = false

  const admission = classify(nativeSnapshot, {
    acceptedIds: [1, 2, 3],
    acceptedRevision: 7,
  })

  assert.equal(admission.disposition, 'reject-membership')
  assert.equal(admission.acceptedMembershipCount, 3)
})

test('snapshot admission rejects an already-folded revision', () => {
  const admission = classify(snapshot(8, [1, 2]), {
    foldedRevision: 8,
    hasFoldedSnapshot: true,
  })

  assert.equal(admission.disposition, 'reject-stale')
  assert.equal(admission.staleFoldedSnapshot, true)
})

test('snapshot admission distinguishes unchanged, lifecycle, and rendered folds', () => {
  const nativeSnapshot = snapshot(8, [1, 2])
  const currentTabs = nativeSnapshot.states.map((state) => (
    browserTabFromState(state, nativeSnapshot.activeTabId)
  ))

  assert.equal(classify(nativeSnapshot, { currentTabs }).disposition, 'fold-unchanged')

  const lifecycleSnapshot = structuredClone(nativeSnapshot)
  lifecycleSnapshot.states[1]!.frozen = true
  const lifecycleAdmission = classify(lifecycleSnapshot, { currentTabs })
  assert.equal(lifecycleAdmission.disposition, 'fold-lifecycle')
  assert.deepEqual(lifecycleAdmission.lifecycleChangedFields, ['frozen'])

  const renderedSnapshot = structuredClone(nativeSnapshot)
  renderedSnapshot.states[1]!.title = 'Renamed'
  const renderedAdmission = classify(renderedSnapshot, { currentTabs })
  assert.equal(renderedAdmission.disposition, 'fold-rendered-deferred')
  assert.deepEqual(renderedAdmission.renderedChangedFields, ['title'])
})

test('snapshot admission requests reconciliation for structural divergence', () => {
  const admission = classify(snapshot(9, [1, 2]), {
    acceptedIds: [2, 1],
    acceptedRevision: 8,
  })

  assert.equal(admission.disposition, 'reconcile')
  assert.equal(admission.structuralComparison.idsMatch, false)
})
