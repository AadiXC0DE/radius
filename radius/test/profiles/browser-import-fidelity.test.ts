import assert from 'node:assert/strict'
import test from 'node:test'
import { planImportedTabsForStartup, selectedImportedTabsSnapshot } from '../../src/shared/profiles/imported-tabs-startup.ts'
import { importedTabsSnapshotToTabSessionSnapshot } from '../../src/shared/profiles/imported-tabs-session.ts'
import type { BrowserImportSource, BrowserShellImportedTabsSnapshot } from '../../src/shared/profiles/contracts.ts'

function snapshot(tabCount = 40): BrowserShellImportedTabsSnapshot {
  return {
    version: 1,
    tabs: Array.from({ length: tabCount }, (_, index) => ({
      url: `https://example.test/${index % 20}`, sourceId: `source-${index}`, title: `Tab ${index}`,
      ...(index < 11 ? { pinned: true } : {}),
      ...(index >= 12 && index <= 15 ? { groupId: 'research-a' } : {}),
      ...(index >= 17 && index <= 19 ? { groupId: 'research-b' } : {}),
    })),
    groups: [
      { id: 'research-a', name: 'Research', collapsed: true, createdAt: 123, tabIndexes: [12, 13, 14, 15] },
      { id: 'research-b', name: 'Research', collapsed: false, createdAt: 124, tabIndexes: [17, 18, 19] },
    ],
    splits: [{ id: 'split', axis: 'horizontal', tabIndexes: [13, 14], sizes: [0.3, 0.7], activeTabIndex: 14 }],
    activeTabIndex: 14,
  }
}

// Destination-boundary coverage, not a claim that all source readers already
// extract all of these fields. Source-specific gaps are tracked in the audit.
const browsers: BrowserImportSource[] = ['arc', 'dia', 'chrome', 'brave', 'safari', 'firefox']
for (const sourceLabel of browsers) {
  test(`${sourceLabel}: startup retains tabs, pins, duplicates, source groups and splits`, () => {
    const input = snapshot()
    const before = structuredClone(input)
    const plan = planImportedTabsForStartup(input, { sourceLabel })
    const restored = plan.startupSnapshot!
    assert.equal(restored.tabs.length, 40)
    assert.equal(restored.tabs.filter(tab => tab.pinned).length, 11)
    assert.deepEqual(restored.tabs.map(tab => [tab.sourceId, tab.url, tab.title, tab.groupId, tab.pinned]),
      input.tabs.map(tab => [tab.sourceId, tab.url, tab.title, tab.groupId, tab.pinned]))
    assert.deepEqual(restored.groups, input.groups)
    assert.deepEqual(restored.splits, input.splits)
    assert.equal(restored.activeTabIndex, 14)
    assert.equal(restored.tabs[16].groupId, undefined)
    for (const [index, tab] of restored.tabs.entries()) {
      assert.equal(tab.discarded, index === 14 ? undefined : true)
      assert.equal(tab.frozen, index === 14 ? undefined : true)
      assert.equal(tab.autoDiscardable, index === 14 ? undefined : true)
    }
    assert.deepEqual(input, before)
    assert.deepEqual(plan.archiveSnapshot, before)
    restored.groups[0].tabIndexes.pop()
    assert.deepEqual(plan.archiveSnapshot, before)
  })

  test(`${sourceLabel}: deselected tabs cannot enter startup or the archive`, () => {
    assert.equal(selectedImportedTabsSnapshot(snapshot(), { tabs: false }), undefined)
    assert.deepEqual(planImportedTabsForStartup(selectedImportedTabsSnapshot(snapshot(), { tabs: false })), {})
  })
}

test('deselecting groups preserves tabs and splits without retaining group membership', () => {
  const input = snapshot()
  const selected = selectedImportedTabsSnapshot(input, { tabGroups: false })!
  assert.deepEqual(selected.groups, [])
  assert.ok(selected.tabs.every(tab => tab.groupId === undefined))
  assert.deepEqual(selected.splits, input.splits)
  assert.equal(input.groups.length, 2)
})

test('native capacity overflow is explicit rather than a silent partial import', () => {
  assert.equal(planImportedTabsForStartup(snapshot(500)).startupSnapshot?.tabs.length, 500)
  assert.throws(() => planImportedTabsForStartup(snapshot(501)), /501 tabs.*500.*Nothing was truncated/)
  const input = snapshot()
  input.groups = Array.from({ length: 201 }, (_, index) => ({ id: `g-${index}`, name: 'Group', collapsed: false, createdAt: 0, tabIndexes: [] }))
  assert.throws(() => planImportedTabsForStartup(input), /201 groups.*Nothing was flattened/)
})

test('split layouts retain their position after pinned and ordinary source rows', () => {
  const restored = importedTabsSnapshotToTabSessionSnapshot(planImportedTabsForStartup(snapshot()).startupSnapshot)!
  assert.equal(restored.layout?.slots[0].root.kind, 'leaf')
  assert.equal(restored.layout?.slots[0].id, 'slot-imported-tab-0')
  const splitIndex = restored.layout?.slots.findIndex(slot => slot.root.kind === 'split')
  assert.equal(splitIndex, 13)
  assert.equal(restored.layout?.activeSlotId, 'slot-split')
  assert.equal(restored.layout?.focusedCellId, 'cell-imported-tab-14')
})

test('reader semantics survive adapter-independent archive and native-session conversion', () => {
  const input: BrowserShellImportedTabsSnapshot = {
    version: 1,
    tabs: [{ url: 'https://example.test/current', title: 'Page', customTitle: 'My research',
      sourceId: 'arc-123', windowId: 'window-2', active: true, sourceRole: 'pinned', groupId: 'folder',
      metadata: { sourceFolderPath: ['Research', 'Deep folder'] },
      navigationHistory: { activeIndex: 1, entries: [{ url: 'https://example.test/before' }, { url: 'https://example.test/current', title: 'Page' }] },
    }],
    groups: [{ id: 'folder', name: 'Research', pinned: true, color: 'blue', collapsed: true, createdAt: 1, tabIndexes: [0] }],
    activeTabIndex: 0,
  }
  const plan = planImportedTabsForStartup(input)
  assert.deepEqual(plan.archiveSnapshot, input)
  const native = importedTabsSnapshotToTabSessionSnapshot(plan.startupSnapshot)!
  assert.deepEqual(native.tabs[0].navigationHistory, input.tabs[0].navigationHistory)
  assert.equal(native.tabs[0].title, 'My research')
  assert.equal(native.tabs[0].pinned, undefined, 'folder members must not become favorite tiles')
  assert.equal(native.groups[0].color, 'blue')
  assert.deepEqual(native.groups[0].metadata, { electronPersistentTabGroupPlacement: { sectionRank: 1, sectionOrder: 0 },
    radius: { group: { id: 'folder', name: 'Research', pinned: true, createdAt: 1 }, import: { sourceId: 'folder' } } })
  assert.deepEqual(native.tabs[0].metadata, { radius: { import: { sourceId: 'arc-123' } }, browserImport: { sourceId: 'arc-123', windowId: 'window-2',
    customTitle: 'My research', sourceRole: 'pinned', sourceFolderPath: ['Research', 'Deep folder'] } })
  input.tabs[0].navigationHistory!.entries[0].url = 'https://changed.test/'
  assert.equal(plan.archiveSnapshot!.tabs[0].navigationHistory!.entries[0].url, 'https://example.test/before')
})

test('navigation history overflow is rejected before native normalization can clip it', () => {
  const input = snapshot(1)
  input.groups = []
  input.tabs[0].navigationHistory = { activeIndex: 100,
    entries: Array.from({ length: 101 }, (_, i) => ({ url: `https://example.test/${i}` })) }
  assert.throws(() => planImportedTabsForStartup(input), /100-entry.*Nothing was truncated/)
})
