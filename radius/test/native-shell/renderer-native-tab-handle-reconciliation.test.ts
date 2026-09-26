import assert from 'node:assert/strict'
import test from 'node:test'

import {
  reconcileNativeTabHandles,
  type RendererNativeTabHandleManager,
} from '../../src/renderer/features/tabs/runtime/renderer-native-tab-handle-reconciliation.ts'
import { tabSlotsFromTabIds } from '../../src/renderer/features/tabs/lib/tab-slots.ts'
import type {
  WebContentsHandle,
  WebContentsObservedState,
} from '../../src/renderer/features/tabs/runtime/tab-manager.ts'

function handle(id: number): WebContentsHandle {
  return { id, isDestroyed: false } as WebContentsHandle
}

function snapshot(
  revision: number,
  ids: readonly number[],
  activeTabId: number | null,
): BrowserShellElectronWebContentsCurrentWindowSnapshot {
  return {
    activeTabId,
    cause: null,
    groups: [],
    handles: [],
    ids: [...ids],
    layout: tabSlotsFromTabIds(ids, activeTabId),
    layoutRevision: revision,
    membershipComplete: true,
    revision,
    states: ids.map((id) => ({
      highlighted: id === activeTabId,
      id,
      title: `Tab ${id}`,
    })),
    validation: { issues: [], valid: true },
  }
}

function manager(initial: readonly WebContentsHandle[]): {
  manager: RendererNativeTabHandleManager
  ids: () => number[]
} {
  let handles = [...initial]
  const states = new Map<number, WebContentsObservedState>()
  return {
    ids: () => handles.map((item) => item.id),
    manager: {
      adopt(candidate) {
        handles.push(candidate)
      },
      foldNativeSnapshotOrder(ids, nativeHandles) {
        const byId = new Map(
          [...handles, ...nativeHandles].map((candidate) => [candidate.id, candidate]),
        )
        handles = ids
          .map((id) => byId.get(id))
          .filter((candidate): candidate is WebContentsHandle => Boolean(candidate))
        return true
      },
      foldNativeSnapshotStates(nextStates) {
        for (const state of nextStates) states.set(state.id, state)
      },
      has: (candidate) => handles.includes(candidate),
      list: () => handles,
      observedState: (candidate) => states.get(candidate.id),
      removeWithoutDestroy(candidate) {
        const index = handles.indexOf(candidate)
        if (index < 0) return false
        handles.splice(index, 1)
        return true
      },
      size: () => handles.length,
    },
  }
}

function namespace(
  handles: readonly WebContentsHandle[],
  layout = tabSlotsFromTabIds(handles.map((item) => item.id), handles[0]?.id ?? null),
  revision = 1,
): Pick<ElectronWebContentsNamespace, 'fromIds' | 'getAll' | 'getTabGroups' | 'getTabLayoutSnapshot'> {
  return {
    fromIds: (ids) => ids
      .map((id) => handles.find((candidate) => candidate.id === id))
      .filter((candidate): candidate is WebContentsHandle => Boolean(candidate)),
    getAll: () => [...handles],
    getTabGroups: () => [],
    getTabLayoutSnapshot: () => ({
      layout: layout as BrowserShellElectronWebContentsTabLayoutState,
      revision,
    }),
  }
}

test('handle reconciliation adopts, removes, orders, and resolves active state outside React', () => {
  const first = handle(1)
  const second = handle(2)
  const third = handle(3)
  const model = manager([first, second])
  const nativeSnapshot = snapshot(7, [2, 3], 3)
  const currentLayout = tabSlotsFromTabIds([1, 2], 1)

  const result = reconcileNativeTabHandles(model.manager, {
    currentActiveTabId: 1,
    currentGroups: [],
    currentLayout,
    eventActiveTabId: 3,
    isClosing: () => false,
    nativeSnapshot,
    namespace: namespace([second, third], currentLayout),
    tearOutInFlightTabIds: new Set(),
  })

  assert.equal(result.status, 'reconciled')
  assert.deepEqual(model.ids(), [2, 3])
  assert.deepEqual(result.nativeIds, [2, 3])
  assert.equal(result.nextActiveTabId, 3)
  assert.equal(result.activeChanged, true)
  assert.equal(result.layoutRevision, 7)
  assert.equal(result.observedStatesById.get(3)?.title, 'Tab 3')
})

test('handle reconciliation never reactivates a closing highlighted tab', () => {
  const first = handle(1)
  const second = handle(2)
  const model = manager([first, second])
  const nativeSnapshot = snapshot(8, [1, 2], 1)

  const result = reconcileNativeTabHandles(model.manager, {
    currentActiveTabId: 2,
    currentGroups: [],
    currentLayout: tabSlotsFromTabIds([1, 2], 2),
    isClosing: (tabId) => tabId === 1,
    nativeSnapshot,
    namespace: namespace([first, second], tabSlotsFromTabIds([1, 2], 2)),
    tearOutInFlightTabIds: new Set(),
  })

  assert.equal(result.nextActiveTabId, 2)
  assert.equal(result.activeChanged, false)
})

test('handle reconciliation excludes tabs detached by an in-flight tear-out', () => {
  const first = handle(1)
  const second = handle(2)
  const model = manager([first, second])

  const result = reconcileNativeTabHandles(model.manager, {
    currentActiveTabId: 1,
    currentGroups: [],
    currentLayout: tabSlotsFromTabIds([1, 2], 1),
    isClosing: () => false,
    namespace: namespace([first, second], tabSlotsFromTabIds([1], 1), 9),
    tearOutInFlightTabIds: new Set([2]),
    webContentsIds: [1, 2],
  })

  assert.equal(result.status, 'reconciled')
  assert.deepEqual(result.nativeIds, [1])
  assert.deepEqual(model.ids(), [1])
})
