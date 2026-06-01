import test from 'node:test'
import assert from 'node:assert/strict'

import { buildBrowserWindowOptions } from '../../src/main/windows/browser-window-options.ts'

test('buildWindowOptions supports hidden prewarmed tear-out windows', () => {
  const options = buildBrowserWindowOptions({
    x: 120,
    y: 240,
    width: 1400,
    height: 900,
  }, '/tmp/preload.js', false)

  assert.equal(options.show, false)
  assert.equal(options.paintWhenInitiallyHidden, true)
  assert.equal(options.x, 120)
  assert.equal(options.y, 240)
  assert.equal(options.width, 1400)
  assert.equal(options.height, 900)
})

test('buildWindowOptions still defaults to visible windows', () => {
  const options = buildBrowserWindowOptions(undefined, '/tmp/preload.js', true)

  assert.equal(options.show, true)
  assert.equal(options.paintWhenInitiallyHidden, true)
  assert.equal(options.width, 1280)
  assert.equal(options.height, 840)
  assert.equal(options.webPreferences?.preload, '/tmp/preload.js')
})
