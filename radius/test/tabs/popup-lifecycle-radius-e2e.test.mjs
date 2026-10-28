/* global process, URL */
// Run against a fresh isolated development instance with BSHELL_TEST_BRIDGE=1:
// RADIUS_POPUP_CDP_PORT=<port> RADIUS_POPUP_HOST_URL=http://localhost:<vite-port>/ \
//   node --test test/tabs/popup-lifecycle-radius-e2e.test.mjs
// This deliberately has no default port: it must never attach to the user's browser.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import WebSocket from 'ws'

const sleep = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms))
const port = Number(process.env.RADIUS_POPUP_CDP_PORT)
const hostUrl = process.env.RADIUS_POPUP_HOST_URL

class Client {
  pending = new Map()
  sequence = 0
  constructor(url) {
    this.ws = new WebSocket(url)
    this.ready = new Promise((resolve, reject) => {
      this.ws.once('open', resolve)
      this.ws.once('error', reject)
    })
    this.ws.on('message', (raw) => {
      const message = JSON.parse(String(raw))
      const request = this.pending.get(message.id)
      if (!request) return
      this.pending.delete(message.id)
      globalThis.clearTimeout(request.timer)
      if (message.error) request.reject(new Error(message.error.message))
      else request.resolve(message.result)
    })
  }
  async send(method, params = {}) {
    await this.ready
    return new Promise((resolve, reject) => {
      const id = ++this.sequence
      const timer = globalThis.setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP timed out: ${method}`))
      }, 10_000)
      this.pending.set(id, { resolve, reject, timer })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true, userGesture: true,
    })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  close() {
    for (const request of this.pending.values()) {
      globalThis.clearTimeout(request.timer)
      request.reject(new Error('CDP closed'))
    }
    this.pending.clear()
    this.ws.terminate()
  }
}

async function waitFor(read, accepts, label) {
  let last
  for (let attempt = 0; attempt < 100; attempt++) {
    last = await read()
    if (accepts(last)) return last
    await sleep(100)
  }
  throw new Error(`Timed out: ${label}; last=${JSON.stringify(last)}`)
}

async function fixture() {
  const requests = []
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ path: url.pathname, query: url.search, method: req.method, body, referer: req.headers.referer })
    res.setHeader('cache-control', 'no-store')
    if (url.pathname === '/redirect') {
      res.writeHead(302, { location: '/callback' }).end()
      return
    }
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Popup parity ${url.pathname}</title>
      <style>body{font:22px system-ui;background:${url.pathname === '/' ? '#bce4fa' : '#f4b2dc'};padding:24px}a,button,input{display:block;margin:18px;font-size:20px}</style>
      <h1>${url.pathname === '/' ? 'Source stays here' : 'Popup content ' + url.pathname}</h1>
      <a id="link" target="_blank" rel="noopener noreferrer">Authenticate</a>
      <button id="open" onclick="window.child=window.open(window.nextUrl,window.nextName,window.nextFeatures)">Open popup</button>
      <button id="blank" onclick="window.child=window.open('about:blank','blank-child','popup,width=520,height=620');child.location=window.nextUrl">Open blank popup</button>
      <form id="form" action="/post?scope=test" method="post" target="post-child"><input name="proof" value="preserve-this-body"><button id="post">Submit POST</button></form>
      <a id="redirect" href="/redirect">Continue through redirect</a>
      <button id="message" onclick="opener?.postMessage('child-ready','*')">Message opener</button>
      <button id="close" onclick="window.close()">Close</button>
      <pre id="messages"></pre>
      <script>window.received=[];addEventListener('message',e=>{received.push(e.data);document.querySelector('#messages').textContent=received.join(',')})</script>`)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, requests, origin: `http://127.0.0.1:${server.address().port}` }
}

test('Chromium popup disposition, target identity, and website-owned lifecycle', {
  skip: !port || !hostUrl ? 'requires an explicitly selected isolated Radius test instance' : false,
  timeout: 180_000,
}, async (t) => {
  const { server, requests, origin } = await fixture()
  const clients = new Map()
  t.after(async () => {
    for (const value of clients.values()) value.close()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })
  const targets = async () => (await globalThis.fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const client = (target) => {
    if (!clients.has(target.id)) clients.set(target.id, new Client(target.webSocketDebuggerUrl))
    return clients.get(target.id)
  }
  const initialTargets = await targets()
  const initialHostIds = new Set(initialTargets.filter((target) => target.url === hostUrl).map((target) => target.id))
  const hostTarget = initialTargets.find((target) => target.url === hostUrl)
  assert.ok(hostTarget, 'isolated Radius host must exist')
  const host = client(hostTarget)
  const originalTabIds = await host.evaluate('window.__browserShellBenchmark.snapshot().map(t=>t.tabId)')
  assert.ok(Array.isArray(originalTabIds), 'test bridge is required')
  const source = await host.evaluate(`window.__browserShellBenchmark.openTabSet({activeUrl:${JSON.stringify(origin + '/')},forceNewActive:true})`)
  const sourceTarget = await waitFor(targets, (rows) => rows.some((row) => row.url === origin + '/'), 'source page')
  const sourcePage = client(sourceTarget.find((row) => row.url === origin + '/'))
  await waitFor(() => sourcePage.evaluate("Boolean(document.querySelector('#link'))"), Boolean, 'source ready')
  const sourceId = source.activeTabId
  const createdHostIds = new Set()
  const owners = async (url) => {
    const result = []
    for (const target of (await targets()).filter((row) => row.url === hostUrl)) {
      const data = await client(target).evaluate(`(() => {
        const snapshot=window.webContents?.getCurrentWindowSnapshot();
        return {ready:Boolean(window.__browserShellBenchmark),mode:document.querySelector('[data-app-mode]')?.dataset.appMode,
          activeTabId:snapshot?.activeTabId,
          tabs:snapshot?.states?.map(t=>({id:t.id,url:t.url,browserWindowId:t.browserWindowId,pageVisible:t.pageVisible})) ?? []};
      })()`)
      if (!initialHostIds.has(target.id)) createdHostIds.add(target.id)
      if (data.tabs.some((tab) => tab.url === url)) result.push({ target, ...data })
    }
    return result
  }
  const pageFor = async (url) => {
    const rows = await waitFor(targets, (values) => values.some((row) => row.url === url), url)
    const target = rows.find((row) => row.url === url)
    const page = client(target)
    await waitFor(() => page.evaluate("Boolean(document.querySelector('#close'))"), Boolean, 'guest document ready')
    return { target, page }
  }
  const click = async (page, selector, { button = 'left', modifiers = 0 } = {}) => {
    const point = await page.evaluate(`(() => {const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView();const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button, modifiers, clickCount: 1 })
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button, modifiers, clickCount: 1 })
  }
  const refocus = () => host.evaluate(`window.__browserShellBenchmark.focusTab(${sourceId})`)
  const closePage = async ({ page, target }) => {
    const url = await page.evaluate('location.href')
    await click(page, '#close')
    page.close()
    await waitFor(() => owners(url), (rows) => rows.length === 0, 'closed popup loses native ownership')
    await waitFor(targets, (rows) => !rows.some((row) => row.id === target.id), 'closed page is destroyed, not stashed')
  }
  const assertOwner = async (url, mode, sameWindow) => {
    const rows = await waitFor(() => owners(url), (value) => value.length === 1 && value[0].ready && (!mode || value[0].mode === mode), 'single native owner')
    assert.equal(rows[0].target.id === hostTarget.id, sameWindow)
    if (mode) assert.equal(rows[0].mode, mode)
    return rows[0]
  }
  const open = async (url, name, features, selector = '#open') => {
    await refocus()
    await sourcePage.evaluate(`void Object.assign(window,${JSON.stringify({ nextUrl: url, nextName: name, nextFeatures: features })})`)
    await click(sourcePage, selector)
    return pageFor(url)
  }
  try {
    for (const [name, options, background, separate] of [
      ['normal', {}, false, false],
      ['command', { modifiers: process.platform === 'darwin' ? 4 : 2 }, true, false],
      ['middle', { button: 'middle' }, true, false],
      ['shift', { modifiers: 8 }, false, true],
    ]) {
      await t.test(`${name} click preserves Chromium's destination and noopener`, async () => {
        await refocus()
        const url = `${origin}/login?scope=test&case=${name}`
        await sourcePage.evaluate(`document.querySelector('#link').href=${JSON.stringify(url)}`)
        await click(sourcePage, '#link', options)
        const child = await pageFor(url)
        const owner = await assertOwner(url, null, !separate)
        assert.notEqual(owner.mode, 'page-popup')
        if (background) assert.equal(owner.activeTabId, sourceId)
        else assert.equal(owner.activeTabId, owner.tabs.find((tab) => tab.url === url).id)
        assert.equal(await child.page.evaluate('opener === null'), true)
        assert.equal(await child.page.evaluate('document.referrer'), '')
        assert.equal(requests.filter((req) => req.query === new URL(url).search).length, 1)
        await client(owner.target).evaluate(`window.__browserShellBenchmark.closeTabs([${owner.tabs.find((tab) => tab.url === url).id}])`)
        await waitFor(() => owners(url), (rows) => rows.length === 0, 'link tab closed')
      })
    }
    await t.test('explicit popup retains WindowProxy, name, opener, and visible content', async () => {
      const url = `${origin}/login?scope=test&redirect_uri=${encodeURIComponent(origin + '/callback')}`
      const child = await open(url, 'parity-child', 'popup,width=520,height=620')
      const owner = await assertOwner(url, 'page-popup', false)
      await waitFor(() => client(owner.target).evaluate(`(() => {const e=document.querySelector('contentview');const r=e?.getBoundingClientRect();return {bound:e?.webContents?.id,width:r?.width,height:r?.height}})()`),
        (value) => value.bound === owner.activeTabId && value.width > 0 && value.height > 0, 'bound visible popup viewport')
      assert.equal(await sourcePage.evaluate('child === window.open("", "parity-child")'), true)
      const afterReuse = (await targets()).filter((row) => row.url === url)
      assert.equal(afterReuse.length, 1)
      assert.equal(afterReuse[0].id, child.target.id)
      assert.equal(await child.page.evaluate('opener !== null && name === "parity-child"'), true)
      await click(child.page, '#message')
      await waitFor(() => sourcePage.evaluate('received'), (values) => values.includes('child-ready'), 'opener message')
      await click(child.page, '#redirect')
      const callback = await pageFor(origin + '/callback')
      assert.equal(callback.target.id, child.target.id, 'redirect retains the native target')
      await sleep(1_500) // Exceeds the removed 750ms callback-destruction timer.
      assert.ok((await targets()).some((row) => row.id === child.target.id), 'callback must remain open')
      await assertOwner(origin + '/callback', 'page-popup', false)
      await closePage(callback)
      await waitFor(() => sourcePage.evaluate('child.closed'), Boolean, 'opener observes closed WindowProxy')
    })
    await t.test('window.open without popup features opens a normal tab', async () => {
      const url = `${origin}/login?scope=test&case=script-tab`
      const child = await open(url, 'script-tab', '')
      const owner = await assertOwner(url, null, true)
      assert.notEqual(owner.mode, 'page-popup')
      assert.equal(await child.page.evaluate('opener !== null'), true)
      await closePage(child)
    })
    await t.test('noopener popup severs the opener without changing presentation', async () => {
      const url = `${origin}/login?scope=test&case=noopener`
      const child = await open(url, 'no-opener', 'popup,noopener,width=520,height=620')
      await assertOwner(url, 'page-popup', false)
      assert.equal(await sourcePage.evaluate('child === null'), true)
      assert.equal(await child.page.evaluate('opener === null'), true)
      await closePage(child)
    })
    await t.test('cross-origin popup can message its opener and close itself', async () => {
      const url = `${origin.replace('127.0.0.1', 'localhost')}/login?scope=test&case=cross-origin`
      const child = await open(url, 'cross-origin-child', 'popup,width=520,height=620')
      await assertOwner(url, 'page-popup', false)
      await sourcePage.evaluate('received.length=0')
      await click(child.page, '#message')
      await waitFor(() => sourcePage.evaluate('received'), (values) => values.includes('child-ready'), 'cross-origin message')
      await closePage(child)
      await waitFor(() => sourcePage.evaluate('child.closed'), Boolean, 'opener observes closed WindowProxy')
    })
    await t.test('about:blank popup can be navigated by its opener', async () => {
      const url = `${origin}/login?scope=test&case=blank`
      const child = await open(url, 'blank-child', '', '#blank')
      await assertOwner(url, 'page-popup', false)
      assert.equal(await child.page.evaluate('opener !== null'), true)
      await closePage(child)
    })
    await t.test('POST into a named popup preserves the original request exactly once', async () => {
      const initial = await open(`${origin}/login?case=post`, 'post-child', 'popup,width=520,height=620')
      await refocus()
      await click(sourcePage, '#post')
      const child = await pageFor(`${origin}/post?scope=test`)
      assert.equal(child.target.id, initial.target.id, 'POST reuses the named target')
      await assertOwner(`${origin}/post?scope=test`, 'page-popup', false)
      assert.deepEqual(requests.filter((req) => req.path === '/post').map(({ method, body }) => ({ method, body })),
        [{ method: 'POST', body: 'proof=preserve-this-body' }])
      await closePage(child)
    })
    assert.equal(await sourcePage.evaluate('location.href'), origin + '/')
    assert.equal(requests.filter((req) => req.path === '/').length, 1, 'source was not navigated or replayed')
  } finally {
    // Close only this fixture's native tabs; never arbitrary existing targets.
    for (const target of (await targets()).filter((row) => row.url === hostUrl)) {
      try {
        await client(target).evaluate(`window.__browserShellBenchmark.closeTabs(window.__browserShellBenchmark.snapshot().filter(t=>(t.url.startsWith(${JSON.stringify(origin)}) || t.url.startsWith(${JSON.stringify(origin.replace('127.0.0.1', 'localhost'))}))).map(t=>t.tabId))`)
        if (createdHostIds.has(target.id)) await client(target).send('Page.close')
      } catch { /* popup host may already have closed with its last guest */ }
    }
  }
})
