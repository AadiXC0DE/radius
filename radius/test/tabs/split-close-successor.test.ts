import assert from 'node:assert/strict'
import test from 'node:test'
import { TabWorkspaceModel } from '../../src/renderer/features/tabs/workspace/tab-workspace-model'
import type { TabSlotsState } from '../../src/renderer/features/tabs/lib/tab-slots'

function setup(activeTabId: number, panes = [1, 2], grouped = false) {
  const model = new TabWorkspaceModel()
  const ids = [...panes, 9]
  const layout: TabSlotsState = {
    slots: [
      { id: 'split-slot', root: { kind: 'split', id: 'split', axis: 'horizontal',
        children: panes.map(tabId => ({ kind: 'leaf', id: `cell-${tabId}`, tabId })) } },
      { id: 'other-slot', root: { kind: 'leaf', id: 'cell-9', tabId: 9 } },
    ],
    activeSlotId: activeTabId === 9 ? 'other-slot' : 'split-slot',
    focusedCellId: `cell-${activeTabId}`,
  }
  // This is the same fold used for a restored native layout: selection and
  // membership come from native, including a live opener outside the split.
  model.foldNativeCommit({ revision: 5, layoutRevision: 3, ids, activeTabId,
    statesById: new Map(ids.map(id => [id, { id, openerTabId: id === 9 ? undefined : 9,
      groupId: grouped && id !== 9 ? 7 : -1, highlighted: panes.includes(id) }])) }, {
    splits: layout,
    groups: grouped ? [{ id: 'native-7', nativeGroupId: 7, name: 'Research',
      tabIds: panes, collapsed: false, createdAt: 1 }] : [],
  })
  const requests: Array<{ nextActiveTabId: number | null }> = []
  let acceptedActive: number | undefined
  let blocked = false
  let nativeSnapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot
  const close = async (tabIds: readonly number[], nextActiveTabId: number | null) => {
    requests.push({ nextActiveTabId })
    const before = model.getLatest()
    const closedTabIds = blocked ? [] : tabIds
    nativeSnapshot = { revision: 6, layoutRevision: 4,
      ids: before.orderedTabIds.filter(id => !closedTabIds.includes(id)),
      activeTabId: blocked ? before.activeTabId : acceptedActive ?? nextActiveTabId,
      states: [], groups: [],
    } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot
    return {
      acceptedRevision: 6, acceptedLayoutRevision: 4,
      ids: before.orderedTabIds.filter(id => !closedTabIds.includes(id)),
      activeTabId: blocked ? before.activeTabId : acceptedActive ?? nextActiveTabId,
      closedTabIds, blockedTabIds: blocked ? tabIds : [],
      results: Object.fromEntries(tabIds.map(id => [id, { closed: !blocked }])),
    } as BrowserShellElectronWebContentsCloseTabsResult
  }
  model.bindNativeCapabilities({
    readNativeSnapshot: () => nativeSnapshot,
    closeTabs: options => close(options.tabIds, options.nextActiveTabId),
    closeActiveTab: options => close([options.activeTabId], options.nextActiveTabId),
  } as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  return { model, requests, overrideNativeActive: (id: number) => { acceptedActive = id },
    block: () => { blocked = true } }
}

for (const grouped of [false, true]) {
  for (const active of [1, 2]) {
    for (const path of ['closeTabs', 'closeActiveTab'] as const) {
      test(`${path}: closing ${active} in ${grouped ? 'grouped' : 'ungrouped'} restored split prefers its sibling over opener`, async () => {
        const { model, requests } = setup(active, [1, 2], grouped)
        const sibling = active === 1 ? 2 : 1
        const outcome = path === 'closeTabs' ? await model.closeTabs([active]) : await model.closeActiveTab()
        assert.equal(requests[0].nextActiveTabId, sibling)
        assert.equal(outcome?.snapshot.activeTabId, sibling)
        assert.equal(outcome?.snapshot.splits.activeSlotId, 'split-slot')
        assert.equal(outcome?.snapshot.splits.focusedCellId, `cell-${sibling}`)
        assert.deepEqual(outcome?.snapshot.orderedTabIds, [sibling, 9])
        if (grouped) assert.deepEqual(outcome?.snapshot.groups[0].tabIds, [sibling])
      })
    }
    test(`closing inactive pane preserves active pane ${active}`, async () => {
      const { model, requests } = setup(active, [1, 2], grouped)
      await model.closeTabs([active === 1 ? 2 : 1])
      assert.equal(requests[0].nextActiveTabId, active)
    })
  }
}

test('closing a background split does not steal focus from another tab', async () => {
  const { model, requests } = setup(9)
  await model.closeTabs([1])
  assert.equal(requests[0].nextActiveTabId, 9)
})

test('batch close skips closing siblings before leaving the split', async () => {
  const { model, requests } = setup(1, [1, 2, 3])
  await model.closeTabs([1, 2])
  assert.equal(requests[0].nextActiveTabId, 3)
})

test('closing the entire split falls back to the surviving opener', async () => {
  const { model, requests } = setup(1)
  await model.closeTabs([1, 2])
  assert.equal(requests[0].nextActiveTabId, 9)
})

test('closing the final tab leaves an empty native workspace', async () => {
  const { model, requests } = setup(1)
  await model.closeTabs([1, 2, 9])
  assert.equal(requests[0].nextActiveTabId, null)
  assert.deepEqual(model.getLatest().orderedTabIds, [])
  assert.equal(model.getLatest().splits.activeSlotId, null)
})

test('a veto leaves the split and selection untouched', async () => {
  const { model, block } = setup(1, [1, 2], true)
  const before = model.getLatest()
  block()
  await model.closeTabs([1])
  assert.equal(model.getLatest(), before)
})

test('native accepted selection remains authoritative over the planned split sibling', async () => {
  const { model, requests, overrideNativeActive } = setup(1)
  overrideNativeActive(9)
  await model.closeTabs([1])
  assert.equal(requests[0].nextActiveTabId, 2)
  assert.equal(model.getLatest().activeTabId, 9)
})
