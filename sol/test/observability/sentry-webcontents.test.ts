import test from 'node:test'
import assert from 'node:assert/strict'

import {
  describeWebContentsForSentry,
  isSolOwnedWebContents,
  type SolWebContentsLike,
} from '../../src/main/lib/observability/sentry-webcontents.ts'
import { buildSolCoreExtensionSurfaceUrl } from '../../src/shared/sol-core-surfaces'

function webContents(input: { type?: string; url?: string }): SolWebContentsLike {
  return {
    getType: () => input.type ?? '',
    getURL: () => input.url ?? '',
  }
}

test('isSolOwnedWebContents allows known Radius host chrome windows', () => {
  assert.equal(isSolOwnedWebContents(webContents({ type: 'window' }), { ownedHostWindow: true }), true)
  assert.equal(isSolOwnedWebContents(webContents({}), { ownedHostWindow: true }), true)
})

test('isSolOwnedWebContents rejects non-window host-owned surfaces', () => {
  assert.equal(isSolOwnedWebContents(webContents({ type: 'webview' }), { ownedHostWindow: true }), false)
  assert.equal(isSolOwnedWebContents(webContents({ type: 'browserView' }), { ownedHostWindow: true }), false)
})

test('isSolOwnedWebContents allows Radius Core surfaces and excludes arbitrary guest content', () => {
  const chatSurfaceUrl = buildSolCoreExtensionSurfaceUrl('chat')
  assert.ok(chatSurfaceUrl)
  assert.equal(isSolOwnedWebContents(webContents({ url: chatSurfaceUrl })), true)
  assert.equal(isSolOwnedWebContents(webContents({ url: 'radius://chat/' })), true)
  assert.equal(isSolOwnedWebContents(webContents({ url: 'browser-shell://chat/' })), true)
  assert.equal(isSolOwnedWebContents(webContents({ url: 'browser-shell://newtab/' })), true)
  assert.equal(isSolOwnedWebContents(webContents({ url: 'https://example.com/' })), false)
  assert.equal(isSolOwnedWebContents(webContents({ url: 'http://localhost:3000/' })), false)
  assert.equal(isSolOwnedWebContents(webContents({ url: 'chrome://settings/' })), false)
})

test('describeWebContentsForSentry safely snapshots type and url', () => {
  assert.deepEqual(describeWebContentsForSentry(webContents({ type: 'window', url: 'radius://newtab/' })), {
    type: 'window',
    url: 'radius://newtab/',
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
