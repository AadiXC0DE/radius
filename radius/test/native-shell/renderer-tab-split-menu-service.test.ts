import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererTabSplitMenuService,
  type RendererTabSplitMenuSource,
} from '../../src/renderer/features/tabs/runtime/renderer-tab-split-menu-service.ts'

function makeSource() {
  const calls = {
    move: [] as unknown[][],
    separate: [] as unknown[][],
    splitNew: [] as unknown[][],
    splitTab: [] as unknown[][],
  }
  const source: RendererTabSplitMenuSource = {
    nativeLayoutRevision: 4,
    nativeRevision: 17,
    tabs: [
      { tabId: 1, title: 'Source', url: 'https://source.test', favicons: ['source.png'] },
      { tabId: 2, title: 'Sibling', url: 'https://sibling.test', favicons: ['sibling.png'] },
      { tabId: 3, title: 'Target', url: 'https://target.test', favicons: ['target.png'] },
    ],
    tabSlots: [
      { leaves: [{ id: 'leaf-1', tabId: 1 }, { id: 'leaf-2', tabId: 2 }] },
      { leaves: [{ id: 'leaf-3', tabId: 3 }] },
    ],
    moveSplitTab: async (...args) => {
      calls.move.push(args)
      source.nativeLayoutRevision += 1
    },
    separateTabFromSplit: async (...args) => {
      calls.separate.push(args)
      source.nativeLayoutRevision += 1
    },
    splitTabWithNewTab: async (...args) => {
      calls.splitNew.push(args)
      source.nativeRevision += 1
      source.nativeLayoutRevision += 1
    },
    splitTabWithTab: async (...args) => {
      calls.splitTab.push(args)
      source.nativeRevision += 1
      source.nativeLayoutRevision += 1
    },
  }
  return { calls, source }
}

test('split-menu application service prepares candidates from the authoritative split snapshot', async () => {
  const { source } = makeSource()
  const preparedFavicons: Array<string | undefined> = []
  const service = new RendererTabSplitMenuService(
    () => source,
    {
      prepare: async (favicon) => { preparedFavicons.push(favicon) },
      resolve: (favicon) => favicon ? `data:${favicon}` : null,
    },
  )

  const presentation = await service.prepare({ includeCommands: true, sourceTabId: 1 })

  assert.deepEqual(preparedFavicons, ['target.png'])
  assert.deepEqual(presentation?.tabs, [{
    active: false,
    faviconDataUri: 'data:target.png',
    tabId: 3,
    title: 'Target',
    url: 'https://target.test',
  }])
  assert.deepEqual(presentation?.commands, [
    { action: 'move-tab-left', label: 'Move Left', enabled: false },
    { action: 'move-tab-right', label: 'Move Right', enabled: true },
    { action: 'new-tab', label: 'New Tab', separatorBefore: true },
    { action: 'add-right-split', label: 'Add Right Split', separatorBefore: true },
    { action: 'add-left-split', label: 'Add Left Split' },
    {
      action: 'separate-tab-from-split',
      label: 'Separate Tab from Split',
      separatorBefore: true,
    },
  ])
  assert.equal(presentation?.sourceNativeRevision, 17)
  assert.equal(presentation?.sourceNativeLayoutRevision, 4)
})

for (const direction of ['up', 'down'] as const) test(`${direction} split command preserves source identity and revision fences`, async () => {
  const { source, calls } = makeSource()
  const service = new RendererTabSplitMenuService(() => source, {
    prepare: async () => {}, resolve: () => null,
  })
  const request = { sourceTabId: 1, sourceCellId: 'leaf-1', sourceNativeRevision: 17, sourceNativeLayoutRevision: 4 }
  assert.equal(await service.apply({ action: `add-${direction}-split`, tabId: null }, request), true)
  assert.deepEqual(calls.splitNew, [[direction, { anchorTabId: 1, expectedRevision: 17, expectedLayoutRevision: 4 }]])
  assert.equal(await service.apply({ action: `add-${direction}-split`, tabId: null }, request), false)
  assert.equal(calls.splitNew.length, 1)
})

test('split-menu preparation rebuilds rows after asynchronous favicon work', async () => {
  const { source } = makeSource()
  let current = source
  const replacement: RendererTabSplitMenuSource = {
    ...source,
    tabs: [
      source.tabs[0]!,
      source.tabs[1]!,
      { tabId: 4, title: 'Latest', url: 'https://latest.test', favicons: ['latest.png'] },
    ],
    tabSlots: [
      source.tabSlots[0]!,
      { leaves: [{ id: 'leaf-4', tabId: 4 }] },
    ],
  }
  const service = new RendererTabSplitMenuService(
    () => current,
    {
      prepare: async () => { current = replacement },
      resolve: (favicon) => favicon ? `data:${favicon}` : null,
    },
  )

  const presentation = await service.prepare({ includeCommands: false, sourceTabId: 1 })

  assert.deepEqual(presentation?.tabs.map((tab) => tab.tabId), [4])
  assert.equal(presentation?.commands, undefined)
})

test('split-menu result application revalidates identity and delegates semantic commands', async () => {
  const { calls, source } = makeSource()
  const service = new RendererTabSplitMenuService(
    () => source,
    { prepare: async () => {}, resolve: () => null },
  )

  assert.equal(await service.apply(
    { action: 'select', tabId: 3 },
    {
      sourceCellId: 'leaf-1',
      sourceNativeLayoutRevision: 4,
      sourceNativeRevision: 17,
      sourceTabId: 1,
    },
  ), true)
  assert.deepEqual(calls.splitTab, [[3, 'right', {
    anchorTabId: 1,
    expectedLayoutRevision: 4,
    expectedRevision: 17,
  }]])

  assert.equal(await service.apply(
    { action: 'move-tab-right', tabId: null },
    { sourceCellId: 'leaf-1', sourceTabId: 1 },
  ), true)
  assert.deepEqual(calls.move, [[1, 'right', {}]])
  assert.equal(await service.apply(
    { action: 'move-tab-left', tabId: null },
    { sourceCellId: 'leaf-1', sourceTabId: 1 },
  ), false)
  assert.deepEqual(calls.move, [[1, 'right', {}]])
})

test('split-menu application service rejects stale source cells and disappeared targets', async () => {
  const { calls, source } = makeSource()
  let current = source
  const service = new RendererTabSplitMenuService(
    () => current,
    { prepare: async () => {}, resolve: () => null },
  )

  assert.equal(await service.apply(
    { action: 'new-tab', tabId: null },
    { sourceCellId: 'stale-cell', sourceTabId: 1 },
  ), false)

  current = {
    ...source,
    tabs: source.tabs.filter((tab) => tab.tabId !== 3),
    tabSlots: source.tabSlots.slice(0, 1),
  }
  assert.equal(await service.apply(
    { action: 'select', tabId: 3 },
    { sourceCellId: 'leaf-1', sourceTabId: 1 },
  ), false)
  assert.deepEqual(calls.splitTab, [])

  current = source
  assert.equal(await service.apply(
    { action: 'add-left-split', tabId: null },
    {
      sourceCellId: 'leaf-1',
      sourceNativeLayoutRevision: 4,
      sourceNativeRevision: 16,
      sourceTabId: 1,
    },
  ), false)
  assert.deepEqual(calls.splitNew, [])
})

test('split-menu application reports failure when the fenced runtime does not commit', async () => {
  const { source } = makeSource()
  source.splitTabWithTab = async () => {}
  const service = new RendererTabSplitMenuService(
    () => source,
    { prepare: async () => {}, resolve: () => null },
  )

  assert.equal(await service.apply(
    { action: 'select', tabId: 3 },
    {
      sourceCellId: 'leaf-1',
      sourceNativeLayoutRevision: 4,
      sourceNativeRevision: 17,
      sourceTabId: 1,
    },
  ), false)
})
