import test from 'node:test'
import assert from 'node:assert/strict'

import {
  NetworkBuffer,
  isCredentialEndpoint,
  isDataResponse,
  jsonShape,
  parseJsonBody,
  redactCredentialFields,
} from '../../src/main/features/browser-harness/page-session/network-buffer.ts'

type Reply = { body?: string; base64Encoded?: boolean }

function makeBuffer(bodies: Record<string, Reply | (() => Promise<Reply>)> = {}) {
  const asked: string[] = []
  let now = 1_000
  const buffer = new NetworkBuffer({
    now: () => now,
    fetchBody: async (requestId, sessionId) => {
      asked.push(`${sessionId}:${requestId}`)
      const reply = bodies[requestId]
      return typeof reply === 'function' ? reply() : reply ?? {}
    },
  })
  const respond = (requestId: string, url: string, options: { type?: string; mimeType?: string; status?: number; method?: string; sessionId?: string; encodedDataLength?: number } = {}) => {
    const sessionId = options.sessionId ?? ''
    buffer.handleEvent('Network.requestWillBeSent', { requestId, type: options.type ?? 'Fetch', request: { url, method: options.method ?? 'GET' } }, sessionId)
    buffer.handleEvent('Network.responseReceived', { requestId, type: options.type ?? 'Fetch', response: { url, status: options.status ?? 200, mimeType: options.mimeType ?? 'application/json' } }, sessionId)
    buffer.handleEvent('Network.loadingFinished', { requestId, encodedDataLength: options.encodedDataLength ?? 100 }, sessionId)
  }
  return { buffer, asked, respond, advance: (ms: number) => { now += ms } }
}

test('keeps the data a page fetched and nothing else', async () => {
  const results = JSON.stringify({ data: { results: [{ title: 'Kettle', price: 39 }, { title: 'Toaster', price: 25 }], total: 2 } })
  const { buffer, asked, respond, advance } = makeBuffer({
    search: { body: results },
    fragment: { body: '<li>Kettle</li>' },
    beacon: { body: '' },
    proto: { body: 'AAEC', base64Encoded: true },
  })
  respond('search', 'https://shop.test/api/search?q=kettle', { method: 'POST' })
  respond('fragment', 'https://shop.test/partials/list', { type: 'XHR', mimeType: 'text/html' })
  respond('beacon', 'https://stats.test/collect', { mimeType: 'text/plain' })
  respond('proto', 'https://shop.test/rpc', { mimeType: 'application/json' })
  respond('app', 'https://shop.test/app.js', { type: 'Script', mimeType: 'text/javascript' })
  respond('pixel', 'https://stats.test/p.gif', { type: 'Image', mimeType: 'image/gif' })
  respond('manifest', 'https://shop.test/site.webmanifest', { type: 'Manifest', mimeType: 'application/manifest+json' })
  respond('page', 'https://shop.test/', { type: 'Document', mimeType: 'text/html' })
  respond('ext', 'chrome-extension://abc/data.json')
  await buffer.settle(1_000)
  advance(250)

  // Scripts, images, manifests, documents and non-web schemes are never asked for.
  assert.deepEqual(asked, [':search', ':fragment', ':beacon', ':proto'])
  const rows = buffer.list()
  // Newest first; the empty beacon is dropped.
  assert.deepEqual(rows.map((row) => row.url), ['https://shop.test/rpc', 'https://shop.test/partials/list', 'https://shop.test/api/search?q=kettle'])
  assert.deepEqual(rows[2], {
    id: 1, method: 'POST', status: 200, type: 'Fetch', contentType: 'application/json', chars: results.length, ageMs: 250,
    url: 'https://shop.test/api/search?q=kettle', shape: '{data:{results:[2×{title,price}],total}}',
  })
  assert.equal(rows[0].body, 'binary')
  assert.equal(rows[1].shape, undefined)
  assert.deepEqual(parseJsonBody(buffer.body(1).text), JSON.parse(results))
  assert.throws(() => buffer.body(rows[0].id), /no readable body \(binary\)/)
  assert.throws(() => buffer.body(99), /No buffered response has id 99/)
})

test('finds a response by text in its body or URL and by URL pattern', async () => {
  const { buffer, respond } = makeBuffer({
    a: { body: JSON.stringify({ items: [{ name: 'Blue Kettle', sku: 'K-1' }] }) },
    b: { body: JSON.stringify({ user: { name: 'Sam' } }) },
  })
  respond('a', 'https://shop.test/api/catalog')
  respond('b', 'https://shop.test/api/me')
  await buffer.settle(1_000)

  const hit = buffer.list({ contains: 'blue kettle' })
  assert.equal(hit.length, 1)
  assert.equal(hit[0].url, 'https://shop.test/api/catalog')
  assert.match(hit[0].snippet ?? '', /"name":"Blue Kettle"/)
  assert.deepEqual(buffer.list({ contains: 'API/ME' }).map((row) => row.id), [2])
  assert.deepEqual(buffer.list({ urlPattern: 'api/(catalog|me)$' }).map((row) => row.id), [2, 1])
  // Not a valid regular expression: matched as a plain substring.
  assert.deepEqual(buffer.list({ urlPattern: 'catalog(' }).map((row) => row.id), [])
  assert.deepEqual(buffer.list({ urlPattern: '/api/me' }).map((row) => row.id), [2])
  assert.equal(buffer.body({ contains: 'sam' }).row.id, 2)
  assert.throws(() => buffer.body({ contains: 'nothing like this' }), /No buffered response matches/)
})

test('scopes to the current document and to the tab itself unless asked', async () => {
  const { buffer, respond } = makeBuffer({
    old: { body: '{"page":1}' },
    frame: { body: '{"ad":true}' },
    current: { body: '{"page":2}' },
  })
  respond('old', 'https://shop.test/api/list?page=1')
  await buffer.settle(1_000)
  buffer.markNavigation()
  respond('frame', 'https://ads.test/bid', { sessionId: 'oopif-1' })
  respond('current', 'https://shop.test/api/list?page=2')
  await buffer.settle(1_000)

  assert.deepEqual(buffer.list().map((row) => row.url), ['https://shop.test/api/list?page=2'])
  assert.deepEqual(buffer.list({ iframes: true }).map((row) => [row.url, row.iframe]), [
    ['https://shop.test/api/list?page=2', undefined],
    ['https://ads.test/bid', true],
  ])
  const all = buffer.list({ allPages: true })
  assert.deepEqual(all.map((row) => [row.id, row.previousPage]), [[3, undefined], [1, true]])
  // The copy was made when the response finished, so it outlives its document.
  assert.equal(buffer.body(1).text, '{"page":1}')
})

test('a redirect is recorded under the URL that answered', async () => {
  const { buffer } = makeBuffer({ r: { body: '{"ok":true}' } })
  buffer.handleEvent('Network.requestWillBeSent', { requestId: 'r', type: 'Fetch', request: { url: 'https://shop.test/old', method: 'GET' } })
  buffer.handleEvent('Network.requestWillBeSent', { requestId: 'r', type: 'Fetch', request: { url: 'https://shop.test/new', method: 'GET' }, redirectResponse: { status: 302 } })
  buffer.handleEvent('Network.responseReceived', { requestId: 'r', type: 'Fetch', response: { url: 'https://shop.test/new', status: 200, mimeType: 'application/json' } })
  buffer.handleEvent('Network.loadingFinished', { requestId: 'r', encodedDataLength: 11 })
  await buffer.settle(1_000)
  assert.deepEqual(buffer.list().map((row) => row.url), ['https://shop.test/new'])
})

test('never copies sign-in bodies and blanks credential fields elsewhere', async () => {
  const { buffer, asked, respond } = makeBuffer({
    profile: { body: '{"name":"Sam","access_token":"abc.def","nested":{"refreshToken":"r-1","nextPageToken":"p2"}}' },
  })
  respond('login', 'https://shop.test/api/oauth/token', { method: 'POST' })
  respond('profile', 'https://shop.test/api/profile')
  await buffer.settle(1_000)

  assert.deepEqual(asked, [':profile'])
  assert.equal(buffer.list({ urlPattern: 'oauth' })[0].body, 'withheld')
  assert.deepEqual(parseJsonBody(buffer.body({ urlPattern: 'profile' }).text), {
    name: 'Sam', access_token: '[redacted]', nested: { refreshToken: '[redacted]', nextPageToken: 'p2' },
  })
  assert.equal(isCredentialEndpoint('https://a.test/v1/login'), true)
  assert.equal(isCredentialEndpoint('https://a.test/api/sessions/2026/talks'), false)
  assert.equal(isCredentialEndpoint('https://a.test/tokens-of-appreciation'), false)
  assert.equal(redactCredentialFields('{"password" : "p\\"q","title":"password"}'), '{"password" : "[redacted]","title":"password"}')
})

test('stays inside its budgets', async () => {
  const big = 'x'.repeat(1_600_000)
  const bodies: Record<string, Reply> = { huge: { body: JSON.stringify({ blob: big }) } }
  for (let index = 0; index < 12; index++) bodies[`m${index}`] = { body: JSON.stringify({ index, pad: 'y'.repeat(1_200_000) }) }
  const { buffer, asked, respond } = makeBuffer(bodies)

  respond('toobig', 'https://shop.test/api/export', { encodedDataLength: 7 * 1024 * 1024 })
  respond('huge', 'https://shop.test/api/huge')
  await buffer.settle(1_000)
  assert.equal(asked.includes(':toobig'), false)
  const [huge, tooBig] = buffer.list()
  assert.equal(tooBig.body, 'too-large')
  assert.equal(huge.truncated, true)
  assert.equal(huge.chars, JSON.stringify({ blob: big }).length)
  assert.equal(buffer.body(huge.id).text.length, 1_500_000)
  assert.equal(huge.shape, undefined)

  for (let index = 0; index < 12; index++) respond(`m${index}`, `https://shop.test/api/m/${index}`)
  await buffer.settle(1_000)
  const rows = buffer.list({ max: 100 })
  // 1.5 MB + twelve bodies just over 1.2 MB against a 12 MB budget: the four oldest go.
  assert.deepEqual(rows.filter((row) => row.body === 'evicted').map((row) => row.url), ['https://shop.test/api/m/2', 'https://shop.test/api/m/1', 'https://shop.test/api/m/0', 'https://shop.test/api/huge'])
  assert.equal((parseJsonBody(buffer.body({ urlPattern: '/m/11$' }).text) as { index: number }).index, 11)

  for (let index = 0; index < 320; index++) respond(`n${index}`, `https://shop.test/api/n/${index}`)
  assert.equal(buffer.list({ max: 1_000 }).length, 100)
  assert.equal(buffer.list({ urlPattern: '/api/(m|huge|export)', max: 100 }).length, 0)
})

test('announces each JSON response of the page once, largest first', async () => {
  const { buffer, respond } = makeBuffer({
    small: { body: '{"ok":true}' },
    list: { body: JSON.stringify({ rows: Array.from({ length: 60 }, (_, index) => ({ id: index, name: `Item ${index}`, price: index * 3 })) }) },
    detail: { body: JSON.stringify({ description: 'd'.repeat(9_000) }) },
    html: { body: `<div>${'h'.repeat(9_000)}</div>` },
    frame: { body: JSON.stringify({ bids: 'b'.repeat(9_000) }) },
    failed: { body: JSON.stringify({ error: 'e'.repeat(9_000) }) },
    later: { body: JSON.stringify({ more: 'm'.repeat(3_000) }) },
  })
  respond('small', 'https://shop.test/api/ping')
  respond('list', 'https://shop.test/api/list')
  respond('detail', 'https://shop.test/api/detail')
  respond('html', 'https://shop.test/partials/list', { type: 'XHR', mimeType: 'text/html' })
  respond('frame', 'https://ads.test/bid', { sessionId: 'oopif-1' })
  respond('failed', 'https://shop.test/api/broken', { status: 500 })
  await buffer.settle(1_000)

  const first = buffer.takeUnannounced()
  assert.equal(first.count, 2)
  assert.deepEqual(first.largest.map((row) => row.url), ['https://shop.test/api/detail', 'https://shop.test/api/list'])
  assert.equal(first.largest[1].shape, '{rows:[60×{id,name,price}]}')
  assert.deepEqual(buffer.takeUnannounced(), { count: 0, largest: [] })

  respond('later', 'https://shop.test/api/more')
  await buffer.settle(1_000)
  assert.deepEqual(buffer.takeUnannounced().largest.map((row) => row.url), ['https://shop.test/api/more'])
})

test('a response still loading when a cell ends is announced by a later one', async () => {
  const big = JSON.stringify({ rows: 'r'.repeat(5_000) })
  let release: (reply: Reply) => void = () => undefined
  const { buffer, respond } = makeBuffer({
    slow: () => new Promise<Reply>((resolve) => { release = resolve }),
    downloading: { body: big },
    quick: { body: big },
  })
  // Answered, body still downloading: no loadingFinished yet.
  buffer.handleEvent('Network.requestWillBeSent', { requestId: 'downloading', type: 'Fetch', request: { url: 'https://shop.test/api/downloading', method: 'GET' } })
  buffer.handleEvent('Network.responseReceived', { requestId: 'downloading', type: 'Fetch', response: { url: 'https://shop.test/api/downloading', status: 200, mimeType: 'application/json' } })
  // Finished, body still being copied out of the renderer.
  respond('slow', 'https://shop.test/api/slow')
  respond('quick', 'https://shop.test/api/quick')
  await buffer.settle(20)

  assert.deepEqual(buffer.takeUnannounced().largest.map((row) => row.url), ['https://shop.test/api/quick'])
  release({ body: big })
  buffer.handleEvent('Network.loadingFinished', { requestId: 'downloading', encodedDataLength: big.length })
  await buffer.settle(1_000)
  assert.deepEqual(buffer.takeUnannounced().largest.map((row) => row.url).sort(), ['https://shop.test/api/downloading', 'https://shop.test/api/slow'])
  assert.deepEqual(buffer.takeUnannounced(), { count: 0, largest: [] })
})

test('a response whose body arrives after a clear is not resurrected', async () => {
  let release: (reply: Reply) => void = () => undefined
  const { buffer, respond } = makeBuffer({ slow: () => new Promise<Reply>((resolve) => { release = resolve }) })
  respond('slow', 'https://shop.test/api/slow')
  assert.equal(buffer.list()[0].body, 'pending')
  buffer.clear()
  release({ body: '{"late":true}' })
  await buffer.settle(1_000)
  assert.deepEqual(buffer.list({ allPages: true }), [])
})

test('a failed load leaves no row', () => {
  const { buffer } = makeBuffer()
  buffer.handleEvent('Network.requestWillBeSent', { requestId: 'f', type: 'Fetch', request: { url: 'https://shop.test/api/x', method: 'GET' } })
  buffer.handleEvent('Network.responseReceived', { requestId: 'f', type: 'Fetch', response: { url: 'https://shop.test/api/x', status: 200, mimeType: 'application/json' } })
  buffer.handleEvent('Network.loadingFailed', { requestId: 'f', errorText: 'net::ERR_ABORTED' })
  assert.deepEqual(buffer.list(), [])
})

test('classifies data responses, outlines JSON and strips anti-hijacking prefixes', () => {
  assert.equal(isDataResponse('XHR', 'application/json'), true)
  assert.equal(isDataResponse('Fetch', 'application/graphql-response+json'), true)
  assert.equal(isDataResponse('Fetch', 'text/plain'), true)
  assert.equal(isDataResponse('Other', 'application/json'), true)
  assert.equal(isDataResponse('Document', 'text/html'), false)
  assert.equal(isDataResponse('Fetch', 'image/png'), false)
  assert.equal(isDataResponse('Fetch', 'image/svg+xml'), false)
  assert.equal(isDataResponse('XHR', 'application/atom+xml'), true)
  assert.equal(isDataResponse('Fetch', 'text/javascript'), false)
  assert.equal(isDataResponse('Script', 'application/json'), false)
  assert.equal(isDataResponse('Ping', 'application/json'), false)

  assert.equal(jsonShape([]), '[]')
  assert.equal(jsonShape({ a: 1, b: 'x', c: null, d: [1, 2, 3], e: { f: true } }), '{a,b,c,d:[3×number],e:{f}}')
  assert.equal(jsonShape({ a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }), '{a:{b:{c:{d:{e:{1 keys}}}}}}')
  assert.equal(jsonShape(Object.fromEntries(Array.from({ length: 15 }, (_, index) => [`k${index}`, index]))), '{k0,k1,k2,k3,k4,k5,k6,k7,k8,k9,k10,k11,+3}')
  assert.equal(jsonShape({ long: 'x' }, 5), '{lon…')

  assert.deepEqual(parseJsonBody(")]}'\n{\"a\":1}"), { a: 1 })
  assert.deepEqual(parseJsonBody('for(;;);{"a":1}'), { a: 1 })
  assert.deepEqual(parseJsonBody('while(1);[1]'), [1])
})
