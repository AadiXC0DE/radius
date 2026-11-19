import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { diaTabTreeFromRows } from '../src/dia-tab-tree.js'
import { mergeImportedTabSnapshots } from '../src/tab-snapshot-merge.js'
import { discoverBrowserProfiles } from '../src/profile-extractor.js'

function diaFixture() {
  const rows: Record<string, unknown>[] = []
  const node = (id: number, kind: string, parent: number | null, order: number, space = '') => rows.push({ record_kind: 'node', id, kind, parent_id: parent, order, space_id: space, entity_id: `entity-${id}` })
  const pane = (id: number, parent: number, order: number, url: string, session: number) => {
    node(id, 'content_pane', parent, order)
    rows.push({ record_kind: 'pane', id: `pane-${id}`, node_id: id, tab_session_id: session, custom_title: `Custom ${id}`, last_active_date: `2026-11-13T00:00:${id % 60}Z` }, { record_kind: 'web', content_pane_id: `pane-${id}`, url, title: 'Web title' })
  }
  rows.push({ record_kind: 'space', id: 'a', title: 'Work', theme: 'blue' }, { record_kind: 'space', id: 'b', title: 'Reading', theme: 'pink' })
  node(1, 'favorites', null, 0)
  node(2, 'tab', 1, 1); pane(3, 2, 0, 'https://duplicate.test', 11)
  node(4, 'tab', 1, 0); pane(5, 4, 0, 'https://duplicate.test', 12)
  node(6, 'pinned_container', null, 0, 'a')
  node(7, 'group', 6, 0); rows.push({ record_kind: 'group', node_id: 7, id: 'pinned-group', title: 'Pinned', creation_date: '2026-01-01', theme: 'blue' })
  node(8, 'tab', 7, 0); pane(9, 8, 0, 'https://pinned.test', 13)
  node(10, 'window', null, 0, 'a')
  node(11, 'tab', 10, 0); pane(12, 11, 0, 'https://first.test', 14)
  node(13, 'tab', 10, 1); pane(14, 13, 0, 'https://left.test', 15); pane(15, 13, 1, 'https://right.test', 16)
  rows.push({ record_kind: 'tab', id: 'split', node_id: 13, split_view_widths: '[2,1]' })
  node(16, 'group', 10, 2); rows.push({ record_kind: 'group', node_id: 16, id: 'empty', title: 'Empty' })
  node(17, 'window', null, 1, 'b')
  node(18, 'tab', 17, 0); pane(19, 18, 0, 'https://reading.test', 17)
  return rows
}

test('Dia reconstructs source sibling order, duplicate pins, pinned groups, split panes, empty groups and separate spaces', () => {
  const tree = diaTabTreeFromRows(diaFixture())
  assert.equal(tree.snapshot.tabs.length, 7)
  const work = tree.spaces.find(space => space.id === 'a')!
  const reading = tree.spaces.find(space => space.id === 'b')!
  assert.deepEqual(work.snapshot.tabs.map(tab => tab.sourceId), ['pane-5', 'pane-3', 'pane-9', 'pane-12', 'pane-14', 'pane-15'])
  assert.equal(work.snapshot.tabs.filter(tab => tab.pinned).length, 2)
  assert.equal(work.snapshot.groups[0].pinned, true)
  assert.deepEqual(work.snapshot.groups[0].tabIndexes, [2])
  assert.equal(work.snapshot.tabs[2].pinned, undefined, 'The group owns pinning, not its member')
  assert.deepEqual(work.snapshot.groups[1].tabIndexes, [])
  assert.deepEqual(work.snapshot.splits?.[0].tabIndexes, [4, 5])
  assert.deepEqual(work.snapshot.splits?.[0].sizes, [2 / 3, 1 / 3])
  assert.equal(work.snapshot.tabs[0].title, 'Custom 5')
  assert.deepEqual(reading.snapshot.tabs.map(tab => tab.sourceId), ['pane-5', 'pane-3', 'pane-19'])
})

test('source session identities match duplicate URLs one-to-one and a complete tree excludes stale session tabs', () => {
  const sidebar = diaTabTreeFromRows(diaFixture()).spaces[0].snapshot
  const session = { version: 1 as const, tabs: [
    { url: 'https://duplicate.test', sourceSessionId: 11 },
    { url: 'https://duplicate.test', sourceSessionId: 12 },
    { url: 'https://stale.test', sourceSessionId: 99 },
  ], groups: [], activeTabIndex: 0 }
  const merged = mergeImportedTabSnapshots(session, sidebar)
  assert.deepEqual(merged.tabs.map(tab => tab.sourceSessionId), [12, 11, 13, 14, 15, 16])
  assert.equal(merged.activeTabIndex, 1)
  assert.equal(merged.tabs.length, 6)
  assert.equal(mergeImportedTabSnapshots(session, { ...sidebar, tabs: [], groups: [], splits: [] }).tabs.length, 0)
})

test('sidebar overlay reindexes session groups and splits after pins without merging distinct source IDs', () => {
  const merged = mergeImportedTabSnapshots({version: 1, tabs: [
    { url: 'https://a.test', sourceId: 'a', pinned: true },
    { url: 'https://same.test', sourceId: 'b', pinned: true },
    { url: 'https://x.test', groupId: 'g' }, { url: 'https://y.test', groupId: 'g' },
  ], groups: [{ id: 'g', name: 'Group', collapsed: false, createdAt: 1, tabIndexes: [2, 3] }],
  splits: [{ id: 's', axis: 'horizontal', tabIndexes: [2, 3], activeTabIndex: 3 }], activeTabIndex: 3 },
  { version: 1, tabs: [{url: 'https://same.test', sourceId: 'c', pinned: true}, {url: 'https://same.test', sourceId: 'b', pinned: true}, {url: 'https://a.test', sourceId: 'a', pinned: true}], groups: [], activeTabIndex: null })
  assert.equal(merged.tabs.length, 5)
  assert.deepEqual(merged.groups[0].tabIndexes, [3, 4])
  assert.deepEqual(merged.splits?.[0].tabIndexes, [3, 4])
  assert.equal(merged.splits?.[0].activeTabIndex, 4)
  assert.equal(merged.activeTabIndex, 4)
})

test('Arc retains separate same-name folders, nested parent identity and empty pinned folders', () => {
  const home = mkdtempSync(join(tmpdir(), 'arc-fidelity-'))
  try {
    const root = join(home, 'Library/Application Support/Arc')
    mkdirSync(join(root, 'User Data/Default'), {recursive: true})
    writeFileSync(join(root, 'User Data/Local State'), JSON.stringify({profile: {info_cache: {Default: {name:'Personal'}}}}))
    const folder = (id: string, childrenIds: string[]) => ({id, title: 'Same', data: {list: {}}, childrenIds})
    const tab = (id: string) => ({id, data:{tab:{savedURL:'https://same.test',savedTitle:id}}, childrenIds:[]})
    writeFileSync(join(root,'StorableSidebar.json'), JSON.stringify({sidebar:{containers:[{items:[
      {id:'pins', childrenIds:['f1','f2','empty'], data:{}}, folder('f1',['t1','nested']), folder('f2',['t2']), folder('nested',['t3']), folder('empty',[]),tab('t1'),tab('t2'),tab('t3'),
    ], spaces:[{id:'s',title:'Work',profile:{default:{}},containerIDs:[{pinned:{}},'pins']}]}]}}))
    const snapshot = discoverBrowserProfiles({homeDir:home,browsers:['arc']}).profiles[0].pendingTabsSnapshot!
    assert.deepEqual(snapshot.groups.map(group => group.id), ['arc:["Default","s","f1"]','arc:["Default","s","f2"]','arc:["Default","s","empty"]'])
    assert(snapshot.groups.every(group => group.pinned))
    assert.deepEqual(snapshot.groups[0].tabIndexes, [0, 1], 'Nested contents stay in their top-level folder')
    assert.deepEqual(snapshot.groups[2].tabIndexes, [])
    assert.deepEqual(snapshot.tabs.map(tab => tab.title), ['t1','t3','t2'])
  } finally { rmSync(home,{recursive:true,force:true}) }
})
