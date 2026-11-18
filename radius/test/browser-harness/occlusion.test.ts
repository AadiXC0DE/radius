import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, VirtualConsole } from 'jsdom'

import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'
import { createVerifyFacade } from '../../src/main/features/browser-harness/user-runtime/facades/verify.ts'

const quietConsole = new VirtualConsole()
quietConsole.on('jsdomError', () => {})

type Rect = { x: number; y: number; width: number; height: number; top: number; left: number; right: number; bottom: number; toJSON: () => unknown }
type Occlusion = { onScreen: boolean; covered: boolean; by?: string }
type Helper = {
  performLocatorAction: (descriptor: Record<string, unknown>, action: string, payload?: Record<string, unknown>) => Promise<unknown>
  axSnapshot: (options?: { maxChars?: number }) => { text: string }
}

function rect(x: number, y: number, width: number, height: number): Rect {
  return { x, y, width, height, top: y, left: x, right: x + width, bottom: y + height, toJSON() { return {} } }
}

// jsdom has no layout. Elements get the rect in data-rect ("x,y,w,h"), and the
// hit-test stack at a point is every element whose rect holds it, last in
// document order first, which is how later siblings paint over earlier ones.
async function withPage(html: string, run: (helper: Helper, doc: Document) => Promise<void> | void) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { virtualConsole: quietConsole, runScripts: 'outside-only' })
  const g = globalThis as Record<string, unknown>
  const keys = ['window', 'document', 'location', 'CSS', 'Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'HTMLLabelElement', 'HTMLDetailsElement', 'Event', 'InputEvent', 'DragEvent', 'KeyboardEvent', 'MouseEvent', 'CustomEvent', 'ShadowRoot']
  const prev: Record<string, unknown> = {}
  for (const key of keys) {
    prev[key] = g[key]
    g[key] = key === 'window' ? dom.window : (dom.window as unknown as Record<string, unknown>)[key]
  }
  const proto = dom.window.Element.prototype as unknown as { getBoundingClientRect: () => Rect }
  const originalRect = proto.getBoundingClientRect
  const rectOf = (node: Element): Rect => {
    const raw = node.getAttribute('data-rect')
    if (!raw) return rect(0, 0, 0, 0)
    const [x, y, w, h] = raw.split(',').map(Number)
    return rect(x, y, w, h)
  }
  proto.getBoundingClientRect = function (this: Element) { return rectOf(this) }
  const doc = dom.window.document
  const stackAt = (x: number, y: number) => Array.from(doc.querySelectorAll('[data-rect]')).filter((node) => {
    const r = rectOf(node)
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  }).reverse()
  Object.defineProperty(doc, 'elementsFromPoint', { configurable: true, value: stackAt })
  Object.defineProperty(doc, 'elementFromPoint', { configurable: true, value: (x: number, y: number) => stackAt(x, y)[0] ?? null })
  try {
    await run(browserPageHelperFactory() as unknown as Helper, doc)
  } finally {
    proto.getBoundingClientRect = originalRect
    for (const key of keys) g[key] = prev[key]
    dom.window.close()
  }
}

const occlusion = (helper: Helper, selector: string) => helper.performLocatorAction({ kind: 'css', value: selector }, 'occlusion') as Promise<Occlusion>
const LIST = '<main id="list" data-rect="0,100,1000,600"><a id="row" data-rect="20,120,300,40">The Bear</a></main>'

test('an element under a full-page interstitial is covered, and the cover is named', async () => {
  // The Rotten Tomatoes app promo: a dialog with no readable content, drawn as one image.
  await withPage(`${LIST}<div id="promo" role="dialog" data-rect="0,0,1024,768"><img class="img-mobile" src="rt-app-mobile.png" data-rect="0,0,1024,768"></div>`, async (helper) => {
    const list = await occlusion(helper, '#list')
    assert.deepEqual([list.onScreen, list.covered], [true, true])
    assert.match(String(list.by), /id="promo"/)
    assert.equal((await occlusion(helper, '#row')).covered, true)
  })
})

test('an uncovered element, its own children, and a small widget over a large container do not count as cover', async () => {
  await withPage(`${LIST}<button id="chat" style="background-color: rgb(0, 80, 200)" data-rect="900,620,80,60">Chat</button>`, async (helper) => {
    assert.deepEqual(await occlusion(helper, '#list'), { onScreen: true, covered: false })
    assert.deepEqual(await occlusion(helper, '#row'), { onScreen: true, covered: false })
  })
})

test('a painted sticky bar over a small element covers it; a transparent click shield does not', async () => {
  await withPage(`${LIST}<div id="bar" style="position: fixed; background-color: rgb(255, 255, 255)" data-rect="0,100,1024,80"></div>`, async (helper) => {
    assert.equal((await occlusion(helper, '#row')).covered, true)
    assert.equal((await occlusion(helper, '#list')).covered, false, 'only the top strip of the list is under the bar')
  })
  await withPage(`${LIST}<div id="shield" style="background-color: rgba(0, 0, 0, 0)" data-rect="0,0,1024,768"></div>`, async (helper) => {
    assert.equal((await occlusion(helper, '#row')).covered, false)
  })
})

test('a layer faded to nothing, or anything inside one, is not a cover even with a solid background', async () => {
  await withPage(`${LIST}<div id="fading" style="opacity: 0; background-color: rgb(0, 0, 0)" data-rect="0,0,1024,768"></div>`, async (helper) => {
    assert.deepEqual(await occlusion(helper, '#list'), { onScreen: true, covered: false })
    assert.deepEqual(await occlusion(helper, '#row'), { onScreen: true, covered: false })
  })
  await withPage(`${LIST}<div style="opacity: 0"><img id="ghost" src="promo.png" data-rect="0,0,1024,768"></div>`, async (helper) => {
    assert.equal((await occlusion(helper, '#row')).covered, false)
  })
  await withPage(`${LIST}<div id="dim" style="opacity: 0.6; background-color: rgb(0, 0, 0)" data-rect="0,0,1024,768"></div>`, async (helper) => {
    assert.equal((await occlusion(helper, '#row')).covered, true, 'a dimming layer still covers the page')
  })
})

test('an invisible layer inside an opaque dialog does not make the dialog see-through', async () => {
  await withPage(`${LIST}<div id="promo" role="dialog" style="background-color: rgb(255, 255, 255)" data-rect="0,0,1024,768"><div id="loading" style="opacity: 0" data-rect="0,0,1024,768"><span data-rect="0,0,1024,768">Loading</span></div></div>`, async (helper) => {
    const list = await occlusion(helper, '#list')
    assert.equal(list.covered, true)
    assert.match(String(list.by), /id="promo"/)
    assert.equal((await occlusion(helper, '#row')).covered, true)
  })
  // The same invisible layer directly on the page covers nothing.
  await withPage(`${LIST}<div id="loading" style="opacity: 0" data-rect="0,0,1024,768"><span data-rect="0,0,1024,768">Loading</span></div>`, async (helper) => {
    assert.equal((await occlusion(helper, '#row')).covered, false)
  })
})

test('a small menu with an invisible full-screen click catcher covers only its own box', async () => {
  const menu = '<div id="menu" style="background-color: rgb(255, 255, 255)" data-rect="800,0,200,300"><div id="catcher" style="position: fixed; opacity: 0; background-color: rgb(0, 0, 0)" data-rect="0,0,1024,768"></div></div>'
  await withPage(`${LIST}<p id="under" data-rect="820,20,150,40">Under the menu</p>${menu}`, async (helper) => {
    assert.equal((await occlusion(helper, '#row')).covered, false, 'outside the menu the page is visible')
    assert.equal((await occlusion(helper, '#list')).covered, false)
    const under = await occlusion(helper, '#under')
    assert.equal(under.covered, true)
    assert.match(String(under.by), /id="menu"/)
  })
})

test('an unpainted dialog wrapper is not a cover; the painted panel inside it is', async () => {
  const wrapper = '<div id="wrap" role="dialog" data-rect="0,0,1024,768"><div id="panel" style="background-color: rgb(255, 255, 255)" data-rect="300,200,400,300"></div></div>'
  await withPage(`${LIST}<p id="behind" data-rect="350,250,200,40">Behind the panel</p>${wrapper}`, async (helper) => {
    assert.equal((await occlusion(helper, '#row')).covered, false)
    assert.equal((await occlusion(helper, '#behind')).covered, true)
  })
})

test('without elementsFromPoint the probe falls back to the single top hit', async () => {
  await withPage(`${LIST}<div id="promo" style="background-color: rgb(0, 0, 0)" data-rect="0,0,1024,768"></div>`, async (helper, doc) => {
    Object.defineProperty(doc, 'elementsFromPoint', { configurable: true, value: undefined })
    assert.equal((await occlusion(helper, '#row')).covered, true)
  })
})

test('an element scrolled off screen is not reported as covered', async () => {
  await withPage('<p id="below" data-rect="0,2000,300,40">Footer</p><div role="dialog" data-rect="0,0,1024,768"></div>', async (helper) => {
    assert.deepEqual(await occlusion(helper, '#below'), { onScreen: false, covered: false })
    assert.deepEqual(await occlusion(helper, '#missing'), { onScreen: false, covered: false })
  })
})

test('the tree marks a dialog that blocks the page, and leaves a small dialog alone', async () => {
  await withPage(`${LIST}<div role="dialog" data-rect="0,0,1024,768"></div><div role="dialog" aria-label="Tip" data-rect="700,20,200,100">Tip</div>`, async (helper) => {
    const { text } = helper.axSnapshot({ maxChars: 4000 })
    assert.match(text, /- dialog \[blocks the page\]/)
    assert.match(text, /- dialog "Tip"(?! \[blocks the page\])/)
  })
})

function facade() {
  return createVerifyFacade({
    wc: { getURL: () => 'https://example.com/list', getTitle: () => 'List' } as never,
    captureScreenshot: async () => ({}),
    compactObserve: async () => ({}),
    recordCheckpoint: () => {},
  })
}
const locator = (state: { covered?: boolean; throws?: boolean }) => ({
  count: async () => 1,
  isVisible: async () => true,
  isInViewport: async () => true,
  occlusion: async () => {
    if (state.throws) throw new Error('probe unavailable')
    return { onScreen: true, covered: Boolean(state.covered), ...(state.covered ? { by: '<div id="promo" role="dialog">' } : {}) }
  },
})

test('toBeVisible and toBeInViewport fail under a cover and say what to dismiss', async () => {
  const expect = facade().expect
  const visible = await expect(locator({ covered: true }) as never, { timeout: 0 }).toBeVisible()
  assert.equal(visible.ok, false)
  assert.match(String(visible.message), /covered by <div id="promo" role="dialog">\. Dismiss or close that overlay/)
  const inViewport = await expect(locator({ covered: true }) as never, { timeout: 0 }).toBeInViewport()
  assert.equal(inViewport.ok, false)
  assert.equal((await expect(locator({ covered: true }) as never, { timeout: 0 }).not.toBeVisible()).ok, true)
})

test('an uncovered element passes, and a failed probe never fails a true assertion', async () => {
  const expect = facade().expect
  assert.equal((await expect(locator({}) as never).toBeVisible()).ok, true)
  assert.equal((await expect(locator({}) as never).toBeInViewport()).ok, true)
  assert.equal((await expect(locator({ throws: true }) as never).toBeVisible()).ok, true)
})
