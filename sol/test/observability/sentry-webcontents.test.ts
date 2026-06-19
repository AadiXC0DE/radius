import test from 'node:test'
import assert from 'node:assert/strict'

import {
  describeWebContentsForSentry,
  isSolOwnedWebContents,
  type SolWebContentsLike,
} from '../../src/main/lib/observability/sentry-webcontents.ts'

function webContents(input: { type?: string; url?: string }): SolWebContentsLike {
  return {
    getType: () => input.type ?? '',
    getURL: () => input.url ?? '',
  }
}

test('isSolOwnedWebContents allows known Sol host chrome windows', () => {
  assert.equal(isSolOwnedWebContents(webContents({ type: 'window' }), { ownedHostWindow: true }), true)
  assert.equal(isSolOwnedWebContents(webContents({}), { ownedHostWindow: true }), true)
})

test('isSolOwnedWebContents rejects non-window host-owned surfaces', () => {
  assert.equal(isSolOwnedWebContents(webContents({ type: 'webview' }), { ownedHostWindow: true }), false)
  assert.equal(isSolOwnedWebContents(webContents({ type: 'browserView' }), { ownedHostWindow: true }), false)
})

test('isSolOwnedWebContents allows sol internal pages and excludes arbitrary guest content', () => {
  assert.equal(isSolOwnedWebContents(webContents({ url: 'sol://newtab/' })), true)
  assert.equal(isSolOwnedWebContents(webContents({ url: 'sol://downloads/index.html' })), true)
  assert.equal(isSolOwnedWebContents(webContents({ url: 'browser-shell://newtab/' })), true)
  assert.equal(isSolOwnedWebContents(webContents({ url: 'https://example.com/' })), false)
  assert.equal(isSolOwnedWebContents(webContents({ url: 'http://localhost:3000/' })), false)
  assert.equal(isSolOwnedWebContents(webContents({ url: 'chrome://settings/' })), false)
})

test('describeWebContentsForSentry safely snapshots type and url', () => {
  assert.deepEqual(describeWebContentsForSentry(webContents({ type: 'window', url: 'sol://newtab/' })), {
    type: 'window',
    url: 'sol://newtab/',
  })

  assert.deepEqual(
    describeWebContentsForSentry({
      getType: () => {
        throw new Error('destroyed')
      },
      getURL: () => {
        throw new Error('destroyed')
      },
    }),
    {
      type: null,
      url: null,
    },
  )
})
