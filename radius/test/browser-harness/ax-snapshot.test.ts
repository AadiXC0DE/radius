import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, VirtualConsole } from 'jsdom'

import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'
import {
  AX_TREE_PLACEHOLDER,
  browserHarnessToolResult,
  collectAxTrees,
  isModelObservation,
  redactedBrowserHarnessValue,
  toolText,
} from '../../src/main/lib/browser-use/redaction.ts'

const quietConsole = new VirtualConsole()
quietConsole.on('jsdomError', () => {})

type AxApi = {
  axSnapshot: (options?: { maxChars?: number; root?: unknown; mode?: 'full' | 'diff' | 'auto'; budgetMs?: number }) => { text: string; truncated: boolean; nodeCount: number; refCount: number; mode: 'full' | 'diff'; changed: number | null; empty?: boolean }
  axNodeForRef: (ref: unknown) => Element | null
  axRefFor: (node: Element) => string
  resolve: (scope: ParentNode, descriptor: { kind: string; value: string }) => Element[]
}

// jsdom has no layout engine: give every element a box so visibility passes,
// except elements we explicitly mark with data-hidden-box.
function withAx(html: string, run: (api: AxApi, doc: Document, helper: Record<string, unknown>) => void) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { virtualConsole: quietConsole })
  const g = globalThis as Record<string, unknown>
  const prev = { window: g.window, document: g.document, CSS: g.CSS, WeakRef: g.WeakRef }
  g.window = dom.window
  g.document = dom.window.document
  g.CSS = dom.window.CSS
  const proto = dom.window.Element.prototype as Element & { getBoundingClientRect: () => DOMRect }
  const original = proto.getBoundingClientRect
  proto.getBoundingClientRect = function (this: Element) {
    if (this.hasAttribute('data-hidden-box')) return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 } as DOMRect
    return { x: 10, y: 10, width: 100, height: 20, top: 10, left: 10, right: 110, bottom: 30 } as DOMRect
  }
  try {
    const helper = browserPageHelperFactory() as unknown as Record<string, unknown> & { _axInternals: AxApi }
    run(helper._axInternals, dom.window.document, helper)
  } finally {
    proto.getBoundingClientRect = original
    g.window = prev.window
    g.document = prev.document
    g.CSS = prev.CSS
  }
}

test('ax snapshot renders a nested role tree with refs on interactive elements and text in reading order', () => {
  withAx(`
    <nav aria-label="Primary">
      <a href="/docs">Docs</a>
      <button aria-expanded="false">Menu</button>
    </nav>
    <main>
      <h1>Welcome</h1>
      <p>Intro <b>text</b> here.</p>
      <form>
        <label for="q">Search</label>
        <input id="q" type="search" value="radius">
        <input type="checkbox" id="c" checked><label for="c">Remember</label>
        <select id="s"><option selected>Blue</option><option>Red</option></select>
        <button type="submit" disabled>Go</button>
      </form>
      <div aria-hidden="true"><button>Hidden</button></div>
      <div><button data-hidden-box>Zero box</button></div>
    </main>
  `, (api, doc) => {
    const snap = api.axSnapshot({ maxChars: 8000 })
    const lines = snap.text.split('\n')
    assert.equal(snap.truncated, false)
    assert.match(snap.text, /^- navigation "Primary" \[ref=e\d+\]:/m, 'landmark with name and container ref')
    assert.match(snap.text, /^  - link "Docs" \[ref=e\d+\]:\n    - \/url: /m, 'link nested under nav with url child')
    assert.match(snap.text, /^  - button "Menu" \[ref=e\d+\]/m)
    assert.match(snap.text, /^- main \[ref=e\d+\]:/m)
    assert.match(snap.text, /^  - heading "Welcome" \[level=1\]/m)
    assert.match(snap.text, /- paragraph: Intro text here\./m, 'inline text runs merge onto the paragraph line')
    assert.doesNotMatch(snap.text, /- text: Search/, 'label text that names a control is not repeated')
    assert.match(snap.text, /- searchbox "Search" \[value=6 chars\] \[ref=e\d+\]/m, 'input shows label name and value length, never the value')
    assert.doesNotMatch(snap.text, /radius/, 'typed value is not leaked')
    assert.match(snap.text, /- checkbox "Remember" \[checked\] \[ref=e\d+\]/m)
    assert.match(snap.text, /- combobox \[value="Blue"\] \[ref=e\d+\]/m, 'select shows the selected option')
    assert.match(snap.text, /- button "Go" \[disabled\] \[ref=e\d+\]/m)
    assert.doesNotMatch(snap.text, /Hidden/, 'aria-hidden subtree skipped')
    assert.doesNotMatch(snap.text, /Zero box/, 'zero-size element skipped')
    assert.ok(lines.every((line) => !/node_id|css:html/.test(line)), 'no CSS paths in the tree')
    assert.ok(snap.refCount >= 6)

    // Refs resolve back to the live element and are stable across snapshots.
    const match = snap.text.match(/- button "Menu" \[ref=(e\d+)\]/)
    assert.ok(match)
    const ref = match![1]
    const node = api.axNodeForRef(ref)
    assert.equal(node?.textContent, 'Menu')
    assert.deepEqual(api.resolve(doc, { kind: 'ref', value: ref }), [node])
    assert.deepEqual(api.resolve(doc, { kind: 'ref', value: `[ref=${ref}]` }), [node], 'bracketed form accepted')
    const again = api.axSnapshot({ maxChars: 8000 })
    assert.match(again.text, new RegExp(`- button "Menu" \\[ref=${ref}\\]`), 'ref stable across snapshots')
    assert.deepEqual(api.resolve(doc, { kind: 'ref', value: 'e9999' }), [], 'unknown ref resolves to nothing')

    // Scoping to a container ref.
    const navRef = snap.text.match(/- navigation "Primary" \[ref=(e\d+)\]/)![1]
    const scoped = api.axSnapshot({ root: navRef })
    assert.match(scoped.text, /^- navigation "Primary"/)
    assert.doesNotMatch(scoped.text, /Welcome/)
  })
})

test('ax snapshot truncates at the budget with an actionable marker and marks stale roots', () => {
  const items = Array.from({ length: 300 }, (_, i) => `<li><a href="/item/${i}">Item number ${i}</a></li>`).join('')
  withAx(`<ul>${items}</ul>`, (api) => {
    const snap = api.axSnapshot({ maxChars: 2000 })
    assert.equal(snap.truncated, true)
    assert.ok(snap.text.length <= 2000 + 220, `text stays near budget (${snap.text.length})`)
    // The notice now summarises the omitted interactive roles and the first omitted region.
    assert.match(snap.text, /\[truncated: \d+ more lines \(\d+ links omitted\); first omitted lines are inside region e\d+; call tab\.ax\.get\(\{ maxChars: 4000 \}\)/)
    const stale = api.axSnapshot({ root: 'e424242' })
    assert.match(stale.text, /stale or removed/)
  })
})

test('observations render to the model as the accessibility tree, not the control list', () => {
  const observation = {
    observedAt: '2026-09-19T00:00:00.000Z',
    tab: { id: 2, url: 'https://example.com/', title: 'Example' },
    url: 'https://example.com/',
    title: 'Example',
    viewport: { width: 1280, height: 800, deviceScaleFactor: 1, scrollX: 0, scrollY: 0 },
    ax: { text: '- main [ref=e1]:\n  - link "More" [ref=e2]', truncated: true, nodeCount: 3, refCount: 2 },
    activeElement: { tag: 'a', role: 'link', name: 'More', ref: 'e2', node_id: 'css:html > body > a', rect: { x: 1, y: 1, width: 1, height: 1 } },
    focusedElement: null,
    headings: [{ text: 'H' }],
    controls: [{ node_id: 'css:html > body > main > a', role: 'link', name: 'More', rect: {} }],
    dialogs: [{ ref: 'e9', role: 'dialog', name: 'Cookies', node_id: 'css:dialog', text: 'long text' }],
    popovers: [],
    toasts: [],
    text: 'SECRET_TEXT_BLOB',
    dom: { controls: ['DUP'] },
    visibleDom: { controls: ['DUP'], text: 'SECRET_TEXT_BLOB' },
  }
  assert.equal(isModelObservation(observation), true)
  const projected = redactedBrowserHarnessValue(observation) as Record<string, unknown>
  assert.equal(projected.ax, AX_TREE_PLACEHOLDER)
  assert.equal('controls' in projected, false)
  assert.equal('visibleDom' in projected, false)
  assert.equal('text' in projected, false)
  assert.deepEqual(projected.focus, { ref: 'e2', role: 'link', name: 'More' })
  assert.deepEqual(projected.dialogs, [{ ref: 'e9', role: 'dialog', name: 'Cookies', text: 'long text' }])
  assert.match(String(projected.axTruncated), /tab\.ax\.get/)

  const value = { ok: true, tab: observation.tab, observation, dom: observation.dom }
  const text = toolText(value)
  assert.doesNotMatch(text, /SECRET_TEXT_BLOB|css:html|DUP/)
  assert.match(text, /Accessibility tree \(act on refs with tab\.ax\.click\("eN"\) etc\.\):\n- main \[ref=e1\]:\n  - link "More" \[ref=e2\]/)
  assert.match(text, /dom omitted from model context/)
  assert.deepEqual(collectAxTrees({ nested: { deeper: [observation] } }), [observation.ax.text])

  const result = browserHarnessToolResult(value)
  assert.equal((result.details as Record<string, unknown>).observation, observation, 'details keep the full observation for UI and logs')
  assert.doesNotMatch(String((result.content[0] as { text: string }).text), /SECRET_TEXT_BLOB/)
})

test('a browser_run result that returns an observation object is projected the same way', () => {
  const observation = {
    observedAt: 'x', url: 'u', title: 't', ax: { text: '- button "Save" [ref=e5]', truncated: false, nodeCount: 1, refCount: 1 },
    activeElement: null, focusedElement: null, headings: [], controls: [{ node_id: 'css:big' }], dialogs: [], popovers: [], toasts: [], text: 'BLOB', dom: {}, visibleDom: { controls: [{ node_id: 'css:big' }] },
  }
  const text = toolText({ ok: true, result: { obs: observation, count: 3 } })
  assert.match(text, /"count":3/)
  assert.doesNotMatch(text, /css:big|BLOB/)
  assert.match(text, /- button "Save" \[ref=e5\]/)
})

test('auto mode returns the full tree first, then only added and removed lines with ancestor context', () => {
  withAx(`
    <main>
      <h1>Inbox</h1>
      <ul id="list">${Array.from({ length: 30 }, (_, i) => `<li><a href="/m/${i}">Mail ${i}</a></li>`).join('')}<li><a href="/m/first">First mail</a></li></ul>
      <button id="open">Open</button>
    </main>
  `, (api, doc) => {
    const first = api.axSnapshot({ mode: 'auto' })
    assert.equal(first.mode, 'full')
    assert.match(first.text, /- link "First mail"/)

    const unchanged = api.axSnapshot({ mode: 'auto' })
    assert.equal(unchanged.mode, 'diff')
    assert.equal(unchanged.changed, 0)
    assert.match(unchanged.text, /no accessibility-tree changes/)

    const list = doc.getElementById('list')!
    const li = doc.createElement('li'); li.innerHTML = '<a href="/m/2">Second mail</a>'; list.appendChild(li)
    doc.getElementById('open')!.remove()
    const diff = api.axSnapshot({ mode: 'auto' })
    assert.equal(diff.mode, 'diff')
    assert.match(diff.text, /^- \[changes since the previous snapshot: \+\d+ -\d+ lines/)
    assert.match(diff.text, /\n\+ {2,}- link "Second mail" \[ref=e\d+\]/, 'added link reported with +')
    assert.match(diff.text, /\n- {2,}- button "Open" \[ref=e\d+\]/, 'removed button reported with -')
    assert.match(diff.text, /\n {2,}- main \[ref=e\d+\]:/, 'unchanged ancestor kept as context')
    assert.doesNotMatch(diff.text, /First mail/, 'unchanged sibling not repeated')
    assert.ok(diff.changed! >= 2)

    const full = api.axSnapshot({ mode: 'full' })
    assert.equal(full.mode, 'full')
    assert.match(full.text, /Second mail/)
    // Scoped snapshots diff against their own root, not the page tree.
    const listRef = full.text.match(/- list \[ref=(e\d+)\]/)![1]
    const scoped = api.axSnapshot({ root: listRef, mode: 'auto' })
    assert.equal(scoped.mode, 'full', 'first scoped snapshot is full')
    assert.equal(api.axSnapshot({ root: listRef, mode: 'auto' }).changed, 0)
  })
})

test('a snapshot taken with updateBaseline: false does not move the agent\'s diff baseline', () => {
  withAx(`
    <main>
      <h1>Cart</h1>
      <button>Checkout</button>
    </main>
  `, (api, doc) => {
    const snapshot = api.axSnapshot as (options: { mode?: 'full' | 'diff' | 'auto'; updateBaseline?: boolean }) => { text: string; mode: string; changed: number | null }
    // The agent reads the tree once (full), then the page changes.
    assert.equal(snapshot({ mode: 'auto' }).mode, 'full')
    const extra = doc.createElement('button')
    extra.textContent = 'Apply coupon'
    doc.querySelector('main')!.appendChild(extra)

    // An evidence capture (observe with preserveAxBaseline) renders the current
    // tree but must not become the baseline the agent diffs against.
    const evidence = snapshot({ mode: 'full', updateBaseline: false })
    assert.match(evidence.text, /Apply coupon/)
    const diff = snapshot({ mode: 'auto' })
    assert.equal(diff.mode, 'diff')
    assert.equal((diff.changed ?? 0) > 0, true)
    assert.match(diff.text, /\+.*Apply coupon/)

    // The agent's own full read does move the baseline: the next diff is empty.
    doc.querySelector('main')!.appendChild(doc.createElement('hr'))
    snapshot({ mode: 'full' })
    assert.match(snapshot({ mode: 'auto' }).text, /no accessibility-tree changes/)
  })
})

test('ax snapshot stops at its wall-clock budget and returns a partial tree flagged as such', () => {
  // A wide tree with a budget so small the walk cannot finish: the result must
  // come back partial and honest instead of running until the cell dies.
  // 50 sections x 50 links stays under the per-parent child cap so the walk
  // really visits ~2,500 elements.
  const sections = Array.from({ length: 50 }, (_, s) => `<section aria-label="Group ${s}">${
    Array.from({ length: 50 }, (_, i) => `<a href="/item/${s}/${i}">Item ${s}-${i}</a>`).join('')
  }</section>`).join('')
  withAx(`<main><h1>Catalog</h1>${sections}</main>`, (api) => {
    const snapshot = api.axSnapshot({ maxChars: 60_000, budgetMs: 1 }) as ReturnType<AxApi['axSnapshot']> & { budgetExceeded?: boolean; elapsedMs?: number }
    assert.equal(snapshot.budgetExceeded, true)
    assert.equal(snapshot.truncated, true)
    assert.ok(snapshot.nodeCount > 0 && snapshot.nodeCount < 3000, `walk stopped early (${snapshot.nodeCount} nodes)`)
    assert.match(snapshot.text, /partial tree: the walk stopped after \d+ms \(time budget 50ms\)/)
    assert.match(snapshot.text, /tab\.ax\.get\(\{ budgetMs: 100 \}\)/)
    assert.ok(snapshot.text.startsWith('- main'), 'the visited prefix is still returned')
    // A budget-cut walk must not become the diff baseline.
    // The longest allowed budget, so a slow CI runner still finishes the walk.
    const next = api.axSnapshot({ maxChars: 60_000, mode: 'auto', budgetMs: 10_000 }) as ReturnType<AxApi['axSnapshot']> & { budgetExceeded?: boolean }
    assert.equal(next.mode, 'full')
    assert.equal(next.budgetExceeded, false)
  })
})

test('ax snapshot within budget reports elapsed time and no budget flag', () => {
  withAx(`<main><button>Go</button></main>`, (api) => {
    const snapshot = api.axSnapshot({ budgetMs: 10_000 }) as ReturnType<AxApi['axSnapshot']> & { budgetExceeded?: boolean; elapsedMs?: number }
    assert.equal(snapshot.budgetExceeded, false)
    assert.equal(typeof snapshot.elapsedMs, 'number')
    assert.doesNotMatch(snapshot.text, /partial tree/)
  })
})

test('a ref whose node was replaced by a re-render re-anchors to the equivalent element', () => {
  // fleet-50-1006-b-fixes-r1: 8 cells on 5 tasks used a ref from the previous
  // cell's tree 4–14 s earlier, same URL, and the framework had swapped the node.
  withAx(`
    <main>
      <ul id="results">
        <li><a href="/game/1">Arctica</a></li>
        <li><a href="/game/2">Kings Gambit</a></li>
      </ul>
      <button id="apply">Apply filters</button>
    </main>
  `, (api, doc, helper) => {
    const snapshot = api.axSnapshot({ mode: 'full' })
    const applyRef = /- button "Apply filters" \[ref=(e\d+)\]/.exec(snapshot.text)![1]
    const linkRef = /- link "Kings Gambit" \[ref=(e\d+)\]/.exec(snapshot.text)![1]
    // Re-render: replace the button and the whole list with equivalent nodes.
    const oldButton = doc.getElementById('apply')!
    const newButton = doc.createElement('button'); newButton.id = 'apply'; newButton.textContent = 'Apply filters'
    oldButton.replaceWith(newButton)
    const list = doc.getElementById('results')!
    list.innerHTML = '<li><a href="/game/1">Arctica</a></li><li><a href="/game/2">Kings Gambit</a></li>'
    assert.equal(api.axNodeForRef(applyRef), null, 'the WeakRef node is detached')
    // css-path re-anchor (same id) and role+name re-anchor (list rebuilt).
    const [button] = api.resolve(doc, { kind: 'ref', value: applyRef })
    assert.equal(button, newButton)
    const [link] = api.resolve(doc, { kind: 'ref', value: linkRef })
    assert.ok(link && link.textContent === 'Kings Gambit')
    // The ref now points at the new node for later actions too.
    assert.equal(api.axNodeForRef(applyRef), newButton)
    void helper
  })
})

test('a stale ref is not re-anchored when the equivalent element is ambiguous or gone', () => {
  withAx(`<main><a href="/a">Details</a></main>`, (api, doc) => {
    const snapshot = api.axSnapshot({ mode: 'full' })
    const ref = /- link "Details" \[ref=(e\d+)\]/.exec(snapshot.text)![1]
    const main = doc.querySelector('main')!
    // Two equivalent links now: guessing would click the wrong one.
    main.innerHTML = '<a href="/a">Details</a><a href="/b">Details</a>'
    assert.deepEqual(api.resolve(doc, { kind: 'ref', value: ref }), [])
    main.innerHTML = '<p>No links left</p>'
    assert.deepEqual(api.resolve(doc, { kind: 'ref', value: ref }), [])
  })
})

test('stale refs cannot rebind to a different destination or form-control identity', () => {
  for (const replacement of ['<a id="item" href="/other">Details</a>', '<button id="item" role="link">Details</button>', '<a id="other" href="/original">Details</a>']) {
    withAx('<main><a id="item" href="/original">Details</a></main>', (api, doc) => {
      const tree = api.axSnapshot({ mode: 'full' }).text
      const ref = /- link "Details" \[ref=(e\d+)\]/.exec(tree)![1]
      doc.querySelector('main')!.innerHTML = replacement
      assert.deepEqual(api.resolve(doc, { kind: 'ref', value: ref }), [], replacement)
    })
  }
})

test('a stale anonymous row action cannot move to a reordered or sole remaining item', () => {
  for (const replacement of [
    '<li>Beta<button>Delete</button></li><li>Alpha<button>Delete</button></li>',
    '<li>Beta<button>Delete</button></li>',
  ]) {
    withAx('<ul><li>Alpha<button>Delete</button></li><li>Beta<button>Delete</button></li></ul>', (api, doc) => {
      const ref = /- button "Delete" \[ref=(e\d+)\]/.exec(api.axSnapshot({ mode: 'full' }).text)![1]
      doc.querySelector('ul')!.innerHTML = replacement
      assert.deepEqual(api.resolve(doc, { kind: 'ref', value: ref }), [])
      assert.equal(api.axNodeForRef(ref), null)
    })
  }
})

test('duplicate explicit identities do not permit positional stale-ref recovery', () => {
  withAx('<main><button id="delete">Delete</button></main>', (api, doc) => {
    const ref = /- button "Delete" \[ref=(e\d+)\]/.exec(api.axSnapshot({ mode: 'full' }).text)![1]
    doc.querySelector('main')!.innerHTML = '<button id="delete">Delete</button><button id="delete">Delete</button>'
    assert.deepEqual(api.resolve(doc, { kind: 'ref', value: ref }), [])
  })
})

test('repeated empty snapshots during rerender stay pending and retain the last rendered baseline', () => {
  withAx('<main><p>before</p></main>', (api, doc) => {
    api.axSnapshot({ mode: 'full' })
    doc.body.innerHTML = ''
    for (let i = 0; i < 2; i += 1) {
      const pending = api.axSnapshot({ mode: 'auto' })
      assert.equal(pending.empty, true)
      assert.match(pending.text, /empty tree/)
      assert.doesNotMatch(pending.text, /no accessibility-tree changes/)
    }
    doc.body.innerHTML = '<main><p>rebuilt 1</p></main>'
    assert.match(api.axSnapshot({ mode: 'auto' }).text, /rebuilt 1/)
  })
})

// Chromium's Element.checkVisibility() is false for an element with no box of
// its own: display:none, but also display:contents, whose children still render.
// jsdom has neither layout nor checkVisibility, so model that rule here.
function withChromiumVisibility(html: string, run: (api: AxApi, doc: Document) => void) {
  withAx(html, (api, doc) => {
    const view = doc.defaultView!
    const elementProto = view.Element.prototype as unknown as { checkVisibility?: () => boolean }
    const rangeProto = view.Range.prototype as unknown as { getBoundingClientRect: () => DOMRect }
    const originalRangeRect = rangeProto.getBoundingClientRect
    elementProto.checkVisibility = function (this: Element) {
      for (let node: Element | null = this; node; node = node.parentElement) {
        const display = view.getComputedStyle(node).display
        if (display === 'none') return false
        if (node === this && display === 'contents') return false
      }
      return true
    }
    rangeProto.getBoundingClientRect = () => ({ x: 10, y: 10, width: 50, height: 12, top: 10, left: 10, right: 60, bottom: 22 } as DOMRect)
    try {
      run(api, doc)
    } finally {
      delete elementProto.checkVisibility
      rangeProto.getBoundingClientRect = originalRangeRect
    }
  })
}

test('content under a display:contents wrapper is in the tree (a page wrapped in one is not an empty tree)', () => {
  withChromiumVisibility(`
    <div id="main" style="display:contents" data-hidden-box>
      <div style="display:contents" data-hidden-box>
        <h1>Student living in New York City</h1>
        <a href="/us/ny/new-york-city/u/new-york-university">New York University (NYU)</a>
        <button>Is New York a safe city for students?</button>
      </div>
    </div>
  `, (api) => {
    const { text, refCount } = api.axSnapshot({ mode: 'full' })
    assert.doesNotMatch(text, /empty tree/)
    assert.match(text, /- heading "Student living in New York City" \[level=1\]/)
    assert.match(text, /- link "New York University \(NYU\)" \[ref=e\d+\]/)
    assert.match(text, /- button "Is New York a safe city for students\?" \[ref=e\d+\]/)
    assert.equal(refCount, 2)
  })
})

test('a display:contents element keeps its own role and ref when its children render', () => {
  withChromiumVisibility(`
    <ul>
      <li><a id="card" href="/p/willoughby" style="display:contents" data-hidden-box><span>Willoughby</span> <span>From $3,500</span></a></li>
    </ul>
    <div role="dialog" aria-label="All Filters" style="display:contents" data-hidden-box>
      <label><input type="checkbox" name="wifi_any"> Wifi</label>
    </div>
  `, (api, doc) => {
    const { text } = api.axSnapshot({ mode: 'full' })
    const card = text.match(/- link "Willoughby From \$3,500" \[ref=(e\d+)\]/)
    assert.ok(card, text)
    assert.equal(api.axNodeForRef(card![1]), doc.getElementById('card'))
    assert.match(text, /- dialog "All Filters"[^\n]*:\n\s+- checkbox "Wifi" \[ref=e\d+\]/)
  })
})

test('a visibility:hidden element is left out but a descendant that turns visibility back on is kept', () => {
  withChromiumVisibility(`
    <div style="visibility:hidden">
      <p>Hidden paragraph</p>
      <button>Hidden button</button>
      <div style="visibility:visible"><button>Shown button</button><p>Shown paragraph</p></div>
    </div>
  `, (api) => {
    const { text } = api.axSnapshot({ mode: 'full' })
    assert.match(text, /- button "Shown button" \[ref=e\d+\]/)
    assert.match(text, /Shown paragraph/)
    assert.doesNotMatch(text, /Hidden/)
  })
})

test('display:none subtrees and empty display:contents wrappers still produce nothing', () => {
  withChromiumVisibility(`
    <div style="display:none"><div style="display:contents"><button>Never rendered</button></div></div>
    <div style="display:contents" data-hidden-box></div>
    <button>Rendered</button>
  `, (api) => {
    const { text, refCount } = api.axSnapshot({ mode: 'full' })
    assert.match(text, /- button "Rendered"/)
    assert.doesNotMatch(text, /Never rendered/)
    assert.equal(refCount, 1)
  })
})

test('a hidden display:contents element keeps its role and text out, and still lets a re-shown descendant through', () => {
  withChromiumVisibility(`
    <main>
      <a href="/x" style="display:contents;visibility:hidden" data-hidden-box>Hidden link <span style="visibility:visible"><button>Shown inside</button></span></a>
    </main>
  `, (api) => {
    const { text } = api.axSnapshot({ mode: 'full' })
    assert.doesNotMatch(text, /Hidden link/)
    assert.doesNotMatch(text, /- link/)
    assert.match(text, /- button "Shown inside" \[ref=e\d+\]/)
  })
})

test('a large boxless subtree is answered once per element and cannot run past the cap', () => {
  // Nested wrappers around many empty boxless leaves: the worst case for a check
  // that re-scans its subtree per wrapper.
  const leaves = Array.from({ length: 1500 }, () => '<i style="display:contents" data-hidden-box></i>').join('')
  const nested = `<div style="display:contents" data-hidden-box>`.repeat(40) + leaves + '</div>'.repeat(40)
  withChromiumVisibility(`${nested}<button>After</button>`, (api, doc) => {
    const proto = doc.defaultView!.Element.prototype as unknown as { getBoundingClientRect: () => DOMRect }
    const original = proto.getBoundingClientRect
    let rectCalls = 0
    proto.getBoundingClientRect = function (this: Element) { rectCalls += 1; return original.call(this) }
    try {
      const { text } = api.axSnapshot({ mode: 'full' })
      assert.match(text, /- button "After"/)
      // One box read per walked node, never a re-scan of the subtree per wrapper.
      assert.ok(rectCalls < 8000, `box reads: ${rectCalls}`)
    } finally {
      proto.getBoundingClientRect = original
    }
  })
})

test('a walk stopped by the node cap with every emitted line kept still returns a tree', () => {
  const leaves = Array.from({ length: 6000 }, () => '<i style="display:contents" data-hidden-box></i>').join('')
  withChromiumVisibility(`<button>Before</button><div style="display:contents" data-hidden-box>${leaves}</div>`, (api) => {
    const { text, truncated } = api.axSnapshot({ mode: 'full' })
    assert.match(text, /- button "Before"/)
    assert.equal(truncated, true)
  })
})

test('a visible display:contents link keeps its line and ref when its content sits behind a hidden wrapper that a descendant re-shows', () => {
  withChromiumVisibility(`
    <a id="deep" href="/p/the-sophia" style="display:contents" data-hidden-box>
      <span style="display:contents;visibility:hidden" data-hidden-box><span style="visibility:visible">The Sophia</span></span>
    </a>
    <a id="boxed" href="/p/savoy-park" style="display:contents" data-hidden-box>
      <div style="visibility:hidden"><span style="visibility:visible">Savoy Park</span></div>
    </a>
  `, (api, doc) => {
    const { text } = api.axSnapshot({ mode: 'full' })
    const deep = text.match(/- link "The Sophia" \[ref=(e\d+)\]/)
    assert.ok(deep, text)
    assert.equal(api.axNodeForRef(deep![1]), doc.getElementById('deep'))
    // The name algorithm does not read through the hidden wrapper, so this link
    // is unnamed; it still has its line, its ref and its visible text.
    const boxed = text.match(/- link \[unnamed[^\n]*\[ref=(e\d+)\]:\n\s+- \/url: \/p\/savoy-park\n\s+- text: Savoy Park/)
    assert.ok(boxed, text)
    assert.equal(api.axNodeForRef(boxed![1]), doc.getElementById('boxed'))
  })
})

