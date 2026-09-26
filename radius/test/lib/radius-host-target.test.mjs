import assert from 'node:assert/strict'
import test from 'node:test'
import { isRadiusHostTarget } from './radius-host-target.mjs'

test('selects the exact prebuilt host document, not its chat guest or another checkout', () => {
  const options = { vitePort: 5180, prebuiltAppDir: '/test/Radius build/radius' }
  const target = (url, type = 'page') => ({ type, url })
  assert.equal(isRadiusHostTarget(target('file:///test/Radius%20build/radius/out/renderer/index.html'), options), true)
  for (const url of ['radius://chat/', 'http://localhost:5180',
    'file:///another/radius/out/renderer/index.html', 'file:///test/Radius%20build/radius/out/renderer/other.html', 'invalid']) {
    assert.equal(isRadiusHostTarget(target(url), options), false)
  }
  assert.equal(isRadiusHostTarget(target('file:///test/Radius%20build/radius/out/renderer/index.html', 'worker'), options), false)
})

test('selects the exact loopback Vite origin for development launches', () => {
  const options = { vitePort: 5180 }
  for (const host of ['localhost', '127.0.0.1']) {
    assert.equal(isRadiusHostTarget({ type: 'page', url: `http://${host}:5180/` }, options), true)
  }
  for (const url of ['http://localhost:5181/', 'https://example.test/?http://localhost:5180',
    'http://localhost.example.test:5180/', 'radius://chat/']) {
    assert.equal(isRadiusHostTarget({ type: 'page', url }, options), false)
  }
})
