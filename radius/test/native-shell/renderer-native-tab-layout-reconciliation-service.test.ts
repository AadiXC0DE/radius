import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererNativeTabLayoutReconciliationService,
} from '../../src/renderer/features/tabs/runtime/renderer-native-tab-layout-reconciliation-service.ts'
import {
  tabSlotsFromTabIds,
  type TabSlotsState,
} from '../../src/renderer/features/tabs/lib/tab-slots.ts'

function layout(tabIds: readonly number[], activeTabId = tabIds[0] ?? null): TabSlotsState {
  return tabSlotsFromTabIds(tabIds, activeTabId)
}

test('selection diagnostics cannot crash the native layout stream before applying focus', () => {
  let listener: ((layout: unknown, revision?: number) => void) | undefined
  let current = layout([1, 2], 1)
  const logs: Array<{ event: string; detail: unknown }> = []
  const service = new RendererNativeTabLayoutReconciliationService({
    subscribe: (callback) => { listener = callback; return () => {} },
  })
  service.bind({}, {
    enabled: true,
    getCurrentLayout: () => current,
    getWorkspaceLayoutRevision: () => 1,
    logSelectionDebug: (event, detail) => logs.push({ event, detail }),
    reconcileWindow: () => {},
    applyLayout: (next) => { current = next },
  })
  const next = layout([1, 2], 2)
  assert.doesNotThrow(() => listener?.(next, 2))
  assert.deepEqual(current, next)
  assert.equal(service.getAcceptedRevision(), 2)
  assert.deepEqual(logs.map((entry) => entry.event), [
    'native.layoutChanged.event', 'native.layoutChanged.apply',
  ])
})

test('native layout diagnostics traverse nested n-ary splits using the canonical tree', () => {
  let listener: ((layout: unknown, revision?: number) => void) | undefined
  const leaves = layout([1, 2, 3, 4]).slots.map((slot) => slot.root)
  const next: TabSlotsState = {
    slots: [{
      id: 'split-slot',
      root: {
        kind: 'split', id: 'outer', axis: 'horizontal', sizes: [1, 2, 1],
        children: [leaves[0], {
          kind: 'split', id: 'inner', axis: 'vertical',
          children: [leaves[1], leaves[2]],
        }, leaves[3]],
      },
    }],
    activeSlotId: 'split-slot',
    focusedCellId: leaves[2].id,
  }
  const summaries: unknown[] = []
  let applied: TabSlotsState | undefined
  const service = new RendererNativeTabLayoutReconciliationService({
    subscribe: (callback) => { listener = callback; return () => {} },
  })
  service.bind({}, {
    enabled: true,
    getCurrentLayout: () => layout([1], 1),
    getWorkspaceLayoutRevision: () => 1,
    logSelectionDebug: (_event, detail) => summaries.push(detail?.nextLayout),
    reconcileWindow: () => {},
    applyLayout: (value) => { applied = value },
  })
  assert.doesNotThrow(() => listener?.(next, 2))
  assert.deepEqual(applied, next)
  assert.deepEqual(summaries, [0, 1].map(() => ({
    activeSlotId: 'split-slot', focusedCellId: leaves[2].id,
    slots: [{ id: 'split-slot', tabIds: [1, 2, 3, 4] }],
  })))
})

test('native layout reconciliation owns revision gating and gap recovery outside React', () => {
  let listener: ((layout: unknown, revision?: number) => void) | null = null
  let currentLayout = layout([1, 2], 1)
  const applied: TabSlotsState[] = []
  let reconciliations = 0
  let unsubscribed = 0
  const service = new RendererNativeTabLayoutReconciliationService({
    subscribe: (nextListener) => {
      listener = nextListener
      return () => {
        listener = null
        unsubscribed += 1
      }
    },
  })
  const owner = {}

  service.bind(owner, {
    applyLayout: (nextLayout) => {
      currentLayout = nextLayout
      applied.push(nextLayout)
    },
    enabled: true,
    getCurrentLayout: () => currentLayout,
    getWorkspaceLayoutRevision: () => 5,
    reconcileWindow: () => {
      reconciliations += 1
    },
  })
  service.noteAcceptedRevision(5)

  listener?.(layout([2, 1], 2), 6)
  assert.equal(service.getAcceptedRevision(), 6)
  assert.equal(applied.length, 1)
  assert.equal(reconciliations, 0)

  listener?.(layout([1, 2], 1), 4)
  assert.equal(service.getAcceptedRevision(), 6)
  assert.equal(applied.length, 1)

  listener?.(layout([1, 2], 1), 8)
  assert.equal(service.getAcceptedRevision(), 8)
  assert.equal(applied.length, 2)
  assert.equal(reconciliations, 1)

  service.bind(owner, {
    applyLayout: () => {
      throw new Error('disabled binding must not apply layout')
    },
    enabled: false,
    getCurrentLayout: () => currentLayout,
    getWorkspaceLayoutRevision: () => 8,
    reconcileWindow: () => {
      throw new Error('disabled binding must not reconcile')
    },
  })
  assert.equal(unsubscribed, 1)
  assert.equal(listener, null)
  assert.equal(service.release(owner), true)
})

test('native layout reconciliation fences an obsolete subscription owner', () => {
  const listeners: Array<(layout: unknown, revision?: number) => void> = []
  const applied: number[] = []
  const service = new RendererNativeTabLayoutReconciliationService({
    subscribe: (listener) => {
      listeners.push(listener)
      return () => {}
    },
  })
  const firstOwner = {}
  const secondOwner = {}
  const firstLayout = layout([1], 1)

  const makeBinding = (marker: number) => ({
    applyLayout: () => applied.push(marker),
    enabled: true,
    getCurrentLayout: () => firstLayout,
    getWorkspaceLayoutRevision: () => 0,
    reconcileWindow: () => {},
  })

  service.bind(firstOwner, makeBinding(1))
  service.bind(secondOwner, makeBinding(2))
  listeners[0]?.(layout([2], 2), 1)
  listeners[1]?.(layout([3], 3), 1)
  assert.deepEqual(applied, [2])
})
