import assert from 'node:assert/strict'
import test from 'node:test'

import { buildSidebarTabSlotEntries } from '../../src/renderer/features/tabs/lib/sidebar-tab-slot-entries.ts'
import { sidebarRowDerivedStateEqual } from '../../src/renderer/features/tabs/lib/sidebar-row-memo.ts'
import type { BrowserTab } from '../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts'
import type { TabSlotView } from '../../src/renderer/features/tabs/lib/tab-slots.ts'

function makeTab(tabId: number): BrowserTab {
  return { tabId } as BrowserTab
}

function makeSlotView(slotId: string, tabIds: readonly number[]): TabSlotView {
  const leaves = tabIds.map((tabId) => ({
    kind: 'leaf' as const,
    id: String(tabId),
    tabId,
  }))
  return {
    slotId,
    root: leaves[0],
    leaves,
    active: false,
    split: tabIds.length > 1,
  }
}

function tabByIdMap(tabs: readonly BrowserTab[]): Map<number, BrowserTab> {
  return new Map(tabs.map((tab) => [tab.tabId, tab]))
}

test('reuses entry objects when tab reference and leaves are unchanged', () => {
  const tabA = makeTab(1)
  const tabB = makeTab(2)
  const slots = [makeSlotView('s1', [1]), makeSlotView('s2', [2])]
  const first = buildSidebarTabSlotEntries([tabA, tabB], slots, tabByIdMap([tabA, tabB]))
  const second = buildSidebarTabSlotEntries(
    [tabA, tabB],
    [makeSlotView('s1', [1]), makeSlotView('s2', [2])],
    tabByIdMap([tabA, tabB]),
    first,
  )
  assert.equal(second[0], first[0])
  assert.equal(second[1], first[1])
})

test('adding a tab keeps existing entry identities and appends a new entry', () => {
  const tabA = makeTab(1)
  const tabB = makeTab(2)
  const first = buildSidebarTabSlotEntries([tabA], [makeSlotView('s1', [1])], tabByIdMap([tabA]))
  const second = buildSidebarTabSlotEntries(
    [tabA, tabB],
    [makeSlotView('s1', [1]), makeSlotView('s2', [2])],
    tabByIdMap([tabA, tabB]),
    first,
  )
  assert.equal(second.length, 2)
  assert.equal(second[0], first[0])
  assert.equal(second[1].tab, tabB)
})

test('produces a fresh entry when the tab reference changes', () => {
  const tabA = makeTab(1)
  const first = buildSidebarTabSlotEntries([tabA], [makeSlotView('s1', [1])], tabByIdMap([tabA]))
  const updatedTabA = makeTab(1)
  const second = buildSidebarTabSlotEntries(
    [updatedTabA],
    [makeSlotView('s1', [1])],
    tabByIdMap([updatedTabA]),
    first,
  )
  assert.notEqual(second[0], first[0])
  assert.equal(second[0].tab, updatedTabA)
})

test('produces a fresh entry when the slot leaves change', () => {
  const tabA = makeTab(1)
  const tabB = makeTab(2)
  const first = buildSidebarTabSlotEntries(
    [tabA, tabB],
    [makeSlotView('s1', [1])],
    tabByIdMap([tabA, tabB]),
  )
  const second = buildSidebarTabSlotEntries(
    [tabA, tabB],
    [makeSlotView('s1', [1, 2])],
    tabByIdMap([tabA, tabB]),
    first,
  )
  assert.notEqual(second[0], first[0])
  assert.equal(second[0].kind, 'split')
  assert.equal(second[0].leaves.length, 2)
})

test('reuses entries in the no-slot fallback path', () => {
  const tabA = makeTab(1)
  const first = buildSidebarTabSlotEntries([tabA], [], tabByIdMap([tabA]))
  const second = buildSidebarTabSlotEntries([tabA], [], tabByIdMap([tabA]), first)
  assert.equal(second[0], first[0])
})

test('sidebarRowDerivedStateEqual compares primitives and references', () => {
  const shared = { value: 1 }
  assert.equal(
    sidebarRowDerivedStateEqual(
      { a: 1, b: 'x', c: shared, d: null },
      { a: 1, b: 'x', c: shared, d: null },
    ),
    true,
  )
  assert.equal(
    sidebarRowDerivedStateEqual(
      { a: 1, c: shared },
      { a: 2, c: shared },
    ),
    false,
  )
  assert.equal(
    sidebarRowDerivedStateEqual(
      { c: { value: 1 } },
      { c: { value: 1 } },
    ),
    false,
  )
})

test('sidebarRowDerivedStateEqual compares arrays element-wise by identity', () => {
  const tabA = makeTab(1)
  const tabB = makeTab(2)
  assert.equal(
    sidebarRowDerivedStateEqual(
      { leafTabs: [tabA, tabB] },
      { leafTabs: [tabA, tabB] },
    ),
    true,
  )
  assert.equal(
    sidebarRowDerivedStateEqual(
      { leafTabs: [tabA, tabB] },
      { leafTabs: [tabA, makeTab(2)] },
    ),
    false,
  )
  assert.equal(
    sidebarRowDerivedStateEqual(
      { leafTabs: [tabA] },
      { leafTabs: [tabA, tabB] },
    ),
    false,
  )
  assert.equal(
    sidebarRowDerivedStateEqual(
      { leafTabs: [tabA] as readonly BrowserTab[] | null },
      { leafTabs: null },
    ),
    false,
  )
})
