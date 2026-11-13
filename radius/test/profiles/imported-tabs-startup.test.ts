import assert from 'node:assert/strict'
import test from 'node:test'

import {
  planImportedTabsForStartup,
} from '../../src/shared/profiles/imported-tabs-startup.ts'
import type { BrowserShellImportedTabsSnapshot } from '../../src/shared/profiles/contracts.ts'

function importedTabsSnapshot(tabCount: number): BrowserShellImportedTabsSnapshot {
  return {
    version: 1,
    tabs: Array.from({ length: tabCount }, (_, index) => ({
      url: `https://example.com/${index}`,
      title: `Tab ${index}`,
      ...(index < 11 ? { pinned: true } : {}),
      ...(index >= 12 && index <= 15 ? { groupId: 'source-group' } : {}),
    })),
    groups: [{
      id: 'source-group',
      name: 'Source Group',
      collapsed: true,
      createdAt: 123,
      tabIndexes: [12, 13, 14, 15],
    }],
    activeTabIndex: 13,
  }
}

test('startup keeps every source tab, pin and group while loading background tabs on demand', () => {
  const source = importedTabsSnapshot(200)
  const plan = planImportedTabsForStartup(source, { sourceLabel: 'Dia' })
  const startup = plan.startupSnapshot!
  assert.equal(startup.tabs.length, 200)
  assert.equal(startup.tabs.filter(tab => tab.pinned).length, 11)
  assert.deepEqual(startup.tabs.map(tab => tab.url), source.tabs.map(tab => tab.url))
  assert.deepEqual(startup.groups, source.groups)
  assert.equal(startup.activeTabIndex, 13)
  for (const [index, tab] of startup.tabs.entries()) {
    assert.equal(tab.discarded, index === 13 ? undefined : true)
    assert.equal(tab.frozen, index === 13 ? undefined : true)
    assert.equal(tab.groupId, source.tabs[index].groupId)
  }
  assert.deepEqual(plan.archiveSnapshot, source)
})

test('imported tabs startup plan omits the import group when only pinned tabs are live', () => {
  const snapshot = importedTabsSnapshot(12)
  snapshot.tabs.forEach((tab) => {
    tab.pinned = true
    delete tab.groupId
  })
  snapshot.groups = []
  snapshot.activeTabIndex = 10

  const plan = planImportedTabsForStartup(snapshot, {
    maxTabs: 5,
    maxPinnedTabs: 5,
    sourceLabel: 'Chrome',
  })

  assert.deepEqual(plan.startupSnapshot?.tabs.map((tab) => tab.url), [
    'https://example.com/0',
    'https://example.com/1',
    'https://example.com/2',
    'https://example.com/3',
    'https://example.com/10',
  ])
  assert.equal(plan.startupSnapshot?.activeTabIndex, 4)
  assert.deepEqual(plan.startupSnapshot?.groups, [])
})

test('ordinary imported tabs stay outside groups', () => {
  const plan = planImportedTabsForStartup({
    version: 1,
    tabs: [{ url: 'https://example.com/unpinned' }],
    groups: [],
    activeTabIndex: 0,
  })

  assert.deepEqual(plan.startupSnapshot?.groups, [])
})

test('native conversion keeps split position, pinned group placement and empty folder identity', async () => {
  const { importedTabsSnapshotToTabSessionSnapshot } = await import('../../src/shared/profiles/imported-tabs-session')
  const snapshot = importedTabsSnapshotToTabSessionSnapshot({version:1,tabs:[
    {url:'https://pin.test',pinned:true,sourceId:'pin',sourceSection:'favorites'},
    {url:'https://a.test',groupId:'pinned'},
    {url:'https://before.test'}, {url:'https://left.test'}, {url:'https://right.test'},
  ],groups:[
    {id:'pinned',name:'Pinned folder',sourceId:'folder',pinned:true,collapsed:false,createdAt:1,tabIndexes:[1]},
    {id:'empty',name:'Empty',parentId:'pinned',collapsed:false,createdAt:1,orderIndex:2,tabIndexes:[]},
  ],splits:[{id:'split',axis:'horizontal',tabIndexes:[3,4],sizes:[0.6,0.4]}],activeTabIndex:4})!
  assert.deepEqual(snapshot.layout?.slots.map(slot=>slot.id),['slot-imported-tab-0','slot-imported-tab-1','slot-imported-tab-2','slot-split'])
  assert.equal(snapshot.layout?.activeSlotId,'slot-split')
  assert.equal(snapshot.groups[1].preserveWhenEmpty,true)
  assert.deepEqual((snapshot.groups[0].metadata as any).electronPersistentTabGroupPlacement,{sectionRank:1,sectionOrder:0})
  assert.equal((snapshot.groups[1].metadata as any).radius.import.parentId,'pinned')
  assert.equal((snapshot.tabs[0].metadata as any).radius.import.sourceId,'pin')
})
