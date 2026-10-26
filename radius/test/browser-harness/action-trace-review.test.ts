import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../../src/main/features/browser-harness/page-session/index.ts'
import {
  reviewContextForEntry,
  type BrowserRunActionTraceEntry,
} from '../../src/main/features/browser-harness/user-runtime/action-trace.ts'
import { createAxFacade } from '../../src/main/features/browser-harness/user-runtime/facades/ax.ts'
import { createBrowserRunLocator } from '../../src/main/features/browser-harness/user-runtime/locators/builder.ts'
import { redactedBrowserHarnessValue } from '../../src/main/lib/browser-use/redaction.ts'

test('review context stamps the time and adds a viewport only for entries with a point', async () => {
  let viewportReads = 0
  const getViewport = async () => {
    viewportReads += 1
    return { width: 1440, height: 900, scrollX: 0, scrollY: 320 }
  }
  const query = await reviewContextForEntry({ action: 'QUERY', source: 'tab.query.findText' }, getViewport, 1_000)
  assert.deepEqual(query, { atMs: 1_000 })
  assert.equal(viewportReads, 0)

  const click = await reviewContextForEntry({ action: 'CLICK', source: 'tab.cua.click', x: 10, y: 20 }, getViewport, 2_000)
  assert.deepEqual(click, { atMs: 2_000, viewport: { width: 1440, height: 900, scrollX: 0, scrollY: 320 } })

  const located = await reviewContextForEntry(
    { action: 'CLICK', source: 'tab.playwright.locator.click', review: { point: { x: 5, y: 6 } } },
    getViewport,
    3_000,
  )
  assert.deepEqual(located.point, { x: 5, y: 6 })
  assert.equal(located.viewport?.width, 1440)
})

test('review context survives a page that cannot report its viewport', async () => {
  const review = await reviewContextForEntry(
    { action: 'CLICK', source: 'tab.cua.click', x: 1, y: 2 },
    async () => { throw new Error('navigating') },
    4_000,
  )
  assert.deepEqual(review, { atMs: 4_000 })
})

test('the model-visible trace entry is unchanged by review context', () => {
  const entry = { action: 'QUERY', source: 'tab.query.findText', ok: true, target: '7kg', url: 'https://a.example/', title: 'A' }
  const withReview = {
    ...entry,
    review: { atMs: 1, read: { total: 2, counted: 2, counts: { offscreen: 2 }, matches: [] } },
  }
  const plain = redactedBrowserHarnessValue({ ok: true, actionTrace: [entry] })
  const reviewed = redactedBrowserHarnessValue({
    ok: true,
    actionTrace: [withReview],
    reviewTrace: [{ action: 'READ', source: 'tab.ax.get', ok: true, target: 'page', review: { atMs: 2 } }],
  })
  assert.equal(JSON.stringify(reviewed), JSON.stringify(plain))
})

const READ_REVIEW = {
  viewport: { width: 1440, height: 900, scrollX: 0, scrollY: 0, documentWidth: 1440, documentHeight: 5000 },
  read: { total: 1, counted: 1, counts: { offscreen: 1 }, matches: [{ text: 'Go', path: 'button#go', rect: { x: 40, y: 3200, width: 80, height: 30 }, visibility: 'offscreen' }] },
}

// CDP fake whose in-page helper resolves every locator to a box centred on (101, 61).
class FakeDebugger extends EventEmitter {
  attached = false
  dispatched: Array<{ type: unknown; x: unknown; y: unknown }> = []
  locatorCalls: string[] = []
  isAttached(): boolean { return this.attached }
  attach(): void { this.attached = true }
  detach(): void { this.attached = false }
  async sendCommand(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    switch (method) {
      case 'Page.getFrameTree':
        return { frameTree: { frame: { id: 'main-frame' } } }
      case 'Page.addScriptToEvaluateOnNewDocument':
        return { identifier: 'radius-helper' }
      case 'Page.createIsolatedWorld':
        return { executionContextId: 42 }
      case 'Input.dispatchMouseEvent':
        this.dispatched.push({ type: params.type, x: params.x, y: params.y })
        return {}
      case 'Runtime.evaluate': {
        const expression = String(params.expression || '')
        if (expression.includes('helper["performLocatorAction"]')) {
          this.locatorCalls.push(expression)
          // A read that asked for reviewer context gets it on the same reply.
          if (expression.includes('"__review":true')) {
            return { result: { value: { __radiusReview: READ_REVIEW, value: 'Go' } } }
          }
          if (expression.includes('"innerText"')) return { result: { value: 'Go' } }
          return { result: { value: { ok: true, nodeId: 'css:#go', point: { x: 101, y: 61 }, elementHtml: '<button id="go">' } } }
        }
        if (expression.includes('helper["axSnapshot"]')) {
          return { result: { value: { text: '- main\n  - button "Go" [ref=e1]', mode: 'full', truncated: false, nodeCount: 2, refCount: 1, lineCount: 2, maxChars: 16000, changed: null } } }
        }
        return { result: { value: null } }
      }
      default:
        return {}
    }
  }
}

// Page sessions are cached per WebContents id, so each test gets its own.
let nextWebContentsId = 654

function makeWebContents() {
  const fakeDebugger = new FakeDebugger()
  const wc = {
    id: nextWebContentsId++,
    debugger: fakeDebugger,
    getURL: () => 'https://top.example/',
    getTitle: () => 'Top',
    isDestroyed: () => false, getZoomFactor: () => 1,
    once: () => undefined,
  } as unknown as WebContents
  return { fakeDebugger, wc }
}

test('a locator click shows the agent cursor at the point it clicks and records that point', async () => {
  const { fakeDebugger, wc } = makeWebContents()
  await getBrowserPageSession(wc).ensureReady()
  const cursorMoves: unknown[] = []
  const recorded: BrowserRunActionTraceEntry[] = []
  // A cursor that never settles: the click must not wait for it.
  const locator = createBrowserRunLocator(wc, { kind: 'css', value: '#go' }, {
    source: 'tab.playwright',
    recordAction: (entry) => { recorded.push(entry) },
    cursor: { move: (input) => { cursorMoves.push(input); return new Promise<void>(() => {}) } },
  }) as { click: () => Promise<unknown>; innerText: () => Promise<unknown> }

  await locator.click()
  assert.deepEqual(cursorMoves, [{ action: 'dom_click', x: 101, y: 61 }])
  assert.ok(fakeDebugger.dispatched.some((event) => event.type === 'mousePressed' && event.x === 101 && event.y === 61))
  assert.equal(recorded.length, 1)
  assert.deepEqual(recorded[0].review, { point: { x: 101, y: 61 } })

  // Reads resolve the same element but are not pointer actions.
  await locator.innerText()
  assert.equal(cursorMoves.length, 1)
})

test('an accessibility-tree read is recorded for reviewers and returned unchanged', async () => {
  const { wc } = makeWebContents()
  await getBrowserPageSession(wc).ensureReady()
  const reviewed: BrowserRunActionTraceEntry[] = []
  const ax = createAxFacade({ wc, recordReview: (entry) => { reviewed.push(entry) } }) as { get: () => Promise<string> }
  const tree = await ax.get()
  assert.equal(tree, '- main\n  - button "Go" [ref=e1]')
  assert.deepEqual(reviewed, [{
    action: 'READ',
    source: 'tab.ax.get',
    ok: true,
    target: 'page',
    review: { tree: { mode: 'full', nodeCount: 2, chars: tree.length, truncated: false, changed: null, budgetExceeded: false, elapsedMs: 0 } },
  }])
})

test('a locator read returns the same value and tells reviewers where the element sat, in one round trip', async () => {
  const { fakeDebugger, wc } = makeWebContents()
  await getBrowserPageSession(wc).ensureReady()
  const reviewed: BrowserRunActionTraceEntry[] = []
  const traced = createBrowserRunLocator(wc, { kind: 'css', value: '#go' }, {
    source: 'tab.playwright',
    recordReview: (entry) => { reviewed.push(entry) },
  }) as { innerText: () => Promise<unknown>; count: () => Promise<unknown> }
  const untraced = createBrowserRunLocator(wc, { kind: 'css', value: '#go' }, { source: 'tab.playwright' }) as { innerText: () => Promise<unknown> }

  fakeDebugger.locatorCalls = []
  assert.equal(await untraced.innerText(), 'Go')
  assert.equal(fakeDebugger.locatorCalls.length, 1)
  assert.equal(fakeDebugger.locatorCalls[0].includes('__review'), false)

  fakeDebugger.locatorCalls = []
  assert.equal(await traced.innerText(), 'Go')
  assert.equal(fakeDebugger.locatorCalls.length, 1)
  assert.equal(reviewed.length, 1)
  assert.equal(reviewed[0].action, 'READ')
  assert.equal(reviewed[0].source, 'tab.playwright.locator.innerText')
  assert.equal(reviewed[0].target, 'css "#go"')
  assert.deepEqual(reviewed[0].review, READ_REVIEW)

  await traced.count()
  assert.equal(reviewed[1].source, 'tab.playwright.locator.count')
})
