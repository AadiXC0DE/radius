import test from 'node:test'
import assert from 'node:assert/strict'

import {
  livePageSnapshot,
  nextStickyPageSnapshot,
  stickySnapshotForTab,
  type StickyPageSnapshot,
} from '../../src/renderer/features/chat/input/browser-shell-page-attachment-state.ts'

test('livePageSnapshot maps a tab candidate into a sticky snapshot shape', () => {
  assert.deepEqual(
    livePageSnapshot({
      tabId: 7,
      url: 'https://example.com/path',
      title: 'Example',
      favicons: ['https://example.com/favicon.ico'],
    }),
    {
      tabId: 7,
      url: 'https://example.com/path',
      title: 'Example',
      favicon: 'https://example.com/favicon.ico',
    },
  )
})

test('livePageSnapshot tolerates missing url/title/favicon fields', () => {
  assert.deepEqual(
    livePageSnapshot({
      tabId: 1,
    }),
    { tabId: 1, url: '', title: '', favicon: undefined },
  )
})

test('stickySnapshotForTab returns null when the tab id changes', () => {
  const sticky: StickyPageSnapshot = {
    tabId: 5,
    url: 'https://a',
    title: 'A',
    favicon: 'https://a/icon',
  }
  assert.equal(stickySnapshotForTab(sticky, 5), sticky)
  assert.equal(stickySnapshotForTab(sticky, 6), null)
  assert.equal(stickySnapshotForTab(sticky, null), null)
  assert.equal(stickySnapshotForTab(null, 5), null)
})

test('nextStickyPageSnapshot rule 1: first snapshot waits for both title and favicon', () => {
  assert.equal(
    nextStickyPageSnapshot(null, { tabId: 1, url: 'https://a', title: '', favicons: ['icon'] }),
    null,
    'no commit when title is empty',
  )
  assert.equal(
    nextStickyPageSnapshot(null, { tabId: 1, url: 'https://a', title: 'A', favicons: [] }),
    null,
    'no commit when favicon is missing',
  )
  assert.deepEqual(
    nextStickyPageSnapshot(null, {
      tabId: 1,
      url: 'https://a',
      title: 'A',
      favicons: ['icon'],
    }),
    { tabId: 1, url: 'https://a', title: 'A', favicon: 'icon' },
  )
})

test('nextStickyPageSnapshot rule 2: same-URL refinement preserves known-good favicon', () => {
  const prev: StickyPageSnapshot = {
    tabId: 1,
    url: 'https://a',
    title: 'A',
    favicon: 'icon-a',
  }
  // Empty favicons array shouldn't overwrite known-good favicon.
  assert.equal(
    nextStickyPageSnapshot(prev, { tabId: 1, url: 'https://a', title: 'A', favicons: [] }),
    prev,
    'identical content returns the same prev reference',
  )
  // Title refinement: same favicon, new title.
  assert.deepEqual(
    nextStickyPageSnapshot(prev, {
      tabId: 1,
      url: 'https://a',
      title: 'A2',
      favicons: [],
    }),
    { tabId: 1, url: 'https://a', title: 'A2', favicon: 'icon-a' },
  )
  // New favicon arrives, no title change.
  assert.deepEqual(
    nextStickyPageSnapshot(prev, {
      tabId: 1,
      url: 'https://a',
      title: '',
      favicons: ['icon-a2'],
    }),
    { tabId: 1, url: 'https://a', title: 'A', favicon: 'icon-a2' },
  )
})

test('nextStickyPageSnapshot rule 3: cross-URL only commits with new title and favicon', () => {
  const prev: StickyPageSnapshot = {
    tabId: 1,
    url: 'https://a',
    title: 'A',
    favicon: 'icon-a',
  }
  // No title yet for new URL — keep prev rendering.
  assert.equal(
    nextStickyPageSnapshot(prev, {
      tabId: 1,
      url: 'https://b',
      title: '',
      favicons: ['icon-b'],
    }),
    prev,
  )
  // No favicon yet for new URL — keep prev rendering.
  assert.equal(
    nextStickyPageSnapshot(prev, {
      tabId: 1,
      url: 'https://b',
      title: 'B',
      favicons: [],
    }),
    prev,
  )
  // Same title as prev (likely stale) — keep prev rendering.
  assert.equal(
    nextStickyPageSnapshot(prev, {
      tabId: 1,
      url: 'https://b',
      title: 'A',
      favicons: ['icon-b'],
    }),
    prev,
  )
  // Both fresh — commit new snapshot.
  assert.deepEqual(
    nextStickyPageSnapshot(prev, {
      tabId: 1,
      url: 'https://b',
      title: 'B',
      favicons: ['icon-b'],
    }),
    { tabId: 1, url: 'https://b', title: 'B', favicon: 'icon-b' },
  )
})

test('nextStickyPageSnapshot trims whitespace-only titles to empty', () => {
  assert.equal(
    nextStickyPageSnapshot(null, {
      tabId: 1,
      url: 'https://a',
      title: '   ',
      favicons: ['icon'],
    }),
    null,
    'whitespace title should not commit a first snapshot',
  )
})
