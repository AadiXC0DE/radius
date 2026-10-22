import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, VirtualConsole } from 'jsdom'

import {
  findElementsInPage,
  searchPageInPage,
} from '../../src/main/features/browser-harness/operations/page-query.ts'
import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'
import {
  buildReadonlyPageEvalSource,
  PAGE_READS_KEY,
  type PageReadSummary,
} from '../../src/main/features/browser-harness/page-session/page-eval-facade.ts'

const quietConsole = new VirtualConsole()
quietConsole.on('jsdomError', () => {})

const GLOBALS = ['window', 'document', 'location', 'CSS', 'Element', 'Node', 'NodeFilter', 'HTMLElement', 'HTMLInputElement', 'HTMLLabelElement', 'HTMLDetailsElement', 'Event', 'InputEvent', 'KeyboardEvent', 'MouseEvent', 'CustomEvent']

// jsdom has no layout: give every element a box from its `data-top` attribute
// (viewport-relative, 768 px tall viewport) and let `data-cover` name the
// element that sits on top of it at its centre point.
function withPage<T>(html: string, run: () => T): T {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { virtualConsole: quietConsole })
  const g = globalThis as Record<string, unknown>
  const prev: Record<string, unknown> = {}
  for (const key of GLOBALS) {
    prev[key] = g[key]
    g[key] = key === 'window' ? dom.window : (dom.window as unknown as Record<string, unknown>)[key]
  }
  const boxFor = (el: Element): DOMRect => {
    // As in a real layout engine, an element that is not rendered has no box.
    if (el.closest('[style*="display:none"]')) {
      return { x: 0, y: 0, left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, toJSON() {} } as DOMRect
    }
    const top = Number(el.closest('[data-top]')?.getAttribute('data-top') ?? 0)
    return { x: 20, y: top, left: 20, top, width: 200, height: 20, right: 220, bottom: top + 20, toJSON() {} } as DOMRect
  }
  dom.window.Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element) { return boxFor(this) }
  dom.window.Range.prototype.getBoundingClientRect = function getBoundingClientRect(this: Range) {
    return boxFor(this.startContainer.parentElement as Element)
  }
  dom.window.document.elementFromPoint = (_x: number, y: number) => {
    const under = Array.from(dom.window.document.querySelectorAll('[data-top]'))
      .find((el) => Math.abs(Number(el.getAttribute('data-top')) + 10 - y) < 1)
    const cover = under?.getAttribute('data-cover')
    return cover ? dom.window.document.querySelector(cover) : under ?? null
  }
  const restore = () => { for (const key of GLOBALS) g[key] = prev[key] }
  let result: T
  try {
    result = run()
  } catch (error) {
    restore()
    throw error
  }
  if (result instanceof Promise) return result.finally(restore) as T
  restore()
  return result
}

const PAGE = `
  <div id="modal">cookie banner</div>
  <p id="hero" data-top="100">Carry-on allowance: 7kg per passenger</p>
  <p id="covered" data-top="300" data-cover="#modal">Economy Light 7kg</p>
  <p id="fold" data-top="2900">Infants: 7kg checked</p>
  <p id="gone" data-top="120" style="display:none">Legacy fare 7kg</p>
`

test('searchPage reports where each match sat without changing the agent-facing result', () => {
  const data = withPage(PAGE, () => searchPageInPage('7kg', false, false, 20, null, 2))
  assert.equal(data.total, 3)
  assert.equal(data.has_more, true)
  // The agent still gets exactly the fields it got before.
  assert.equal(data.matches?.length, 2)
  for (const match of data.matches ?? []) {
    assert.deepEqual(Object.keys(match).sort(), ['char_position', 'context', 'element_path', 'match_text'])
  }
  assert.equal(data.matches?.[0].element_path, 'p#hero')

  const review = data.review
  assert.ok(review)
  assert.equal(review.counted, 3)
  assert.deepEqual(review.counts, { visible: 1, covered: 1, offscreen: 1 })
  assert.deepEqual(review.matches?.map((match) => [match.path, match.visibility]), [
    ['p#hero', 'visible'],
    ['p#covered', 'covered'],
    ['p#fold', 'offscreen'],
  ])
  assert.deepEqual(review.matches?.[2].rect, { x: 20, y: 2900, width: 200, height: 20 })
  assert.equal(review.viewport?.height, 768)
})

test('searchPage with no match still describes the read', () => {
  const data = withPage(PAGE, () => searchPageInPage('23kg', false, false, 20, null, 5))
  assert.equal(data.total, 0)
  assert.equal(data.review?.counted, 0)
  assert.deepEqual(data.review?.matches, [])
})

test('findElements classifies hidden and offscreen elements for review only', () => {
  const data = withPage(PAGE, () => findElementsInPage('p', null, 10, true))
  assert.equal(data.total, 4)
  for (const element of data.elements ?? []) {
    assert.deepEqual(Object.keys(element).sort(), ['children_count', 'index', 'tag', 'text'].filter((key) => key in element))
  }
  assert.deepEqual(data.review?.counts, { visible: 1, covered: 1, offscreen: 1, hidden: 1 })
  const hidden = data.review?.matches?.find((match) => match.path === 'p#gone')
  assert.equal(hidden?.visibility, 'hidden')
  assert.equal(hidden?.text, '')
})

type LocatorHelper = { performLocatorAction: (descriptor: Record<string, unknown>, action: string, payload?: Record<string, unknown>) => Promise<unknown> }

test('the locator helper returns reviewer context on the same reply without changing the value', async () => {
  await withPage(PAGE, async () => {
    const helper = browserPageHelperFactory() as unknown as LocatorHelper
    const plain = await helper.performLocatorAction({ kind: 'css', value: 'p' }, 'allTextContents')
    const reviewed = await helper.performLocatorAction({ kind: 'css', value: 'p' }, 'allTextContents', { __review: true }) as {
      __radiusReview: { read: { total: number; counts: Record<string, number>; matches: Array<{ path: string; visibility: string; text: string }> } }
      value: unknown
    }
    assert.deepEqual(reviewed.value, plain)
    assert.equal(reviewed.__radiusReview.read.total, 4)
    assert.deepEqual(
      reviewed.__radiusReview.read.matches.map((match) => [match.path, match.visibility]),
      [['p#hero', 'visible'], ['p#covered', 'covered'], ['p#fold', 'offscreen'], ['p#gone', 'hidden']],
    )
    assert.equal(reviewed.__radiusReview.read.matches[2].text, 'Infants: 7kg checked')
    const missing = await helper.performLocatorAction({ kind: 'css', value: '.nope' }, 'count', { __review: true }) as { __radiusReview: { read: { total: number } }; value: unknown }
    assert.equal(missing.value, 0)
    assert.equal(missing.__radiusReview.read.total, 0)
  })
})

test('a traced page script reports the elements it read and leaves the prototypes as it found them', async () => {
  const dom = new JSDOM(`<!doctype html><html><body>${PAGE}<input id="q" value="typed"></body></html>`, { virtualConsole: quietConsole, runScripts: 'outside-only' })
  const descriptorOf = () => Object.getOwnPropertyDescriptor(dom.window.Node.prototype, 'textContent')?.get
  const before = descriptorOf()
  const source = `() => ({
    fold: document.querySelector('#fold').textContent,
    gone: document.getElementById('gone').textContent,
    typed: document.querySelector('#q').value,
    href: document.querySelector('#hero').getAttribute('data-top'),
    page: document.body.textContent.length,
  })`
  const run = (traceReads: boolean) => dom.window.eval(buildReadonlyPageEvalSource({ source, sourceKind: 'function', serializedArgs: '[]', traceReads })) as Promise<unknown>
  const plain = await run(false)
  // Values come from the jsdom realm: compare them as data.
  const data = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
  const traced = data(await run(true)) as { [PAGE_READS_KEY]: PageReadSummary; value: unknown }
  assert.deepEqual(traced.value, data(plain))
  assert.equal(descriptorOf(), before, 'the textContent getter is restored')
  const reads = traced[PAGE_READS_KEY]
  assert.equal(reads.wholePage, true)
  assert.equal(reads.nodes, 4)
  assert.deepEqual(reads.kinds, { text: 3, value: 1, attribute: 1 })
  assert.deepEqual(reads.queries, [
    { selector: '#fold', count: 1 },
    { selector: '#gone', count: 1 },
    { selector: '#q', count: 1 },
    { selector: '#hero', count: 1 },
  ])
  assert.deepEqual(reads.matches.map((match) => match.path), ['p#fold', 'p#gone', 'input#q', 'p#hero'])
  // A value JSON would not carry inside an object is returned bare, untraced.
  const nan = await dom.window.eval(buildReadonlyPageEvalSource({ source: '() => Number("x")', sourceKind: 'function', serializedArgs: '[]', traceReads: true }))
  assert.equal(Number.isNaN(nan), true)
})
