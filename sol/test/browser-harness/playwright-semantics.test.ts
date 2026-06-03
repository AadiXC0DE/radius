import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, VirtualConsole } from 'jsdom'

import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'

// jsdom logs "Not implemented" for getComputedStyle(::before/::after); the
// pseudo-content path is a real-browser-only feature, so drop the noise.
const quietConsole = new VirtualConsole()
quietConsole.on('jsdomError', () => {})

type SemanticsApi = {
  isVisible: (node: Element) => boolean
  isDisabled: (node: Element) => boolean
  isReadonly: (node: Element) => boolean | 'error'
  checkedState: (node: Element) => boolean | 'mixed' | 'error'
  elementState: (node: Element, state: string) => { matches: boolean; received: string }
  roleFor: (node: Element) => string
  accessibleNameFor: (node: Element) => string
  selectedState: (node: Element) => boolean
  pressedState: (node: Element) => boolean | 'mixed'
  expandedState: (node: Element) => boolean | undefined
  levelFor: (node: Element) => number
  accessibleDescriptionFor: (node: Element) => string
}

// Instantiate the in-page factory against a jsdom document. The semantics read
// ownerDocument/computed style and (for accessible names) the global document,
// so both globals are set for the duration of the callback. Layout-dependent
// visibility is covered separately with a patched bounding box, since jsdom has
// no layout engine.
function withSemantics(html: string, run: (api: SemanticsApi, doc: Document) => void) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { virtualConsole: quietConsole })
  const g = globalThis as Record<string, unknown>
  const prev = { window: g.window, document: g.document, CSS: g.CSS }
  g.window = dom.window
  g.document = dom.window.document
  g.CSS = dom.window.CSS
  try {
    const helper = browserPageHelperFactory() as unknown as { _semanticsInternals: SemanticsApi }
    run(helper._semanticsInternals, dom.window.document)
  } finally {
    g.window = prev.window
    g.document = prev.document
    g.CSS = prev.CSS
  }
}

test('isDisabled: native disabled, fieldset, optgroup, aria inheritance', () => {
  withSemantics(`
    <button id="plain">a</button>
    <button id="nativedis" disabled>b</button>
    <fieldset disabled><legend><button id="inlegend">c</button></legend><button id="infieldset">d</button></fieldset>
    <select><optgroup disabled><option id="inoptgroup">e</option></optgroup></select>
    <div role="button" aria-disabled="true" id="ariadis">f</div>
    <div role="group" aria-disabled="true"><button id="inherits" role="menuitem">g</button></div>
  `, (api, doc) => {
    assert.equal(api.isDisabled(doc.getElementById('plain')!), false)
    assert.equal(api.isDisabled(doc.getElementById('nativedis')!), true)
    assert.equal(api.isDisabled(doc.getElementById('inlegend')!), false, 'control inside the legend stays enabled')
    assert.equal(api.isDisabled(doc.getElementById('infieldset')!), true)
    assert.equal(api.isDisabled(doc.getElementById('inoptgroup')!), true)
    assert.equal(api.isDisabled(doc.getElementById('ariadis')!), true)
    assert.equal(api.isDisabled(doc.getElementById('inherits')!), true, 'aria-disabled inherits to nested widget')
  })
})

test('isReadonly: form fields, aria roles, contenteditable, and non-editable', () => {
  withSemantics(`
    <input id="ro" readonly>
    <input id="rw">
    <div role="textbox" aria-readonly="true" id="ariaro"></div>
    <div contenteditable="true" id="ce"></div>
    <span id="plain">x</span>
  `, (api, doc) => {
    assert.equal(api.isReadonly(doc.getElementById('ro')!), true)
    assert.equal(api.isReadonly(doc.getElementById('rw')!), false)
    assert.equal(api.isReadonly(doc.getElementById('ariaro')!), true)
    assert.equal(api.isReadonly(doc.getElementById('ce')!), false)
    assert.equal(api.isReadonly(doc.getElementById('plain')!), 'error')
  })
})

test('checkedState: native, aria, mixed, and non-checkable', () => {
  withSemantics(`
    <input type="checkbox" id="checked" checked>
    <input type="checkbox" id="unchecked">
    <div role="switch" aria-checked="true" id="ariaon"></div>
    <div role="checkbox" aria-checked="mixed" id="mixed"></div>
    <button id="notcheckable">x</button>
  `, (api, doc) => {
    assert.equal(api.checkedState(doc.getElementById('checked')!), true)
    assert.equal(api.checkedState(doc.getElementById('unchecked')!), false)
    assert.equal(api.checkedState(doc.getElementById('ariaon')!), true)
    assert.equal(api.checkedState(doc.getElementById('mixed')!), 'mixed')
    assert.equal(api.checkedState(doc.getElementById('notcheckable')!), 'error')
  })
})

test('elementState: enabled/disabled/editable/checked/connected', () => {
  withSemantics(`
    <input id="editable">
    <input id="ro" readonly>
    <button id="disabled" disabled>x</button>
    <input type="checkbox" id="checked" checked>
    <span id="plain">y</span>
  `, (api, doc) => {
    assert.deepEqual(api.elementState(doc.getElementById('editable')!, 'editable'), { matches: true, received: 'editable' })
    assert.deepEqual(api.elementState(doc.getElementById('ro')!, 'editable'), { matches: false, received: 'readOnly' })
    assert.deepEqual(api.elementState(doc.getElementById('disabled')!, 'editable'), { matches: false, received: 'disabled' })
    assert.deepEqual(api.elementState(doc.getElementById('disabled')!, 'enabled'), { matches: false, received: 'disabled' })
    assert.deepEqual(api.elementState(doc.getElementById('checked')!, 'checked'), { matches: true, received: 'checked' })
    assert.equal(api.elementState(doc.getElementById('plain')!, 'editable').matches, false, 'non-editable element is not editable')

    const detached = doc.createElement('input')
    assert.deepEqual(api.elementState(detached, 'editable'), { matches: false, received: 'error:notconnected' })
    assert.deepEqual(api.elementState(detached, 'hidden'), { matches: true, received: 'hidden' }, 'detached counts as hidden')
  })
})

test('elementState editable follows a <label> to its control', () => {
  withSemantics(`
    <label id="lbl">Name <input id="field"></label>
  `, (api, doc) => {
    assert.equal(api.elementState(doc.getElementById('lbl')!, 'editable').matches, true, 'label resolves to its editable control')
  })
})

test('roleFor: explicit, implicit table, and presentation conflict', () => {
  withSemantics(`
    <a href="#" id="link">Home</a>
    <a id="nohref">x</a>
    <button id="btn">x</button>
    <div role="tab" id="tab">x</div>
    <nav id="nav"></nav>
    <ul id="ul"></ul>
    <input type="number" id="num">
    <input type="search" id="search">
    <section id="plainsection"></section>
    <section id="namedsection" aria-label="Intro"></section>
    <button role="presentation" id="prespres">x</button>
    <span role="presentation" id="presspan">x</span>
  `, (api, doc) => {
    assert.equal(api.roleFor(doc.getElementById('link')!), 'link')
    assert.equal(api.roleFor(doc.getElementById('nohref')!), '', 'anchor without href has no link role')
    assert.equal(api.roleFor(doc.getElementById('btn')!), 'button')
    assert.equal(api.roleFor(doc.getElementById('tab')!), 'tab')
    assert.equal(api.roleFor(doc.getElementById('nav')!), 'navigation')
    assert.equal(api.roleFor(doc.getElementById('ul')!), 'list')
    assert.equal(api.roleFor(doc.getElementById('num')!), 'spinbutton')
    assert.equal(api.roleFor(doc.getElementById('search')!), 'searchbox')
    assert.equal(api.roleFor(doc.getElementById('plainsection')!), '', 'section without a name is not a region')
    assert.equal(api.roleFor(doc.getElementById('namedsection')!), 'region', 'named section is a region')
    assert.equal(api.roleFor(doc.getElementById('prespres')!), 'button', 'presentation on a focusable button is overridden (conflict)')
    assert.equal(api.roleFor(doc.getElementById('presspan')!), 'presentation', 'presentation honored on a non-focusable span')
  })
})

test('accessibleNameFor: aria-label, labelledby, contents, native labels, alt, caption', () => {
  withSemantics(`
    <button id="arialabel" aria-label="Save changes">ignored</button>
    <button id="contents"><span>Add</span> to cart</button>
    <h2 id="h1" aria-labelledby="t1 t2"></h2><span id="t1">Hello</span><span id="t2">World</span>
    <label for="field">Email</label><input id="field">
    <img id="img" alt="A cat" src="x">
    <figure id="fig"><img src="x" alt=""><figcaption>Cap</figcaption></figure>
    <table id="tbl"><caption>Sales</caption></table>
    <input id="placeholder" placeholder="Search">
  `, (api, doc) => {
    assert.equal(api.accessibleNameFor(doc.getElementById('arialabel')!), 'Save changes')
    assert.equal(api.accessibleNameFor(doc.getElementById('contents')!), 'Add to cart')
    assert.equal(api.accessibleNameFor(doc.getElementById('h1')!), 'Hello World', 'aria-labelledby joins referenced text')
    assert.equal(api.accessibleNameFor(doc.getElementById('field')!), 'Email', 'native label association')
    assert.equal(api.accessibleNameFor(doc.getElementById('img')!), 'A cat')
    assert.equal(api.accessibleNameFor(doc.getElementById('fig')!), 'Cap', 'figure named by figcaption')
    assert.equal(api.accessibleNameFor(doc.getElementById('tbl')!), 'Sales', 'table named by caption')
    assert.equal(api.accessibleNameFor(doc.getElementById('placeholder')!), 'Search', 'placeholder is the name fallback')
  })
})

// jsdom has no layout, so getBoundingClientRect returns zeros and checkVisibility
// is absent. Patch a non-zero box so the style branches (visibility:hidden,
// display:contents recursion) are exercised deterministically. display:none and
// real geometry remain integration-only (see the eval rerun).
test('isVisible: style-driven branches (box patched; layout is integration-only)', () => {
  withSemantics(`
    <div id="plain">a</div>
    <div id="invisible" style="visibility:hidden">b</div>
    <div id="contents" style="display:contents"><span id="child">c</span></div>
    <div id="emptycontents" style="display:contents"></div>
  `, (api, doc) => {
    const proto = doc.defaultView!.Element.prototype as unknown as { getBoundingClientRect: () => DOMRect }
    const original = proto.getBoundingClientRect
    proto.getBoundingClientRect = () => ({ x: 0, y: 0, width: 10, height: 10, top: 0, left: 0, right: 10, bottom: 10, toJSON() {} } as DOMRect)
    try {
      assert.equal(api.isVisible(doc.getElementById('plain')!), true)
      assert.equal(api.isVisible(doc.getElementById('invisible')!), false, 'visibility:hidden is not visible')
      assert.equal(api.isVisible(doc.getElementById('contents')!), true, 'display:contents is visible via a visible child')
      assert.equal(api.isVisible(doc.getElementById('emptycontents')!), false, 'empty display:contents is not visible')
    } finally {
      proto.getBoundingClientRect = original
    }
  })
})

test('accessibleDescriptionFor: aria-describedby, aria-description, title', () => {
  withSemantics(`
    <button id="db" aria-describedby="d1 d2">Save</button><span id="d1">Saves</span><span id="d2">your work</span>
    <button id="ad" aria-description="inline desc">x</button>
    <button id="ti" title="tooltip desc">y</button>
    <button id="none">z</button>
  `, (api, doc) => {
    assert.equal(api.accessibleDescriptionFor(doc.getElementById('db')!), 'Saves your work')
    assert.equal(api.accessibleDescriptionFor(doc.getElementById('ad')!), 'inline desc')
    assert.equal(api.accessibleDescriptionFor(doc.getElementById('ti')!), 'tooltip desc')
    assert.equal(api.accessibleDescriptionFor(doc.getElementById('none')!), '')
  })
})

test('aria state predicates: selected / pressed / expanded / level', () => {
  withSemantics(`
    <select><option id="opt1" selected>A</option><option id="opt2">B</option></select>
    <div role="tab" aria-selected="true" id="tabsel">x</div>
    <div role="tab" id="tabunsel">y</div>
    <button aria-pressed="true" id="pressed">p</button>
    <button aria-pressed="mixed" id="pmixed">m</button>
    <button id="unpressed">u</button>
    <details open id="detopen"><summary>s</summary></details>
    <button aria-expanded="true" id="exp">e</button>
    <button aria-expanded="false" id="col">c</button>
    <h3 id="h3">H</h3>
    <div role="heading" aria-level="2" id="ariah">AH</div>
  `, (api, doc) => {
    assert.equal(api.selectedState(doc.getElementById('opt1')!), true)
    assert.equal(api.selectedState(doc.getElementById('opt2')!), false)
    assert.equal(api.selectedState(doc.getElementById('tabsel')!), true)
    assert.equal(api.selectedState(doc.getElementById('tabunsel')!), false)
    assert.equal(api.pressedState(doc.getElementById('pressed')!), true)
    assert.equal(api.pressedState(doc.getElementById('pmixed')!), 'mixed')
    assert.equal(api.pressedState(doc.getElementById('unpressed')!), false)
    assert.equal(api.expandedState(doc.getElementById('detopen')!), true)
    assert.equal(api.expandedState(doc.getElementById('exp')!), true)
    assert.equal(api.expandedState(doc.getElementById('col')!), false)
    assert.equal(api.levelFor(doc.getElementById('h3')!), 3)
    assert.equal(api.levelFor(doc.getElementById('ariah')!), 2)
    assert.deepEqual(api.elementState(doc.getElementById('tabsel')!, 'selected'), { matches: true, received: 'selected' })
    assert.deepEqual(api.elementState(doc.getElementById('pressed')!, 'pressed'), { matches: true, received: 'pressed' })
    assert.deepEqual(api.elementState(doc.getElementById('exp')!, 'expanded'), { matches: true, received: 'expanded' })
  })
})
