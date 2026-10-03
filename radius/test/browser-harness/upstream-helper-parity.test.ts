import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import http from 'node:http'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import * as query from '../../src/main/features/browser-harness/user-runtime/facades/query.ts'
import * as radiuswright from '../../src/main/features/browser-harness/user-runtime/facades/radiuswright.ts'
import * as rpc from '../../src/main/lib/browser-use/rpc.ts'
import { parseBrowserRunInput, parseBrowserSearchPageInput } from '../../src/main/features/browser-harness/operations/browser-harness-inputs.ts'

test('query normalization accepts both local and VM-created regular expressions', () => {
  for (const pattern of [/wind|radar/i, runInNewContext('/wind|radar/i')]) {
    const parsed = parseBrowserSearchPageInput(query.normalizeQueryInput(pattern, { maxResults: 50 }))
    assert.equal(parsed.pattern, 'wind|radar')
    assert.equal(parsed.regex, true)
    assert.equal(parsed.caseSensitive, false)
    assert.equal(parsed.maxResults, 50)
  }
  assert.equal(parseBrowserSearchPageInput(query.normalizeQueryInput(/Large/)).caseSensitive, true)
})

test('query normalization preserves object input and rejects spoofed regex objects', () => {
  const input = { pattern: 'baggage', regex: true }
  assert.equal(query.normalizeQueryInput(input), input)
  assert.equal(parseBrowserSearchPageInput(query.normalizeQueryInput('economy', { maxResults: 5 })).maxResults, 5)
  const spoofed = { [Symbol.toStringTag]: 'RegExp', source: 'injected', flags: 'i' }
  assert.equal(query.normalizeQueryInput(spoofed), spoofed)
  assert.throws(() => parseBrowserSearchPageInput(query.normalizeQueryInput(spoofed)), /non-empty pattern/)
})

test('result-list helpers preserve descriptor and array identity without pretending to be locators', async () => {
  const first = { node_id: 'node-a' }, last = { node_id: 'node-b' }
  const original = [first, last]
  const list = radiuswright.withLocatorVerbs(original)
  assert.equal(list, original)
  assert.equal(await list.count(), 2)
  assert.equal(await list.all(), original)
  assert.equal(list.first(), first)
  assert.equal(list.last(), last)
  assert.equal(list.nth(1), last)
  assert.equal(list.nth(2), undefined)
  assert.equal(JSON.stringify(list), '[{"node_id":"node-a"},{"node_id":"node-b"}]')
  assert.equal(radiuswright.withLocatorVerbs([]).first(), undefined)
})

test('RPC budget agrees with the actual cell parser across valid and invalid timeouts', () => {
  for (const timeoutMs of [undefined, -1, 0, 999, 1000, 1500.5, 30000, 1e9, NaN, Infinity, '9000']) {
    const input = { code: '1', timeoutMs }
    assert.equal(rpc.browserRunRpcTimeoutMs(input), parseBrowserRunInput(input).timeoutMs + 15000)
  }
  assert.equal(rpc.browserRunRpcTimeoutMs(null), 45000)
})

test('RPC transport uses the cell budget while preserving other method defaults', async (t) => {
  const observed: number[] = []
  const request = (options: http.RequestOptions, respond: (response: http.IncomingMessage) => void) => {
    observed.push(Number(options.timeout))
    const req = new EventEmitter() as EventEmitter & { end(body: string): void; destroy(error: Error): void }
    req.destroy = error => { req.emit('error', error) }
    req.end = body => {
      assert.equal(JSON.parse(body).jsonrpc, '2.0')
      const response = new EventEmitter() as EventEmitter & { statusCode: number; setEncoding(encoding: string): void }
      response.statusCode = 200
      response.setEncoding = () => {}
      respond(response as unknown as http.IncomingMessage)
      response.emit('data', '{"result":{"ok":true}}')
      response.emit('end')
    }
    return req as unknown as http.ClientRequest
  }
  t.mock.method(http, 'request', request as typeof http.request)
  const endpoint = { url: 'http://127.0.0.1:1/owned-test', token: 'owned-test-token' }
  await rpc.browserHarnessRpcRequest(endpoint, 'browser_run', {}, null)
  await rpc.browserHarnessRpcRequest(endpoint, 'browser_run', { timeoutMs: 2000 }, null)
  await rpc.browserHarnessRpcRequest(endpoint, 'browser_observe', {}, null)
  await rpc.browserHarnessRpcRequest(endpoint, 'figma_copy_svg', {}, null)
  assert.deepEqual(observed, [45000, 17000, 35000, 120000])
})
