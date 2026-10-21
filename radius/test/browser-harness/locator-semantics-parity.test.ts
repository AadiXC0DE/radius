import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, VirtualConsole } from 'jsdom'

import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'
import { candidateHint, noMatchHint } from '../../src/main/features/browser-harness/user-runtime/locators/error-hints.ts'
import { describePartialCell } from '../../src/main/features/browser-harness/user-runtime/partial-cell.ts'

// Regression pins for the 2026-10-06 locator review (fleet-250-1006-r1 / arm B):
// getByLabel parity, aria-hidden explanations, candidate scoring, empty-tree
// marker, unnamed/clickable tree lines, truncation summary, inventory parity,
// and partial-cell wording. See tmp/fleet-1004-audit/locator-concerns-2026-10-06.md.

const quietConsole = new VirtualConsole()
quietConsole.on('jsdomError', () => {})

type Descriptor = Record<string, unknown>
type Candidate = { role: string; name: string; cssPath: string; elementHtml: string; ref?: string }
type NoMatch = {
  ok: false
  error: string
  candidates: Candidate[]
  noMatch: { wantedRole: string; wantedText: string; visibleRoleCount: number; hidden?: { count: number; under: string; cssPath: string }; indexRange?: { index: number; count: number } }
}
type Helper = {
  findLinks: (query?: { text?: string; href?: string }, limit?: number) => Array<{ text: string; name: string; href: string; ref?: string }>
  inspectPage: (options?: Record<string, unknown>) => { note: string; forms: Array<{ controls: Array<Record<string, unknown>> }>; links: Array<Record<string, unknown>>; buttons: Array<Record<string, unknown>> }
  _resolveInternals: { suggestCandidates: (d: Descriptor) => Candidate[]; describeNoMatch: (d: Descriptor) => NoMatch; searchCandidates: (d: Descriptor) => { candidates: Candidate[]; visibleRoleCount: number } }
  _axInternals: {
    axSnapshot: (options?: { maxChars?: number; root?: unknown; mode?: 'full' | 'diff' | 'auto' }) => { text: string; truncated: boolean; empty?: boolean }
    axNodeForRef: (ref: unknown) => Element | null
    resolve: (scope: ParentNode, descriptor: Descriptor) => Element[]
  }
}

// jsdom has no layout engine: give every element a box so visibility passes,
// except elements marked data-hidden-box.
function withHelper(html: string, run: (helper: Helper, doc: Document) => void) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { virtualConsole: quietConsole, url: 'https://fixture.test/page' })
  const g = globalThis as Record<string, unknown>
  const keys = ['window', 'document', 'location', 'CSS', 'WeakRef', 'Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'HTMLLabelElement']
  const prev: Record<string, unknown> = {}
  for (const key of keys) {
    prev[key] = g[key]
    g[key] = key === 'window' ? dom.window : key === 'WeakRef' ? (g.WeakRef ?? dom.window.WeakRef) : (dom.window as unknown as Record<string, unknown>)[key]
  }
  const proto = dom.window.Element.prototype as Element & { getBoundingClientRect: () => DOMRect }
  const original = proto.getBoundingClientRect
  proto.getBoundingClientRect = function (this: Element) {
    if (this.hasAttribute('data-hidden-box')) return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 } as DOMRect
    return { x: 10, y: 10, width: 100, height: 20, top: 10, left: 10, right: 110, bottom: 30 } as DOMRect
  }
  try {
    const helper = browserPageHelperFactory() as unknown as Helper
    run(helper, dom.window.document)
  } finally {
    proto.getBoundingClientRect = original
    for (const key of keys) g[key] = prev[key]
  }
}

// --- C1: getByLabel parity -------------------------------------------------

test('getByLabel matches an aria-label-only input (Playwright parity), not its placeholder', () => {
  withHelper('<input id="term" type="search" aria-label="Search IGN" placeholder="Search"><input id="other" aria-labelledby="lbl"><span id="lbl">Zip code</span>', (helper, doc) => {
    const byAria = helper._axInternals.resolve(doc, { kind: 'label', value: 'Search IGN' })
    assert.equal(byAria.length, 1)
    assert.equal(byAria[0].id, 'term')
    const byLabelledBy = helper._axInternals.resolve(doc, { kind: 'label', value: 'Zip code' })
    assert.deepEqual(byLabelledBy.map((node) => node.id), ['other'])
    // Substring default: "Search" matches "Search IGN"; exact does not; the placeholder alone never does.
    assert.equal(helper._axInternals.resolve(doc, { kind: 'label', value: 'Search' }).length, 1)
    assert.equal(helper._axInternals.resolve(doc, { kind: 'label', value: 'Search', exact: true }).length, 0)
  })
})

test('getByLabel still matches native <label> associations first', () => {
  withHelper('<label for="q">Keywords</label><input id="q"><label>Wrapped <input id="w"></label>', (helper, doc) => {
    assert.deepEqual(helper._axInternals.resolve(doc, { kind: 'label', value: 'Keywords' }).map((n) => n.id), ['q'])
    assert.deepEqual(helper._axInternals.resolve(doc, { kind: 'label', value: 'Wrapped' }).map((n) => n.id), ['w'])
  })
})

// --- C2: aria-hidden matches are explained, never suggested -----------------

test('describeNoMatch reports matches hidden under aria-hidden and keeps them out of the candidates', () => {
  withHelper(`
    <nav><a href="#back">Back In Stock</a> <a href="#sale">Sale and Clearance</a></nav>
    <div id="minicart" aria-hidden="true"><a id="checkout" href="#checkout">Checkout</a></div>
  `, (helper) => {
    const result = helper._resolveInternals.describeNoMatch({ kind: 'role', value: 'link', name: 'Checkout' })
    assert.equal(result.ok, false)
    assert.equal(result.noMatch.hidden?.count, 1)
    assert.match(result.noMatch.hidden?.under ?? '', /aria-hidden/)
    assert.equal(result.noMatch.hidden?.cssPath, '#checkout')
    assert.ok(!result.candidates.some((c) => c.name === 'Checkout'), 'the aria-hidden link must not be a candidate')
    const hint = noMatchHint(result.candidates, result.noMatch) ?? ''
    assert.match(hint, /1 match\(es\) exist but are hidden from the accessibility tree/)
    assert.match(hint, /locator\("#checkout"\)\.click\(\{ force: true \}\)/)
  })
})

// --- C3: candidate scoring ----------------------------------------------------

test('a regex name contributes its literal text to candidate scoring', () => {
  withHelper(`
    <a href="/h">Home Page Link</a>
    <a href="/1">MLB GM 3 TIED 1-1 Dodgers LAD Braves ATL</a>
    <a href="/2">UEFA NATIONS A3 England ENG Czechia CZE</a>
    <a id="mls" href="/mls"><img alt="MLS logo"> MLS</a>
  `, (helper) => {
    const result = helper._resolveInternals.describeNoMatch({ kind: 'role', value: 'link', namePattern: '^MLS$' })
    assert.equal(result.noMatch.wantedText, 'MLS')
    assert.deepEqual(result.candidates.map((c) => c.cssPath), ['#mls'])
    assert.equal(result.candidates[0].name, 'MLS logo MLS')
  })
})

test('a role match alone is not a candidate; the hint says nothing resembles the name', () => {
  withHelper('<a href="/h">Home Page Link</a><a href="/1">NBA</a><a href="/2">NFL</a>', (helper) => {
    const result = helper._resolveInternals.describeNoMatch({ kind: 'role', value: 'link', name: 'Credit Cards' })
    assert.deepEqual(result.candidates, [])
    assert.equal(result.noMatch.visibleRoleCount, 3)
    const hint = noMatchHint(result.candidates, result.noMatch) ?? ''
    assert.match(hint, /no visible link resembles "Credit Cards" \(3 visible links on the page\)/)
    assert.match(hint, /not an accessible name/)
  })
})

test('candidates carry the tree ref once the node has been shown, and the hint leads with it', () => {
  withHelper('<button id="cc">Credit Cards</button>', (helper) => {
    helper._axInternals.axSnapshot({ mode: 'full' })
    const result = helper._resolveInternals.describeNoMatch({ kind: 'role', value: 'link', name: 'Credit Cards', exact: true })
    assert.equal(result.candidates.length, 1)
    assert.match(result.candidates[0].ref ?? '', /^e\d+$/)
    const hint = candidateHint(result.candidates) ?? ''
    assert.match(hint, /button "Credit Cards" \[ref=e\d+\]/)
    assert.match(hint, /tab\.ax\.click\/fill\(ref\)/)
  })
})

// --- C6: nth out of range -------------------------------------------------------

test('an indexed locator past the end reports the current count and range', () => {
  withHelper('<div role="slider" tabindex="0">a</div><div role="slider" tabindex="0">b</div><div role="slider" tabindex="0">c</div>', (helper) => {
    const result = helper._resolveInternals.describeNoMatch({ kind: 'css', value: '[role="slider"]', index: 5 })
    assert.deepEqual(result.noMatch.indexRange, { index: 5, count: 3 })
    const hint = noMatchHint(result.candidates, result.noMatch) ?? ''
    assert.match(hint, /Index 5 is out of range: the locator matches 3 element\(s\) now \(valid indexes 0\.\.2\)/)
    assert.match(hint, /do not survive re-renders/)
  })
})

// --- C4: empty tree marker ---------------------------------------------------------

test('an empty walk yields the empty-tree marker instead of ""', () => {
  withHelper('', (helper) => {
    const snapshot = helper._axInternals.axSnapshot({ mode: 'full' })
    assert.equal(snapshot.empty, true)
    assert.match(snapshot.text, /^- \[empty tree: .*readyState=/)
    assert.match(snapshot.text, /Do not act on this snapshot/)
  })
})

// --- O2: unnamed interactive nodes and clickable text ----------------------------

test('an interactive node without an accessible name is marked [unnamed] with a hint', () => {
  withHelper('<form><input type="text" aria-label="Search"><button type="submit" data-selenium="topSearchButton"><svg></svg></button></form>', (helper) => {
    const { text } = helper._axInternals.axSnapshot({ mode: 'full' })
    assert.match(text, /- button \[unnamed; type=submit data-selenium="topSearchButton" icon-only\] \[ref=e\d+\]/)
  })
})

test('pointer-cursor leaf text without an interactive owner gets a clickable line with a ref', () => {
  withHelper(`
    <div role="slider" tabindex="0" aria-label="Distance slider from 5 to 100 miles">
      <span style="cursor: pointer" data-text="25m">25m</span>
      <span id="fifty" style="cursor: pointer" data-text="50m">50m</span>
    </div>
    <a href="/x"><span style="cursor: pointer">inside a link</span></a>
    <p><span style="cursor: pointer">${'x'.repeat(60)}</span></p>
  `, (helper) => {
    const { text } = helper._axInternals.axSnapshot({ mode: 'full' })
    const match = /- clickable "50m" \[ref=(e\d+)\]/.exec(text)
    assert.ok(match, `expected a clickable line for 50m in:\n${text}`)
    assert.equal(helper._axInternals.axNodeForRef(match![1])?.id, 'fifty')
    assert.doesNotMatch(text, /clickable "inside a link"/, 'text inside a link belongs to the link')
    assert.doesNotMatch(text, /clickable "x{60}/, 'long text is content, not a control')
    // The text is the line's name, not repeated as a child text line.
    assert.doesNotMatch(text, /clickable "50m" \[ref=e\d+\]: 50m/)
  })
})

// --- O3: truncation summary --------------------------------------------------------

test('a truncated tree names the omitted interactive roles and the first omitted region', () => {
  const paragraphs = Array.from({ length: 40 }, (_, i) => `<p>Paragraph ${i + 1} with some filler text to spend the character budget quickly.</p>`).join('')
  withHelper(`<main>${paragraphs}</main><section aria-label="Site search"><input type="search" aria-label="Search IGN"><button>Search</button><button>Clear</button></section>`, (helper) => {
    const { text, truncated } = helper._axInternals.axSnapshot({ mode: 'full', maxChars: 900 })
    assert.equal(truncated, true)
    const tail = text.split('\n').pop() ?? ''
    assert.match(tail, /^- \[truncated: \d+ more lines \(/)
    assert.match(tail, /1 searchbox/)
    assert.match(tail, /2 buttons/)
  })
})

// --- O1: inventory parity -------------------------------------------------------------

test('findLinks and inspect carry accessible names and tree refs; inspect no longer reports ariaLabel', () => {
  withHelper('<a id="mls" href="/mls"><img alt="MLS logo"> MLS</a><form><input id="term" aria-label="Search IGN" placeholder="Search"><button type="submit">Go</button></form>', (helper) => {
    const before = helper.findLinks({ text: 'MLS' })
    assert.equal(before[0].name, 'MLS logo MLS')
    assert.equal(before[0].ref, undefined, 'no ref before the node was shown in a tree')
    helper._axInternals.axSnapshot({ mode: 'full' })
    const after = helper.findLinks({ text: 'MLS' })
    assert.match(after[0].ref ?? '', /^e\d+$/)
    const inspected = helper.inspectPage()
    assert.match(inspected.note, /valid for this document load only/)
    const control = inspected.forms[0].controls.find((c) => c.id === 'term')!
    assert.equal(control.accessibleName, 'Search IGN')
    assert.equal(control.role, 'textbox')
    assert.ok(!('ariaLabel' in control), 'ariaLabel field removed')
    assert.match(String(control.ref), /^e\d+$/)
    assert.equal(inspected.links[0].name, 'MLS logo MLS')
    assert.equal(inspected.buttons[0].accessibleName, 'Go')
  })
})

// --- C5: partial-cell wording --------------------------------------------------------

test('describePartialCell names the completed click and the consumed control', () => {
  const summary = describePartialCell([
    { method: 'radiuswright.getByRole(["button",{"name":"Show 2 More"}]).click', status: 'returned' },
    { method: 'radiuswright.getByRole(["button",{"name":"Show 2 More"}]).innerText', status: 'threw', error: 'locator.innerText could not resolve a matching element.' },
  ], 'locator.innerText could not resolve a matching element.')
  assert.ok(summary)
  assert.match(summary!.message, /^Partial cell: 1 action completed before the failure and must NOT be repeated \(click on radiuswright\.getByRole\(\["button",\{"name":"Show 2 More"\}\]\)\)/)
  assert.match(summary!.message, /removed or replaced it/)
  assert.equal(summary!.consumedTarget, 'radiuswright.getByRole(["button",{"name":"Show 2 More"}])')
})

test('describePartialCell handles ax refs and a read of a different element', () => {
  const summary = describePartialCell([
    { method: 'tab.ax.click', status: 'returned', args: { value: ['e12'] } },
    { method: 'radiuswright.getByRole(["link",{"name":"Shopping Bag"}]).innerText', status: 'threw' },
  ], 'locator.innerText could not resolve a matching element.')
  assert.ok(summary)
  assert.deepEqual(summary!.completedActions, ['click on ref e12'])
  assert.match(summary!.message, /Only a read \(innerText\) failed after them/)
  assert.equal(summary!.consumedTarget, undefined)
})

test('describePartialCell returns null when nothing mutating completed', () => {
  assert.equal(describePartialCell([
    { method: 'tab.ax.get', status: 'returned' },
    { method: 'radiuswright.getByRole(["link"]).click', status: 'threw' },
  ], 'x'), null)
})
