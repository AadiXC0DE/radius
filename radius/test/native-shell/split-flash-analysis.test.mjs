import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeSplitFlash } from '../../scripts/lib/split-flash-analysis.mjs'

const layout = { slots: [{ root: { kind: 'split', children: [{ kind: 'leaf', tabId: 1 }, { kind: 'leaf', tabId: 2 }] } }] }
test('diagnostics identify mixed close state and correlate live-viewport release across macOS clock domains', () => {
  const result = analyzeSplitFlash([
    { name: 'installed', clock: { continuousMs: 9000, absoluteMs: 1000, epochMs: 100000, uncertaintyMs: 0.001 } },
    { name: 'ipc:native-browser-shell:update.request', timeMs: 9010, activeTabId: 3, tabIds: [1,2,3], layout, hidden: false },
    { name: 'setBrowserTabViewports.reply', timeMs: 9012, windowId: 1, batch: [], accepted: true, nativeTabs: [{id:1},{id:2}] },
    { name: 'setBrowserTabViewports.reply', timeMs: 9046, windowId: 1, batch: [{ webContentsHandleId: 1, visible: true },{ webContentsHandleId: 2, visible: true }], accepted: true },
  ], [], [{ time: 1.02, image: 'flash.png' }, { time: 1.06, image: 'restored.png' }])
  assert.equal(result.incoherentStates.length, 1)
  assert.equal(result.incoherentStates[0].activeTabId, 3)
  assert.deepEqual(result.incoherentStates[0].layoutTabIds, [1,2])
  assert.equal(result.liveViewportReleases[0].durationMs, 34)
  assert.deepEqual(result.liveViewportReleases[0].duringFrames.map(f => f.image), ['flash.png'])
})

test('diagnostics do not mistake failed batches or a truly empty window for a live-pane release', () => {
  const result = analyzeSplitFlash([
    { name: 'ipc:native-browser-shell:update.request', timeMs: 1, activeTabId: 1, tabIds: [1,2], layout, hidden: false },
    { name: 'setBrowserTabViewports.reply', timeMs: 2, windowId: 1, batch: [], accepted: false },
    { name: 'ipc:native-browser-shell:update.request', timeMs: 3, activeTabId: null, tabIds: [], layout: { slots: [] }, hidden: false },
    { name: 'setBrowserTabViewports.reply', timeMs: 4, windowId: 1, batch: [], accepted: true, nativeTabs: [] },
  ])
  assert.deepEqual(result.incoherentStates, [])
  assert.deepEqual(result.liveViewportReleases, [])
})
