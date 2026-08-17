import test from 'node:test'
import assert from 'node:assert/strict'

import { buildBrowserUserAgent } from '../../src/main/lib/browser-user-agent.ts'

test('buildBrowserUserAgent removes the Electron product token', () => {
  const chromeLike = buildBrowserUserAgent(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Electron/42.0.0',
  )

  assert.equal(chromeLike.includes('Electron/'), false)
  assert.match(chromeLike, /Chrome\/142\.0\.0\.0/)
  assert.match(chromeLike, /Safari\/537\.36$/)
})

test('buildBrowserUserAgent removes Radius product tokens from browser requests', () => {
  const chromeLike = buildBrowserUserAgent(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Radius/0.1.17 Chrome/146.0.7650.0 Safari/537.36 Electron/42.0.0',
  )

  assert.equal(chromeLike.includes('Radius/'), false)
  assert.equal(chromeLike.includes('Electron/'), false)
  assert.equal(
    chromeLike,
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.7650.0 Safari/537.36',
  )
})

test('buildBrowserUserAgent still removes legacy Sol product tokens', () => {
  assert.equal(
    buildBrowserUserAgent('Chrome/142.0 Sol/0.1.63 Safari/537.36'),
    'Chrome/142.0 Safari/537.36',
  )
})

test('buildBrowserUserAgent preserves non-Electron browser identity', () => {
  const userAgent =
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'

  assert.equal(buildBrowserUserAgent(userAgent), userAgent)
})

test('buildBrowserUserAgent removes Electron tokens anywhere in the product list', () => {
  assert.equal(
    buildBrowserUserAgent('Chrome/142.0 Radius/0.1.17 Electron/42.0.18 Safari/537.36 Electron/43.0.0'),
    'Chrome/142.0 Safari/537.36',
  )
})
