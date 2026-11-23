import assert from 'node:assert/strict'
import test from 'node:test'
import { ensureGettingStartedTabGroup } from '../../src/main/features/nux/getting-started-tab-group'
import { GETTING_STARTED_TAB_GROUP_NAME, GETTING_STARTED_TAB_URLS } from '../../src/shared/tabs/getting-started-tabs'

function fixture() {
  const tabs = [{ id: 1 }]
  let groups: Array<{ id: number; tabIds: number[]; title: string; collapsed: boolean }> = []
  let creates = 0, mutations = 0, selected = 0
  const window = {
    isDestroyed: () => false,
    getBrowserTabs: () => tabs,
    getBrowserTabGroups: () => groups,
    groupBrowserTabs: (ids: number[]) => { mutations++; groups = [{ id: 3, tabIds: [...ids], title: '', collapsed: true }]; return null },
    updateBrowserTabGroup: (id: number, options: { title: string; collapsed: boolean }) => {
      groups = groups.map(group => group.id === id ? { ...group, ...options } : group)
      return null
    },
    setBrowserTabHighlighted: (id: number) => { selected = id; return { id } },
  }
  const create = () => { creates++; const tab = { id: tabs.length + 1 }; tabs.push(tab); return tab }
  return { window, create, tabs, get creates() { return creates }, get mutations() { return mutations }, get selected() { return selected } }
}

test('native committed snapshot wins over a null receipt for partitioned tabs', () => {
  const f = fixture()
  assert.equal(ensureGettingStartedTabGroup(f.window, f.create), true)
  assert.equal(f.creates, GETTING_STARTED_TAB_URLS.length)
  assert.equal(f.selected, 2)
  assert.equal(f.window.getBrowserTabGroups()[0].title, GETTING_STARTED_TAB_GROUP_NAME)
  assert.equal(f.window.getBrowserTabGroups()[0].tabIds.includes(1), false, 'Imported tabs are untouched')
  assert.equal(ensureGettingStartedTabGroup(f.window, f.create), true)
  assert.equal(f.creates, GETTING_STARTED_TAB_URLS.length)
  assert.equal(f.mutations, 1)
})

test('a real grouping failure stays retryable without duplicating tabs', () => {
  const f = fixture(), group = f.window.groupBrowserTabs
  f.window.groupBrowserTabs = () => null
  assert.throws(() => ensureGettingStartedTabGroup(f.window, f.create), /Could not group/)
  f.window.groupBrowserTabs = group
  assert.equal(ensureGettingStartedTabGroup(f.window, f.create), true)
  assert.equal(f.creates, GETTING_STARTED_TAB_URLS.length)
})

test('naming failure retries only its unfinished native operation', () => {
  const f = fixture(), update = f.window.updateBrowserTabGroup
  f.window.updateBrowserTabGroup = () => null
  assert.throws(() => ensureGettingStartedTabGroup(f.window, f.create), /Could not name/)
  f.window.updateBrowserTabGroup = update
  assert.equal(ensureGettingStartedTabGroup(f.window, f.create), true)
  assert.equal(f.mutations, 1)
  assert.equal(f.creates, GETTING_STARTED_TAB_URLS.length)
})

test('partial creation retries preserve already-created and imported tabs', () => {
  const f = fixture()
  assert.throws(() => ensureGettingStartedTabGroup(f.window, () => f.creates < 2 ? f.create() : null), /Could not create/)
  assert.equal(ensureGettingStartedTabGroup(f.window, f.create), true)
  assert.equal(f.creates, GETTING_STARTED_TAB_URLS.length)
  assert.deepEqual(f.tabs.map(tab => tab.id), [1, 2, 3, 4, 5])
})
