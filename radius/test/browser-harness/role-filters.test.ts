import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, VirtualConsole } from 'jsdom'

import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'

const quietConsole = new VirtualConsole()
quietConsole.on('jsdomError', () => {})

type Descriptor = { kind: string; value: string } & Record<string, unknown>
type Helper = { performLocatorAction: (d: Descriptor, action: string, payload?: Record<string, unknown>) => Promise<unknown> }

const GLOBALS = ['window', 'document', 'CSS', 'Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'HTMLLabelElement', 'HTMLDetailsElement', 'HTMLOptionElement', 'HTMLOptGroupElement', 'HTMLSelectElement', 'Event', 'InputEvent', 'CustomEvent']

async function withHelper(html: string, run: (helper: Helper) => Promise<void>, { patchBox = false }: { patchBox?: boolean } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { virtualConsole: quietConsole })
  const g = globalThis as Record<string, unknown>
  const prev: Record<string, unknown> = {}
  for (const key of GLOBALS) {
    prev[key] = g[key]
    g[key] = key === 'window' ? dom.window : (dom.window as unknown as Record<string, unknown>)[key]
  }
  const proto = dom.window.Element.prototype as unknown as { getBoundingClientRect: () => DOMRect }
  const originalRect = proto.getBoundingClientRect
  if (patchBox) proto.getBoundingClientRect = () => ({ x: 0, y: 0, width: 10, height: 10, top: 0, left: 0, right: 10, bottom: 10, toJSON() {} } as DOMRect)
  try {
    await run(browserPageHelperFactory() as unknown as Helper)
  } finally {
    if (patchBox) proto.getBoundingClientRect = originalRect
    for (const key of GLOBALS) g[key] = prev[key]
  }
}

const count = (helper: Helper, descriptor: Descriptor) => helper.performLocatorAction(descriptor, 'count') as Promise<number>

test('getByRole state filters: checked / disabled / level', async () => {
  await withHelper(`
    <input type="checkbox" checked><input type="checkbox"><input type="checkbox" checked>
    <button disabled>a</button><button>b</button>
    <h2>one</h2><h2>two</h2><h3>three</h3>
  `, async (h) => {
    assert.equal(await count(h, { kind: 'role', value: 'checkbox' }), 3)
    assert.equal(await count(h, { kind: 'role', value: 'checkbox', checked: true }), 2)
    assert.equal(await count(h, { kind: 'role', value: 'checkbox', checked: false }), 1)
    assert.equal(await count(h, { kind: 'role', value: 'button', disabled: true }), 1)
    assert.equal(await count(h, { kind: 'role', value: 'button', disabled: false }), 1)
    assert.equal(await count(h, { kind: 'role', value: 'heading', level: 2 }), 2)
    assert.equal(await count(h, { kind: 'role', value: 'heading', level: 3 }), 1)
  })
})

test('getByRole state filters: pressed / expanded / selected', async () => {
  await withHelper(`
    <button aria-pressed="true">a</button><button aria-pressed="false">b</button><button>c</button>
    <button aria-expanded="true">x</button><button aria-expanded="false">y</button>
    <div role="listbox"><div role="option" aria-selected="true">o1</div><div role="option">o2</div></div>
  `, async (h) => {
    assert.equal(await count(h, { kind: 'role', value: 'button', pressed: true }), 1)
    assert.equal(await count(h, { kind: 'role', value: 'button', expanded: true }), 1)
    assert.equal(await count(h, { kind: 'role', value: 'button', expanded: false }), 1)
    assert.equal(await count(h, { kind: 'role', value: 'option', selected: true }), 1)
    assert.equal(await count(h, { kind: 'role', value: 'option', selected: false }), 1)
  })
})

test('getByAltText and getByTitle', async () => {
  await withHelper(`
    <img alt="A cat" src="x"><img alt="A dog" src="y">
    <span title="tooltip one">a</span><button title="tooltip one">b</button>
  `, async (h) => {
    assert.equal(await count(h, { kind: 'alttext', value: 'A cat' }), 1)
    assert.equal(await count(h, { kind: 'alttext', value: 'cat', exact: false }), 1, 'substring match')
    assert.equal(await count(h, { kind: 'alttext', value: 'cat', exact: true }), 0, 'exact match needs the full alt')
    assert.equal(await count(h, { kind: 'alttext', value: 'a', exact: false }), 2, 'case-insensitive substring matches both')
    assert.equal(await count(h, { kind: 'title', value: 'tooltip one' }), 2)
  })
})

test('filter({ has }) keeps only ancestors containing a sub-match', async () => {
  await withHelper(`
    <ul>
      <li id="a">plain</li>
      <li id="b"><button>go</button></li>
      <li id="c"><a href="#">link</a></li>
    </ul>
  `, async (h) => {
    assert.equal(await count(h, { kind: 'role', value: 'listitem' }), 3)
    assert.equal(await count(h, { kind: 'role', value: 'listitem', has: { kind: 'css', value: 'button' } }), 1)
    assert.equal(await count(h, { kind: 'css', value: 'li', has: { kind: 'role', value: 'link' } }), 1)
  })
})

test('selectOption rejects a disabled option', async () => {
  await withHelper(`
    <select id="s"><option value="a">A</option><option value="b" disabled>B</option></select>
  `, async (h) => {
    const ok = await h.performLocatorAction({ kind: 'css', value: '#s' }, 'selectOption', { value: 'a' }) as Record<string, unknown>
    assert.notEqual(ok.ok, false)
    const bad = await h.performLocatorAction({ kind: 'css', value: '#s' }, 'selectOption', { value: 'b' }) as Record<string, unknown>
    assert.equal(bad.ok, false)
    assert.equal(bad.error, 'option is disabled')
  }, { patchBox: true })
})

test('filter({ visible }) excludes hidden matches (box patched)', async () => {
  await withHelper(`
    <button id="v">visible</button>
    <button id="h" style="visibility:hidden">hidden</button>
  `, async (h) => {
    // getByRole skips ARIA-hidden elements by default (Playwright parity);
    // includeHidden restores them, and filter({ visible }) still works on top.
    assert.equal(await count(h, { kind: 'role', value: 'button' }), 1)
    assert.equal(await count(h, { kind: 'role', value: 'button', includeHidden: true }), 2)
    assert.equal(await count(h, { kind: 'role', value: 'button', includeHidden: true, visible: true }), 1)
    assert.equal(await count(h, { kind: 'role', value: 'button', includeHidden: true, visible: false }), 1)
  }, { patchBox: true })
})

test('getByRole excludes display:none, aria-hidden and closed-details elements but keeps visually hidden inputs', async () => {
  await withHelper(`
    <button id="a">A</button>
    <button id="b" style="display:none">B</button>
    <div aria-hidden="true"><button id="c">C</button></div>
    <details><summary>More</summary><button id="d">D</button></details>
    <label><input type="checkbox" id="e" style="position:absolute;width:1px;height:1px;clip:rect(0 0 0 0)"> E</label>
  `, async (h) => {
    assert.equal(await count(h, { kind: 'role', value: 'button' }), 1)
    assert.equal(await count(h, { kind: 'role', value: 'button', includeHidden: true }), 4)
    assert.equal(await count(h, { kind: 'role', value: 'checkbox' }), 1, 'a 1px clipped input is still in the tree')
  }, { patchBox: true })
})
