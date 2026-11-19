import assert from 'node:assert/strict'
import test from 'node:test'
import { chromiumSessionForImport } from '../src/chromium-import-policy.js'

test('destination URL filtering never revives an older navigation and remaps group/split/active indexes', () => {
  const result = chromiumSessionForImport({ version: 1, tabs: [
    { url: 'chrome://newtab/', navigationHistory: { activeIndex: 1, entries: [{ url: 'https://stale.test/' }, { url: 'chrome://newtab/' }] } },
    { url: 'https://left.test/', navigationHistory: { activeIndex: 1, entries: [{ url: 'chrome://settings/' }, { url: 'https://left.test/' }] } },
    { url: 'https://right.test/' },
  ], groups: [{ id: 'g', name: 'Group', createdAt: 0, collapsed: true, tabIndexes: [0, 1, 2] }],
  splits: [{ id: 's', axis: 'horizontal', tabIndexes: [1, 2], activeTabIndex: 2, sizes: [0.4, 0.6] }], activeTabIndex: 2 })
  assert.deepEqual(result.snapshot?.tabs.map(tab => tab.url), ['https://left.test/', 'https://right.test/'])
  assert.equal(result.snapshot?.tabs[0].navigationHistory?.activeIndex, 0)
  assert.deepEqual(result.snapshot?.groups[0].tabIndexes, [0, 1])
  assert.deepEqual(result.snapshot?.splits?.[0].tabIndexes, [0, 1])
  assert.equal(result.snapshot?.splits?.[0].activeTabIndex, 1)
  assert.equal(result.snapshot?.activeTabIndex, 1)
  assert.equal(result.warnings.length, 2)
})

test('an unsupported selected page yields no destination tabs and an explicit warning', () => {
  const mapped = chromiumSessionForImport({ version: 1, tabs: [{ url: 'chrome://newtab/' }], groups: [], activeTabIndex: 0 })
  assert.equal(mapped.snapshot, null)
  assert.equal(mapped.warnings.length, 1)
})
