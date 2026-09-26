import assert from 'node:assert/strict'
import test from 'node:test'

import { resolvePrintPreviewOwnerTabId } from '../../src/main/features/print/print-preview-owner.ts'

test('print preview owner prefers the exact opener over the active fallback', () => {
  assert.equal(resolvePrintPreviewOwnerTabId({
    openerTabId: 2,
    previewBrowserTabId: 9,
    previewWebContentsId: 90,
    tabs: [
      { id: 1, webContentsId: 10, active: true, url: 'https://active.test/' },
      { id: 2, webContentsId: 20, url: 'https://opener.test/' },
      { id: 9, webContentsId: 90, active: true, url: 'chrome://print/' },
    ],
  }), 2)
})

test('print preview owner falls back to an eligible active tab then first live tab', () => {
  const selection = {
    openerTabId: 99,
    previewBrowserTabId: 9,
    previewWebContentsId: 90,
    tabs: [
      { id: 1, webContentsId: 10, url: 'https://first.test/' },
      { id: 2, webContentsId: 20, active: true, url: 'https://active.test/' },
      { id: 9, webContentsId: 90, active: true, url: 'chrome://print/' },
    ],
  }
  assert.equal(resolvePrintPreviewOwnerTabId(selection), 2)
  assert.equal(resolvePrintPreviewOwnerTabId({
    ...selection,
    tabs: selection.tabs.map((tab) => ({ ...tab, active: false })),
  }), 1)
})

test('print preview owner excludes destroyed and print-preview candidates', () => {
  assert.equal(resolvePrintPreviewOwnerTabId({
    previewBrowserTabId: 9,
    previewWebContentsId: 90,
    tabs: [
      { id: 1, webContentsId: 10, active: true, destroyed: true, url: 'https://stale.test/' },
      { id: 2, webContentsId: 20, url: 'chrome://print/' },
      { id: 9, webContentsId: 90, url: 'https://incorrect-preview-url.test/' },
    ],
  }), undefined)
})
