import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'

import {
  RADIUS_BROWSER_NETWORK_BUFFER_ENV,
  getBrowserPageSession,
  releaseBrowserPageSession,
} from '../../src/main/features/browser-harness/page-session/index.ts'
import { BROWSER_RUN_TAB_CAPABILITIES, browserRunTabCapabilities } from '../../src/main/features/browser-harness/user-runtime/capabilities.ts'
import { createNetworkFacade } from '../../src/main/features/browser-harness/user-runtime/facades/network.ts'
import { describeNewPageData } from '../../src/main/features/browser-harness/user-runtime/page-data-notice.ts'

type Command = { method: string; params: Record<string, unknown>; sessionId?: string }

class FakeDebugger extends EventEmitter {
  attached = false
  commands: Command[] = []
  bodies = new Map<string, string>()

  isAttached(): boolean { return this.attached }
  attach(): void { this.attached = true }
  detach(): void { this.attached = false }

  async sendCommand(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    this.commands.push({ method, params, sessionId })
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: sessionId ? 'child-frame' : 'main-frame' } } }
    if (method === 'Network.getResponseBody') {
      const body = this.bodies.get(`${sessionId ?? ''}:${String(params.requestId)}`)
      if (body === undefined) throw new Error('No resource with given identifier found')
      return { body, base64Encoded: false }
    }
    return {}
  }

  respond(requestId: string, url: string, body: string, sessionId = ''): void {
    this.bodies.set(`${sessionId}:${requestId}`, body)
    this.emit('message', {}, 'Network.requestWillBeSent', { requestId, type: 'Fetch', request: { url, method: 'GET' } }, sessionId)
    this.emit('message', {}, 'Network.responseReceived', { requestId, type: 'Fetch', response: { url, status: 200, mimeType: 'application/json' } }, sessionId)
    this.emit('message', {}, 'Network.loadingFinished', { requestId, encodedDataLength: body.length }, sessionId)
  }
}

let nextWebContentsId = 9_000

function makeTab() {
  const fakeDebugger = new FakeDebugger()
  const wc = {
    id: nextWebContentsId++,
    debugger: fakeDebugger,
    getURL: () => 'https://shop.test/',
    getZoomFactor: () => 1,
    isDestroyed: () => false,
    once: () => undefined,
    removeListener: () => undefined,
  } as unknown as WebContents
  return { fakeDebugger, wc }
}

async function withNetworkBuffer(value: string | undefined, run: () => Promise<void>): Promise<void> {
  const previous = process.env[RADIUS_BROWSER_NETWORK_BUFFER_ENV]
  if (value === undefined) delete process.env[RADIUS_BROWSER_NETWORK_BUFFER_ENV]
  else process.env[RADIUS_BROWSER_NETWORK_BUFFER_ENV] = value
  try {
    await run()
  } finally {
    if (previous === undefined) delete process.env[RADIUS_BROWSER_NETWORK_BUFFER_ENV]
    else process.env[RADIUS_BROWSER_NETWORK_BUFFER_ENV] = previous
  }
}

const listing = JSON.stringify({ results: Array.from({ length: 120 }, (_, index) => ({ title: `Kettle ${index}`, price: 20 + index })) })

test('without the flag nothing changes: no Network domain, no buffer, the same tab surface', async () => {
  await withNetworkBuffer(undefined, async () => {
    const { fakeDebugger, wc } = makeTab()
    const session = getBrowserPageSession(wc)
    await session.attach()
    fakeDebugger.respond('1', 'https://shop.test/api/search', listing)

    assert.equal(fakeDebugger.commands.some((command) => command.method.startsWith('Network.')), false)
    assert.equal(session.networkBuffer, null)
    assert.deepEqual(Object.keys(createNetworkFacade({ wc })), ['startCapture', 'collect', 'stop', 'captureResponses'])
    assert.equal(browserRunTabCapabilities(false), BROWSER_RUN_TAB_CAPABILITIES)
    assert.equal(await describeNewPageData(wc, 1_000), undefined)
    await releaseBrowserPageSession(wc)
  })
})

test('with the flag a controlled tab buffers its data from attach on and the agent reads it through tab.network', async () => {
  await withNetworkBuffer('1', async () => {
    const { fakeDebugger, wc } = makeTab()
    const session = getBrowserPageSession(wc)
    const network = createNetworkFacade({ wc }) as Record<string, (...args: unknown[]) => Promise<unknown>>
    const release = await session.acquireNetworkCollection()
    await session.attach()

    // Enabled with the other domains, before any navigation, with bounded renderer buffers.
    const enable = fakeDebugger.commands.filter((command) => command.method === 'Network.enable')
    assert.deepEqual(enable.map((command) => [command.sessionId, command.params]), [
      [undefined, { maxTotalBufferSize: 32 * 1024 * 1024, maxResourceBufferSize: 6 * 1024 * 1024 }],
    ])
    assert.ok(
      fakeDebugger.commands.findIndex((command) => command.method === 'Network.enable')
        < fakeDebugger.commands.findIndex((command) => command.method === 'Target.setAutoAttach'),
    )

    fakeDebugger.respond('1', 'https://shop.test/api/search?q=kettle', listing)
    const rows = await network.recent() as Array<Record<string, unknown>>
    assert.deepEqual(rows.map((row) => [row.id, row.url, row.shape]), [[1, 'https://shop.test/api/search?q=kettle', '{results:[120×{title,price}]}']])
    const found = await network.recent('Kettle 39') as Array<{ id: number; snippet: string }>
    assert.equal(found.length, 1)
    assert.match(found[0].snippet, /"title":"Kettle 39","price":59/)
    assert.deepEqual(await network.recent(/api\/other/), [])
    const parsed = await network.json(1) as { results: Array<{ title: string; price: number }> }
    assert.deepEqual(parsed.results[39], { title: 'Kettle 39', price: 59 })
    assert.deepEqual(await network.json({ urlPattern: /search/ }), parsed)
    assert.equal(await network.text(1, { maxChars: 12 }), `${listing.slice(0, 12)}… [${listing.length - 12} more chars; pass { maxChars }]`)
    await assert.rejects(() => network.json(77), /No buffered response has id 77/)

    // The cell result names the response once.
    const notice = await describeNewPageData(wc, 1_000)
    assert.deepEqual(notice, {
      note: 'The page loaded 1 JSON response during this cell. tab.network.json(id) parses one; tab.network.recent() lists them.',
      largest: [{ id: 1, url: 'https://shop.test/api/search?q=kettle', chars: listing.length, shape: '{results:[120×{title,price}]}' }],
    })
    assert.equal(await describeNewPageData(wc, 1_000), undefined)

    // An out-of-process iframe gets the Network domain too; its responses are opt-in.
    fakeDebugger.emit('message', {}, 'Target.attachedToTarget', { sessionId: 'oopif-1', targetInfo: { targetId: 'frame-target', type: 'iframe' } })
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(
      fakeDebugger.commands.filter((command) => command.method === 'Network.enable').map((command) => command.sessionId),
      [undefined, 'oopif-1'],
    )
    fakeDebugger.respond('1', 'https://pay.test/api/methods', '{"methods":["card"]}', 'oopif-1')
    assert.deepEqual((await network.recent() as Array<{ id: number }>).map((row) => row.id), [1])
    assert.deepEqual((await network.recent({ iframes: true }) as Array<{ id: number; iframe?: boolean }>).map((row) => [row.id, row.iframe]), [[2, true], [1, undefined]])
    assert.ok(fakeDebugger.commands.some((command) => command.method === 'Network.getResponseBody' && command.sessionId === 'oopif-1'))

    // A new main document: earlier responses stay readable but are no longer "this page".
    fakeDebugger.emit('message', {}, 'Page.frameNavigated', { frame: { id: 'main-frame', url: 'https://shop.test/kettle-39' } })
    fakeDebugger.respond('2', 'https://shop.test/api/item/39', '{"title":"Kettle 39","stock":4}')
    assert.deepEqual((await network.recent() as Array<{ id: number }>).map((row) => row.id), [3])
    assert.deepEqual((await network.recent({ allPages: true }) as Array<{ id: number; previousPage?: boolean }>).map((row) => [row.id, row.previousPage]), [[3, undefined], [1, true]])
    // A same-process iframe navigating is not a new page.
    fakeDebugger.emit('message', {}, 'Page.frameNavigated', { frame: { id: 'inner', parentId: 'main-frame', url: 'https://shop.test/widget' } })
    assert.deepEqual((await network.recent() as Array<{ id: number }>).map((row) => row.id), [3])

    const capabilities = browserRunTabCapabilities(true) as { network: { read: string[] }; ax: unknown }
    assert.equal(capabilities.ax, BROWSER_RUN_TAB_CAPABILITIES.ax)
    assert.equal(capabilities.network.read.length, 3)

    // Detach drops the buffer; reattaching turns the domain back on.
    await session.detach()
    assert.deepEqual(session.networkBuffer?.list({ allPages: true, iframes: true }), [])
    await session.attach()
    assert.equal(fakeDebugger.commands.filter((command) => command.method === 'Network.enable' && !command.sessionId).length, 2)
    await release()
    await releaseBrowserPageSession(wc)
  })
})

test('buffering follows agent control: nothing before a claim, nothing after the last release', async () => {
  await withNetworkBuffer('1', async () => {
    const { fakeDebugger, wc } = makeTab()
    const session = getBrowserPageSession(wc)
    const count = (method: string) => fakeDebugger.commands.filter((command) => command.method === method).length
    const urls = () => session.networkBuffer?.list({ allPages: true, iframes: true }).map((row) => row.url)

    // Attached for something else (a recorder, a viewport read): the user's tab is not read.
    await session.attach()
    assert.equal(count('Network.enable'), 0)
    fakeDebugger.respond('1', 'https://bank.test/api/accounts', listing)
    await session.networkBuffer?.settle(1_000)
    assert.deepEqual(urls(), [])

    // Two conversations control the tab; an iframe is already attached.
    fakeDebugger.emit('message', {}, 'Target.attachedToTarget', { sessionId: 'oopif-1', targetInfo: { targetId: 'frame-target', type: 'iframe' } })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const releaseFirst = await session.acquireNetworkCollection()
    const releaseSecond = await session.acquireNetworkCollection()
    assert.deepEqual(
      fakeDebugger.commands.filter((command) => command.method === 'Network.enable').map((command) => command.sessionId),
      [undefined, 'oopif-1'],
    )
    fakeDebugger.respond('2', 'https://shop.test/api/search', listing)
    await session.networkBuffer?.settle(1_000)
    assert.deepEqual(urls(), ['https://shop.test/api/search'])

    // One lets go: the other still controls the tab.
    await releaseFirst()
    await releaseFirst()
    assert.equal(count('Network.disable'), 0)
    assert.deepEqual(urls(), ['https://shop.test/api/search'])

    // The last one lets go: the domain goes off everywhere and the buffer is emptied.
    await releaseSecond()
    assert.deepEqual(
      fakeDebugger.commands.filter((command) => command.method === 'Network.disable').map((command) => command.sessionId),
      [undefined, 'oopif-1'],
    )
    assert.deepEqual(urls(), [])
    // An event already on its way from the renderer is not kept either.
    fakeDebugger.respond('3', 'https://bank.test/api/statement', listing)
    await session.networkBuffer?.settle(1_000)
    assert.deepEqual(urls(), [])
    assert.equal(await describeNewPageData(wc, 1_000), undefined)

    // A later claim starts from empty.
    const releaseThird = await session.acquireNetworkCollection()
    assert.equal(count('Network.enable'), 4)
    fakeDebugger.respond('4', 'https://shop.test/api/cart', listing)
    await session.networkBuffer?.settle(1_000)
    assert.deepEqual(urls(), ['https://shop.test/api/cart'])
    await releaseThird()
    await releaseBrowserPageSession(wc)
  })
})
