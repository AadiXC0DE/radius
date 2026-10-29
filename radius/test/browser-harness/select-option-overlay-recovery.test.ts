import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { JSDOM, VirtualConsole } from 'jsdom'

import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'
import { getBrowserPageSession, releaseBrowserPageSession } from '../../src/main/features/browser-harness/page-session/index.ts'
import { createBrowserRunLocator } from '../../src/main/features/browser-harness/user-runtime/locators/builder.ts'
import type { BrowserRunActionTraceEntry } from '../../src/main/features/browser-harness/user-runtime/action-trace.ts'

// Session-level fixture (same shape as initial-error-regressions.test.ts): the
// in-page helper runs against jsdom, the page session's CDP transport is never
// attached, and pointer dispatch is stubbed so tests can observe what the
// engine would have clicked. jsdom has no layout: every element gets a box at
// an x offset derived from document order, and `elementFromPoint` is a
// per-test function so overlays can be made to intercept the target.
let id = 990700
type Fixture = {
  dom: JSDOM
  doc: Document
  session: any
  helper: any
  locator: (selector: string, trace?: { recordAction?: (entry: BrowserRunActionTraceEntry) => Promise<void> | void }) => any
  rect: (node: Element) => { x: number; y: number; width: number; height: number }
  clicks: Array<{ x: number; y: number; hit: Element | null }>
  setHit: (fn: (x: number, y: number) => Element | null) => void
}
async function fixture(html: string, run: (f: Fixture) => Promise<void>) {
  const console = new VirtualConsole()
  console.on('jsdomError', () => {})
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { url: 'https://fixture.test/', virtualConsole: console })
  const globals = globalThis as Record<string, unknown>
  const previous = new Map<string, unknown>()
  for (const key of ['window', 'document', 'location', 'CSS', 'Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'HTMLLabelElement', 'HTMLDetailsElement', 'HTMLOptGroupElement', 'Event', 'InputEvent', 'KeyboardEvent', 'MouseEvent', 'CustomEvent']) {
    previous.set(key, globals[key])
    globals[key] = key === 'window' ? dom.window : (dom.window as any)[key]
  }
  const doc = dom.window.document
  const rect = (node: Element) => {
    const x = 10 + Array.from(doc.querySelectorAll('*')).indexOf(node) * 120
    return { x, y: 10, width: 100, height: 20, top: 10, left: x, right: x + 100, bottom: 30, toJSON() {} }
  }
  dom.window.Element.prototype.getBoundingClientRect = function () { return rect(this) as DOMRect }
  let hitAt: (x: number, y: number) => Element | null = (x) => Array.from(doc.querySelectorAll('*')).find((n) => Math.abs(rect(n).x + 50 - x) < 1) ?? null
  Object.defineProperty(doc, 'elementFromPoint', { configurable: true, value: (x: number, y: number) => hitAt(x, y) })
  const wc = Object.assign(new EventEmitter(), { id: ++id, isDestroyed: () => false, getZoomFactor: () => 1, getURL: () => 'https://fixture.test/', getTitle: () => 'Fixture', debugger: Object.assign(new EventEmitter(), { isAttached: () => false }) }) as any
  const helper = browserPageHelperFactory() as any
  const session = getBrowserPageSession(wc) as any
  session.helper.callHelper = async (method: string, args: any[] = []) => helper[method](...args)
  const clicks: Fixture['clicks'] = []
  // Emulate the browser delivering a pointer click to whatever is under the point.
  session.dispatchMouseClick = async ({ x, y }: { x: number; y: number }) => {
    const hit = hitAt(x, y)
    clicks.push({ x, y, hit })
    ;(hit as HTMLElement | null)?.click?.()
  }
  const locator = (selector: string, trace?: { recordAction?: (entry: BrowserRunActionTraceEntry) => Promise<void> | void }) => createBrowserRunLocator(
    wc,
    { kind: 'css', value: selector },
    trace ? { source: 'test', recordAction: trace.recordAction } : undefined,
  ) as any
  try {
    await run({ dom, doc, session, helper, locator, rect: (node) => rect(node), clicks, setHit: (fn) => { hitAt = fn } })
  } finally {
    releaseBrowserPageSession(wc)
    dom.window.close()
    for (const [key, value] of previous) globals[key] = value
  }
}

// --- selectOption contract -------------------------------------------------

test('selectOption sets a native select hidden behind a custom dropdown', async () => {
  await fixture(`
    <div class="custom-select" role="button">Year from</div>
    <select id="ddlYearMin" style="display:none"><option value="">Any</option><option value="2023">2023</option><option value="2024">2024</option></select>
  `, async ({ doc, locator }) => {
    const select = doc.getElementById('ddlYearMin') as HTMLSelectElement
    let changes = 0
    select.addEventListener('change', () => { changes += 1 })
    const result = await locator('#ddlYearMin').selectOption('2024')
    assert.equal(select.value, '2024')
    assert.equal(changes, 1)
    assert.deepEqual(result.selected, ['2024'])
    assert.deepEqual(result.selectedLabels, ['2024'])
  })
})

test('selectOption accepts { label }, { index } and arrays on a multiple select', async () => {
  await fixture(`
    <select id="sort"><option value="BR">Best Rated</option><option value="BS">Best Sellers</option></select>
    <select id="multi" multiple><option value="a">Alpha</option><option value="b">Beta</option><option value="c">Gamma</option></select>
  `, async ({ doc, locator }) => {
    await locator('#sort').selectOption({ label: 'Best Sellers' })
    assert.equal((doc.getElementById('sort') as HTMLSelectElement).value, 'BS')
    await locator('#sort').selectOption({ label: 'best rated' })
    assert.equal((doc.getElementById('sort') as HTMLSelectElement).value, 'BR')
    await locator('#sort').selectOption({ index: 1 })
    assert.equal((doc.getElementById('sort') as HTMLSelectElement).value, 'BS')
    const multi = await locator('#multi').selectOption(['a', { label: 'Gamma' }])
    assert.deepEqual(multi.selected, ['a', 'c'])
    await assert.rejects(locator('#sort').selectOption(['BR', 'BS']), /select is single-choice; pass one option, not 2/)
  })
})

test('selectOption on an ARIA combobox explains it is not a <select>', async () => {
  await fixture(`
    <div id="combo" role="combobox" aria-label="Sort By" aria-expanded="false">Best Match</div>
  `, async ({ locator }) => {
    await assert.rejects(
      locator('#combo').selectOption({ label: 'Best Sellers' }),
      /locator\.selectOption selectOption target is <div id="combo" role="combobox"[^>]*>, not a <select>; use tab\.radiuswright\.setCombobox\(locator, text, \{ choose \}\) or click the option/,
    )
  })
})

test('selectOption with no matching option lists the options that exist', async () => {
  await fixture(`
    <select id="s"><option value="a">Alpha</option><option value="b">Beta</option></select>
  `, async ({ locator }) => {
    await assert.rejects(
      locator('#s').selectOption('zzz'),
      /no option matches "zzz"; options: Alpha \(value=a\), Beta \(value=b\)/,
    )
    await assert.rejects(locator('#s').selectOption({ label: 'Delta' }), /no option matches label "Delta"; options: /)
  })
})

// --- overlay dismiss inside the operation ---------------------------------

test('a click intercepted by a dismissable overlay dismisses it, retries once, and records the recovery', async () => {
  await fixture(`
    <button id="go">Go</button>
    <div id="modal" role="dialog" style="position:fixed"><button id="x" aria-label="Close">×</button><div id="cover">Sign up for offers</div></div>
  `, async ({ doc, locator, clicks, setHit, rect }) => {
    const go = doc.getElementById('go')!
    const modal = doc.getElementById('modal')!
    const defaultHit = (x: number) => Array.from(doc.querySelectorAll('*')).find((n) => Math.abs(rect(n).x + 50 - x) < 1) ?? null
    setHit((x) => {
      const hit = defaultHit(x)
      // While the modal is open it covers the target.
      return hit === go && modal.isConnected ? doc.getElementById('cover') : hit
    })
    // The close control removes the modal when it is clicked.
    doc.getElementById('x')!.addEventListener('click', () => modal.remove())
    const entries: BrowserRunActionTraceEntry[] = []
    await locator('#go', { recordAction: (entry) => { entries.push(entry) } }).click()
    assert.equal(modal.isConnected, false, 'overlay dismissed')
    assert.equal(clicks[0]?.hit?.id, 'x', 'the engine clicked the close control first')
    assert.equal(entries.length, 1)
    assert.equal(entries[0].ok, true)
    assert.ok(Array.isArray(entries[0].recovery), 'recovery recorded on the trace')
    assert.equal(entries[0].recovery![0].kind, 'dismissed-overlay')
    assert.equal(entries[0].recovery![0].cssPath, '#x')
    assert.equal(entries[0].recovery![0].overlay, '#cover')
    // Last pointer dispatch landed on the target itself.
    assert.equal(clicks.at(-1)?.hit, go)
  })
})

test('a transparent fixed overlay with no close control is not blindly dismissed; the hint still names it', async () => {
  await fixture(`
    <button id="go">Go</button>
    <div id="headerOverlay" style="position:fixed"></div>
  `, async ({ doc, locator, clicks, setHit, rect }) => {
    const go = doc.getElementById('go')!
    const defaultHit = (x: number) => Array.from(doc.querySelectorAll('*')).find((n) => Math.abs(rect(n).x + 50 - x) < 1) ?? null
    setHit((x) => (defaultHit(x) === go ? doc.getElementById('headerOverlay') : defaultHit(x)))
    const entries: BrowserRunActionTraceEntry[] = []
    await assert.rejects(
      locator('#go', { recordAction: (entry) => { entries.push(entry) } }).click(),
      /intercepted by locator\("#headerOverlay"\).*force: true/,
    )
    assert.equal(clicks.length, 0, 'nothing was clicked on the agent\'s behalf')
    assert.equal(entries[0].recovery, undefined)
    assert.equal(doc.getElementById('headerOverlay')!.isConnected, true)
  })
})

test('an overlay iframe that keeps intercepting is hidden after its close control is tried', async () => {
  await fixture(`
    <button id="go">Go</button>
    <iframe id="promo" title="Sign Up via Text for Offers"></iframe>
  `, async ({ doc, locator, setHit, rect }) => {
    const go = doc.getElementById('go')!
    const promo = doc.getElementById('promo') as HTMLIFrameElement
    // Same-origin creative with a close button whose handler does nothing
    // (the widget ignores synthetic clicks), as seen on the Attentive popup.
    promo.contentDocument!.body.innerHTML = '<button id="inner-close" aria-label="Close">×</button><div>GET 15% OFF</div>'
    const innerProto = promo.contentWindow!.Element.prototype as any
    innerProto.getBoundingClientRect = () => ({ x: 0, y: 0, width: 50, height: 20, top: 0, left: 0, right: 50, bottom: 20, toJSON() {} })
    let innerClicks = 0
    promo.contentDocument!.getElementById('inner-close')!.addEventListener('click', () => { innerClicks += 1 })
    const defaultHit = (x: number) => Array.from(doc.querySelectorAll('*')).find((n) => Math.abs(rect(n).x + 50 - x) < 1) ?? null
    setHit((x) => {
      const hit = defaultHit(x)
      const frameShown = promo.style.display !== 'none'
      return hit === go && frameShown ? promo : hit
    })
    const entries: BrowserRunActionTraceEntry[] = []
    await locator('#go', { recordAction: (entry) => { entries.push(entry) } }).click()
    assert.equal(innerClicks, 1, 'the close control inside the frame was tried first')
    assert.equal(promo.style.display, 'none', 'the frame was hidden when it kept intercepting')
    assert.equal(promo.getAttribute('data-radius-hidden-overlay'), 'true')
    const kinds = entries[0].recovery!.map((step) => step.kind)
    assert.deepEqual(kinds, ['dismissed-overlay-frame', 'hid-overlay-frame'])
  })
})

test('a dialog that re-opens after dismissal gets one recovery attempt, then an honest error', async () => {
  await fixture(`
    <button id="go">Go</button>
    <div id="modal" role="dialog" style="position:fixed"><button id="x" aria-label="Close">×</button><div id="cover">Promo</div></div>
  `, async ({ doc, locator, clicks, setHit, rect }) => {
    const go = doc.getElementById('go')!
    const modalHtml = doc.getElementById('modal')!.outerHTML
    let dismissals = 0
    const wireClose = () => doc.getElementById('x')!.addEventListener('click', () => {
      dismissals += 1
      doc.getElementById('modal')!.remove()
      // Re-open immediately: the site shows the promo again.
      doc.body.insertAdjacentHTML('beforeend', modalHtml)
      wireClose()
    })
    wireClose()
    const defaultHit = (x: number) => Array.from(doc.querySelectorAll('*')).find((n) => Math.abs(rect(n).x + 50 - x) < 1) ?? null
    setHit((x) => (defaultHit(x) === go && doc.getElementById('modal') ? doc.getElementById('cover') : defaultHit(x)))
    const entries: BrowserRunActionTraceEntry[] = []
    await assert.rejects(
      locator('#go', { recordAction: (entry) => { entries.push(entry) } }).click(),
      /Overlay dismiss was attempted inside this action \(dismissed-overlay #x\) but the target is still intercepted\..*An overlay is covering the target/,
    )
    assert.equal(dismissals, 1, 'exactly one dismiss attempt')
    assert.equal(entries[0].recovery!.length, 1)
    assert.ok(!clicks.some((click) => click.hit === go), 'the target itself was never clicked')
  })
})
