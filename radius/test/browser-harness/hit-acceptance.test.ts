import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, VirtualConsole } from 'jsdom'

import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'
import { hiddenHint } from '../../src/main/features/browser-harness/user-runtime/locators/error-hints.ts'

const quietConsole = new VirtualConsole()
quietConsole.on('jsdomError', () => {})

type Rect = { x: number; y: number; width: number; height: number; top: number; left: number; right: number; bottom: number; toJSON: () => unknown }
type Helper = {
  performLocatorAction: (descriptor: Record<string, unknown>, action: string, payload?: Record<string, unknown>) => Promise<unknown>
  _obstructionInternals: {
    hitAccepted: (target: Element, hit: Element) => boolean
    deepElementFromPoint: (doc: Document, x: number, y: number) => Element | null
    visibleLocalPointFor: (node: Element) => { x: number; y: number } | null
    describeHiddenTarget: (node: Element) => { reason: string; recovery: { kind: string; cssPath: string; elementHtml: string } } | null
    isHiddenForAria: (node: Element) => boolean
    composedContains: (ancestor: Element, node: Element | null) => boolean
  }
}

function rect(x: number, y: number, width: number, height: number): Rect {
  return { x, y, width, height, top: y, left: x, right: x + width, bottom: y + height, toJSON() { return {} } }
}

// jsdom has no layout: every element gets a 10×10 box at the origin unless the
// test installs its own rects on specific elements.
async function withHelper(html: string, run: (helper: Helper, doc: Document, win: Window) => Promise<void> | void) {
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
  proto.getBoundingClientRect = function (this: Element) {
    const own = (this as Element & { __rect?: Rect }).__rect
    return own ?? rect(0, 0, 10, 10)
  }
  try {
    const helper = browserPageHelperFactory() as unknown as Helper
    await run(helper, dom.window.document, dom.window as unknown as Window)
  } finally {
    proto.getBoundingClientRect = originalRect
    for (const key of keys) g[key] = prev[key]
    dom.window.close()
  }
}

function setRect(node: Element, r: Rect) {
  (node as Element & { __rect?: Rect }).__rect = r
}

test('hit acceptance: descendants, ancestors, labels, shared interactive owner; siblings of another control rejected', async () => {
  await withHelper(`
    <button id="btn"><svg><path id="path"/></svg></button>
    <label id="lbl"><input type="radio" id="radio"><span id="control" aria-hidden="true"></span><span id="text">Blue</span></label>
    <a id="card" href="/x"><h2 id="h2">Title</h2><p id="sub">Sub</p></a>
    <div id="pen" style="pointer-events:none"><span id="penchild">x</span></div>
    <button id="other">Other</button>
    <div id="backdrop"></div>
  `, (helper, doc) => {
    const { hitAccepted } = helper._obstructionInternals
    const $ = (id: string) => doc.getElementById(id)!
    assert.equal(hitAccepted($('btn'), $('path')), true, 'SVG path inside the button')
    assert.equal(hitAccepted($('radio'), $('control')), true, 'styled radio span inside the same label')
    assert.equal(hitAccepted($('radio'), $('text')), true, 'label text span')
    assert.equal(hitAccepted($('lbl'), $('radio')), true, 'label → its control')
    assert.equal(hitAccepted($('card'), $('sub')), true, 'paragraph inside the link card')
    assert.equal(hitAccepted($('sub'), $('card')), true, 'ancestor hit (pointer-events:none targets)')
    assert.equal(hitAccepted($('h2'), $('sub')), true, 'two children of the same link share its owner')
    assert.equal(hitAccepted($('btn'), $('other')), false, 'a different button is a real cover')
    assert.equal(hitAccepted($('btn'), $('backdrop')), false, 'an unrelated div is a real cover')
    assert.equal(hitAccepted($('radio'), $('other')), false)
  })
})

test('deep hit test descends into open shadow roots and composed containment crosses the boundary', async () => {
  await withHelper('<my-el id="host"></my-el><div id="outside"></div>', (helper, doc) => {
    const host = doc.getElementById('host')!
    const root = host.attachShadow({ mode: 'open' })
    root.innerHTML = '<button id="inner"><span id="deep">Go</span></button>'
    const inner = root.getElementById('inner')!
    const deep = root.getElementById('deep')!
    Object.defineProperty(doc, 'elementFromPoint', { value: () => host, configurable: true })
    Object.defineProperty(root, 'elementFromPoint', { value: () => deep, configurable: true })
    const { deepElementFromPoint, hitAccepted, composedContains } = helper._obstructionInternals
    assert.equal(deepElementFromPoint(doc, 5, 5), deep, 'walks from the host into its shadow root')
    assert.equal(composedContains(host, deep), true)
    assert.equal(hitAccepted(inner, deep), true)
    assert.equal(hitAccepted(inner, host), true, 'host is a composed ancestor of the target')
    assert.equal(host.contains(inner), false, 'Node.contains does not cross the boundary (the old bug)')
    assert.equal(hitAccepted(doc.getElementById('outside')!, deep), false)
  })
})

test('deep hit test and acceptance work for nodes owned by a same-origin iframe document (other realm)', async () => {
  await withHelper('<iframe id="f"></iframe>', (helper, doc) => {
    const frame = doc.getElementById('f') as HTMLIFrameElement
    const frameDoc = frame.contentDocument!
    frameDoc.body.innerHTML = '<button id="inner"><span id="deep">Go</span></button>'
    const inner = frameDoc.getElementById('inner')!
    const deep = frameDoc.getElementById('deep')!
    assert.equal(inner instanceof (globalThis as { Element: typeof Element }).Element, false, 'jsdom gives the frame its own realm')
    Object.defineProperty(frameDoc, 'elementFromPoint', { value: () => deep, configurable: true })
    const { deepElementFromPoint, hitAccepted } = helper._obstructionInternals
    assert.equal(deepElementFromPoint(frameDoc, 5, 5), deep)
    assert.equal(hitAccepted(inner, deep), true)
  })
})

test('clickPrep accepts a shadow-host hit for a target inside the shadow root', async () => {
  await withHelper('<my-el id="host"></my-el>', async (helper, doc) => {
    const host = doc.getElementById('host')!
    const root = host.attachShadow({ mode: 'open' })
    root.innerHTML = '<button id="inner">Go</button>'
    // A shadow root without its own elementFromPoint (older engines) leaves the
    // hit at the host; the composed-ancestor rule must still accept it.
    Object.defineProperty(doc, 'elementFromPoint', { value: () => host, configurable: true })
    const res = await helper.performLocatorAction({ kind: 'css', value: '#inner' }, 'clickPrep') as Record<string, unknown>
    assert.equal(res.ok, true, JSON.stringify(res))
  })
})

test('visible click point is the centre of the largest on-screen fragment, not the bounding-box centre', async () => {
  await withHelper('<a id="wrapped">two line link</a><button id="half">Half</button><button id="off">Off</button>', (helper, doc, win) => {
    Object.defineProperty(win, 'innerWidth', { value: 800, configurable: true })
    Object.defineProperty(win, 'innerHeight', { value: 600, configurable: true })
    const { visibleLocalPointFor } = helper._obstructionInternals
    const wrapped = doc.getElementById('wrapped')!
    // Two line fragments; the bounding box centre (x=400,y=110) sits between
    // them on the parent, while the larger first fragment is where to click.
    ;(wrapped as Element & { getClientRects: () => Rect[] }).getClientRects = () => [rect(500, 100, 300, 20), rect(0, 120, 100, 20)]
    setRect(wrapped, rect(0, 100, 800, 40))
    assert.deepEqual(visibleLocalPointFor(wrapped), { x: 650, y: 110 })
    const half = doc.getElementById('half')!
    setRect(half, rect(700, 500, 400, 300))
    ;(half as Element & { getClientRects: () => Rect[] }).getClientRects = () => [rect(700, 500, 400, 300)]
    // Bounding-box centre (900, 650) is off screen; the visible part is not.
    assert.deepEqual(visibleLocalPointFor(half), { x: 750, y: 550 })
    const off = doc.getElementById('off')!
    setRect(off, rect(900, 700, 50, 50))
    ;(off as Element & { getClientRects: () => Rect[] }).getClientRects = () => [rect(900, 700, 50, 50)]
    assert.equal(visibleLocalPointFor(off), null)
  })
})

test('a hidden target inside a collapsed container reports the control that reveals it', async () => {
  await withHelper(`
    <button id="toggle" aria-expanded="false" aria-controls="panel">Filter Options</button>
    <div id="panel" style="display:none"><label><input type="checkbox" id="linux"> Linux</label></div>
    <details id="det"><summary id="sum">Advanced</summary><button id="adv">Apply</button></details>
    <button id="plain" style="display:none">Ghost</button>
  `, async (helper, doc) => {
    const { describeHiddenTarget, isHiddenForAria } = helper._obstructionInternals
    const hidden = describeHiddenTarget(doc.getElementById('linux')!)
    assert.equal(hidden?.recovery.kind, 'expand')
    assert.equal(hidden?.recovery.cssPath, '#toggle')
    assert.match(hiddenHint(hidden) ?? '', /collapsed container.*locator\("#toggle"\)\.click\(\)/)
    const details = describeHiddenTarget(doc.getElementById('adv')!)
    assert.equal(details?.reason, 'closed-details')
    assert.equal(details?.recovery.cssPath, '#sum')
    assert.equal(describeHiddenTarget(doc.getElementById('plain')!), null)
    assert.equal(isHiddenForAria(doc.getElementById('plain')!), true)
    assert.equal(isHiddenForAria(doc.getElementById('toggle')!), false)
    // clickPrep on the hidden checkbox carries the hint. jsdom has no layout,
    // so give the collapsed panel's input and label the empty boxes a real
    // display:none subtree would have.
    setRect(doc.getElementById('linux')!, rect(0, 0, 0, 0))
    setRect(doc.querySelector('#panel label')!, rect(0, 0, 0, 0))
    const res = await helper.performLocatorAction({ kind: 'css', value: '#linux' }, 'clickPrep') as Record<string, unknown>
    assert.equal(res.ok, false)
    assert.equal(res.error, 'element is not visible')
    assert.equal((res.hiddenTarget as { recovery?: { cssPath?: string } } | undefined)?.recovery?.cssPath, '#toggle')
  })
})

test('forced click on a covered target dispatches in-page instead of clicking the cover', async () => {
  await withHelper('<button id="target">Buy</button><div id="modal">cover</div>', async (helper, doc) => {
    const target = doc.getElementById('target')!
    let clicks = 0
    target.addEventListener('click', () => { clicks += 1 })
    Object.defineProperty(doc, 'elementFromPoint', { value: () => doc.getElementById('modal'), configurable: true })
    const blocked = await helper.performLocatorAction({ kind: 'css', value: '#target' }, 'clickPrep') as Record<string, unknown>
    assert.equal(blocked.ok, false)
    assert.match(String(blocked.error), /intercepts the click/)
    assert.equal(clicks, 0)
    const forced = await helper.performLocatorAction({ kind: 'css', value: '#target' }, 'clickPrep', { force: true }) as Record<string, unknown>
    assert.equal(forced.ok, true)
    assert.equal(forced.dispatched, true)
    assert.equal(clicks, 1, 'element.click() reached the covered button')
  })
})
