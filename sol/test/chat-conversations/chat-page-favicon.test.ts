import assert from 'node:assert/strict'
import test from 'node:test'

import {
  SOL_INTERNAL_PAGE_FAVICON_DATA_URI,
  TERMINAL_PAGE_FAVICON_DATA_URI,
  getBrowserTabFaviconsForUrl,
} from '../../src/renderer/features/tabs/lib/chat-page-favicon.ts'

test('browser-shell internal page URLs use the Sol logomark favicon', () => {
  for (const url of [
    'browser-shell://newtab/',
    'browser-shell://downloads/',
    'browser-shell://chat/?id=chat-1',
  ]) {
    assert.deepEqual(
      getBrowserTabFaviconsForUrl(
        url,
        ['data:image/png;base64,generic'],
        null,
      ),
      [SOL_INTERNAL_PAGE_FAVICON_DATA_URI],
    )
  }

  assert.match(SOL_INTERNAL_PAGE_FAVICON_DATA_URI, /^data:image\/svg\+xml/)
  assert.match(
    decodeURIComponent(SOL_INTERNAL_PAGE_FAVICON_DATA_URI.split(',')[1] ?? ''),
    /viewBox="0 0 313 292"/,
  )
})

test('chat status metadata does not replace the internal-page logomark favicon', () => {
  assert.deepEqual(
    getBrowserTabFaviconsForUrl(
      'browser-shell://chat/?id=chat-1',
      ['data:image/png;base64,generic'],
      null,
      'streaming',
    ),
    [SOL_INTERNAL_PAGE_FAVICON_DATA_URI],
  )
  assert.deepEqual(
    getBrowserTabFaviconsForUrl(
      'browser-shell://chat/?id=chat-1',
      ['data:image/png;base64,generic'],
      null,
      'done',
      '#7DAFEF',
    ),
    [SOL_INTERNAL_PAGE_FAVICON_DATA_URI],
  )
})

test('terminal page metadata can override the internal-page favicon with the terminal icon', () => {
  assert.deepEqual(
    getBrowserTabFaviconsForUrl(
      'browser-shell://terminal/',
      ['data:image/png;base64,generic'],
      null,
      null,
      null,
      TERMINAL_PAGE_FAVICON_DATA_URI,
    ),
    [TERMINAL_PAGE_FAVICON_DATA_URI],
  )
  assert.match(
    decodeURIComponent(TERMINAL_PAGE_FAVICON_DATA_URI.split(',')[1] ?? ''),
    /<path d="m7 11 2-2-2-2"\/><path d="M11 13h4"\/><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/,
  )
})

test('non-internal page URLs keep web contents favicons', () => {
  assert.deepEqual(
    getBrowserTabFaviconsForUrl(
      'https://example.com',
      ['https://example.com/favicon.ico'],
      null,
    ),
    ['https://example.com/favicon.ico'],
  )
})

test('non-internal page URLs can fall back to a single favicon value', () => {
  assert.deepEqual(
    getBrowserTabFaviconsForUrl('about:blank', undefined, 'data:image/png;base64,fallback'),
    ['data:image/png;base64,fallback'],
  )
})
