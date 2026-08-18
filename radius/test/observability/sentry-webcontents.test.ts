import test from 'node:test'
import assert from 'node:assert/strict'

import {
  describeWebContentsForSentry,
  isRadiusOwnedWebContents,
  type RadiusWebContentsLike,
} from '../../src/main/lib/observability/sentry-webcontents.ts'
import { buildRadiusCoreExtensionSurfaceUrl } from '../../src/shared/radius-core-surfaces'

function webContents(input: { type?: string; url?: string }): RadiusWebContentsLike {
  return {
    getType: () => input.type ?? '',
    getURL: () => input.url ?? '',
  }
}

test('isRadiusOwnedWebContents allows known Radius host chrome windows', () => {
  assert.equal(isRadiusOwnedWebContents(webContents({ type: 'window' }), { ownedHostWindow: true }), true)
  assert.equal(isRadiusOwnedWebContents(webContents({}), { ownedHostWindow: true }), true)
})

test('isRadiusOwnedWebContents rejects non-window host-owned surfaces', () => {
  assert.equal(isRadiusOwnedWebContents(webContents({ type: 'webview' }), { ownedHostWindow: true }), false)
  assert.equal(isRadiusOwnedWebContents(webContents({ type: 'browserView' }), { ownedHostWindow: true }), false)
})

test('isRadiusOwnedWebContents allows Radius Core surfaces and excludes arbitrary guest content', () => {
  const chatSurfaceUrl = buildRadiusCoreExtensionSurfaceUrl('chat')
  assert.ok(chatSurfaceUrl)
  assert.equal(isRadiusOwnedWebContents(webContents({ url: chatSurfaceUrl })), true)
  assert.equal(isRadiusOwnedWebContents(webContents({ url: 'radius://chat/' })), true)
  assert.equal(isRadiusOwnedWebContents(webContents({ url: 'radius://chat/' })), true)
  assert.equal(isRadiusOwnedWebContents(webContents({ url: 'radius://chat/' })), true)
  assert.equal(isRadiusOwnedWebContents(webContents({ url: 'https://example.com/' })), false)
  assert.equal(isRadiusOwnedWebContents(webContents({ url: 'http://localhost:3000/' })), false)
  assert.equal(isRadiusOwnedWebContents(webContents({ url: 'chrome://settings/' })), false)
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
