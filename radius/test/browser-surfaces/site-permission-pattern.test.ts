import assert from 'node:assert/strict'
import test from 'node:test'
import { sitePatternFromOrigin } from '../../src/renderer/features/permissions/site-permission-pattern.ts'

// Includes the ten upstream76992c1a examples, plus canonicalization/opaque
// controls. This checks the migration adapter's pattern, not engine grants.
for (const [origin, expected] of [
  ['http://127.0.0.1:18779', 'http://127.0.0.1:18779'],
  ['https://192.0.2.1', 'https://192.0.2.1'],
  ['http://127.1:18779/path', 'http://127.0.0.1:18779'],
  ['http://[::1]:18779', 'http://[::1]:18779'],
  ['https://[2001:db8::1]/path', 'https://[2001:db8::1]'],
  ['https://example.test:8443/path', '[*.]example.test'],
  ['https://sub.example.test', '[*.]sub.example.test'],
  ['http://localhost:18779', '[*.]localhost'],
  ['file:///tmp/fixture.html', 'file:///tmp/fixture.html'],
  ['not a URL', 'not a URL'],
  ['http://0x7f000001:18779/path', 'http://127.0.0.1:18779'],
  ['http://2130706433:18779/path', 'http://127.0.0.1:18779'],
  ['http://0177.0.0.1:18779/path', 'http://127.0.0.1:18779'],
  ['http://127.0.0.1:80/path', 'http://127.0.0.1'],
  ['https://[0:0:0:0:0:0:0:1]:443/path', 'https://[::1]'],
  ['https://EXAMPLE.test.:443/path', '[*.]example.test.'],
  ['https://bücher.example/path', '[*.]xn--bcher-kva.example'],
  ['data:text/plain,owned', 'data:text/plain,owned'],
]) {
  test(`permission content-setting pattern: ${origin}`, () => {
    assert.equal(sitePatternFromOrigin(origin), expected)
  })
}
