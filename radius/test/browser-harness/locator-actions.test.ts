import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, VirtualConsole } from 'jsdom'

import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'
import { obstructionHint, candidateHint } from '../../src/main/features/browser-harness/user-runtime/locators/error-hints.ts'

const quietConsole = new VirtualConsole()
quietConsole.on('jsdomError', () => {})

type Recovery = { kind: string; cssPath?: string; elementHtml?: string }
type HitTarget = { cssPath: string; elementHtml: string; role: string; name: string; recovery: Recovery }
type Candidate = { role: string; name: string; cssPath: string; elementHtml: string }
type CompactObservation = { url: string; title: string; focused: unknown; controlCount: number; controls: Array<{ node_id: string; role: string; name: string }>; dialogs: unknown[] }
type Helper = {
  performLocatorAction: (
    descriptor: Record<string, unknown>,
    action: string,
    payload?: Record<string, unknown>,
  ) => Promise<unknown>
  compactObserve: () => CompactObservation
  findLinks: (query?: { text?: string; href?: string }, limit?: number) => Array<{ text: string; href: string; node_id: string; cssPath: string }>
  searchText: (query: string, limit?: number) => Array<{ node_id: string; cssPath: string; text: string }>
  parseHtml: (html: string) => { title?: string; links?: Array<{ text: string; href: string }>; text?: string; error?: string }
  _obstructionInternals: {
    describeHitTarget: (target: Element) => HitTarget
  }
  _resolveInternals: {
    suggestCandidates: (descriptor: Record<string, unknown>) => Candidate[]
  }
}

// Run an action against a jsdom document. patchBox installs a non-zero bounding
// box on Element so performLocatorPrep's geometry/visibility gates pass (jsdom
// has no layout); the editable/checked logic under test is attribute-driven.
async function withHelper(
  html: string,
  run: (helper: Helper, doc: Document) => Promise<void>,
  { patchBox = false }: { patchBox?: boolean } = {},
) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { virtualConsole: quietConsole })
  const g = globalThis as Record<string, unknown>
  // The in-page factory references DOM globals (constructors used in instanceof
  // checks and event construction) that exist in a real browser; mirror the
  // ones the action paths touch from the jsdom window.
  const globalKeys = ['window', 'document', 'location', 'CSS', 'Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'HTMLLabelElement', 'HTMLDetailsElement', 'Event', 'InputEvent', 'DragEvent', 'KeyboardEvent', 'MouseEvent', 'CustomEvent']
  const prev: Record<string, unknown> = {}
  for (const key of globalKeys) {
    prev[key] = g[key]
    g[key] = key === 'window' ? dom.window : (dom.window as unknown as Record<string, unknown>)[key]
  }
  const proto = dom.window.Element.prototype as unknown as { getBoundingClientRect: () => DOMRect }
  const originalRect = proto.getBoundingClientRect
  if (patchBox) {
    proto.getBoundingClientRect = () => ({ x: 0, y: 0, width: 10, height: 10, top: 0, left: 0, right: 10, bottom: 10, toJSON() {} } as DOMRect)
  }
  try {
    const helper = browserPageHelperFactory() as unknown as Helper
    await run(helper, dom.window.document)
  } finally {
    if (patchBox) proto.getBoundingClientRect = originalRect
    for (const key of globalKeys) g[key] = prev[key]
  }
}

test('fill on a readonly input reports "element is not editable"', async () => {
  await withHelper('<input id="ro" readonly>', async (helper) => {
    const res = await helper.performLocatorAction({ kind: 'css', value: '#ro' }, 'fill', { value: 'x' }) as Record<string, unknown>
    assert.equal(res.ok, false)
    assert.equal(res.error, 'element is not editable')
  })
})

test('fill on a disabled input reports "element is not enabled"', async () => {
  await withHelper('<input id="dis" disabled>', async (helper) => {
    const res = await helper.performLocatorAction({ kind: 'css', value: '#dis' }, 'fill', { value: 'x' }) as Record<string, unknown>
    assert.equal(res.ok, false)
    assert.equal(res.error, 'element is not enabled')
  })
})

test('fill on an editable input sets the value', async () => {
  await withHelper('<input id="ok">', async (helper, doc) => {
    const res = await helper.performLocatorAction({ kind: 'css', value: '#ok' }, 'fill', { value: 'hello' }) as Record<string, unknown>
    assert.equal(res.ok, true)
    assert.equal((doc.getElementById('ok') as HTMLInputElement).value, 'hello')
  }, { patchBox: true })
})

test('fill and clear work on contenteditable rich-editor surfaces', async () => {
  await withHelper('<div id="editor" contenteditable="true">old text</div>', async (helper, doc) => {
    const filled = await helper.performLocatorAction({ kind: 'css', value: '#editor' }, 'fill', { value: 'hello rich editor' }) as Record<string, unknown>
    assert.equal(filled.ok, true)
    assert.equal(doc.getElementById('editor')?.textContent, 'hello rich editor')

    const cleared = await helper.performLocatorAction({ kind: 'css', value: '#editor' }, 'clear') as Record<string, unknown>
    assert.equal(cleared.ok, true)
    assert.equal(doc.getElementById('editor')?.textContent, '')
  }, { patchBox: true })
})

test('hoverPrep resolves an actionable point without focusing the target', async () => {
  await withHelper('<button id="menu">Open menu</button>', async (helper, doc) => {
    Object.defineProperty(doc, 'elementFromPoint', {
      value: () => doc.getElementById('menu'),
      configurable: true,
    })
    const res = await helper.performLocatorAction({ kind: 'css', value: '#menu' }, 'hoverPrep') as Record<string, unknown>
    assert.equal(res.ok, true)
    assert.equal((res.point as { x?: unknown; y?: unknown }).x, 5)
    assert.notEqual(doc.activeElement, doc.getElementById('menu'))
  }, { patchBox: true })
})

// check()/uncheck() now run in the page session (real click, state re-read
// after the input round trip); the in-page half is the state probe.
test('checkedStateInfo reports the control state, following a label to its control', async () => {
  await withHelper('<label id="lbl" for="cb">Terms</label><input type="checkbox" id="cb"><input type="radio" id="r" checked><div id="sw" role="switch" aria-checked="true"></div>', async (helper, doc) => {
    const unchecked = await helper.performLocatorAction({ kind: 'css', value: '#cb' }, 'checkedStateInfo') as Record<string, unknown>
    assert.deepEqual({ ok: unchecked.ok, state: unchecked.state, isRadio: unchecked.isRadio }, { ok: true, state: 'unchecked', isRadio: false })
    const viaLabel = await helper.performLocatorAction({ kind: 'css', value: '#lbl' }, 'checkedStateInfo') as Record<string, unknown>
    assert.equal(viaLabel.state, 'unchecked')
    ;(doc.getElementById('cb') as HTMLInputElement).checked = true
    const checked = await helper.performLocatorAction({ kind: 'css', value: '#cb' }, 'checkedStateInfo') as Record<string, unknown>
    assert.equal(checked.state, 'checked')
    const radio = await helper.performLocatorAction({ kind: 'css', value: '#r' }, 'checkedStateInfo') as Record<string, unknown>
    assert.deepEqual({ state: radio.state, isRadio: radio.isRadio }, { state: 'checked', isRadio: true })
    const aria = await helper.performLocatorAction({ kind: 'css', value: '#sw' }, 'checkedStateInfo') as Record<string, unknown>
    assert.equal(aria.state, 'checked')
    const plain = await helper.performLocatorAction({ kind: 'css', value: 'label' }, 'checkedStateInfo') as Record<string, unknown>
    assert.equal(plain.state, 'checked', 'label follows to its (now checked) control')
  }, { patchBox: true })
})

test('clickPrep on a visually hidden checkbox uses its label as the pointer surface', async () => {
  await withHelper(
    '<label id="lbl"><input type="checkbox" id="cb" style="display:none"><span id="box">☐</span> Terms</label>',
    async (helper, doc) => {
      const label = doc.getElementById('lbl')!
      Object.defineProperty(doc, 'elementFromPoint', { value: () => doc.getElementById('box'), configurable: true })
      const res = await helper.performLocatorAction({ kind: 'css', value: '#cb' }, 'clickPrep') as Record<string, unknown>
      assert.equal(res.ok, true, JSON.stringify(res))
      assert.equal(res.nodeId, 'css:#cb', 'the reported target is still the input')
      assert.ok(label)
    },
    { patchBox: true },
  )
})

// Obstruction hint: when an overlay intercepts a click, the engine describes
// the intercepting element and finds a dismiss control within the overlay
// surface, and the user-runtime folds that into an actionable error hint.
test('describeHitTarget surfaces a dismiss control for a real overlay', async () => {
  await withHelper(
    '<div id="modal" role="dialog"><button id="x" aria-label="Close">×</button><div id="cover">overlay</div></div>',
    async (helper, doc) => {
      const hit = helper._obstructionInternals.describeHitTarget(doc.getElementById('cover')!)
      assert.equal(hit.cssPath, '#cover')
      assert.equal(hit.recovery.kind, 'dismiss')
      assert.equal(hit.recovery.cssPath, '#x')
    },
    { patchBox: true },
  )
})

test('describeHitTarget suggests clicking through a cover element (control visual layer)', async () => {
  await withHelper(
    '<label id="lab"><input type="radio" id="r"><span id="cover" class="radio-inner">Option</span></label>',
    async (helper, doc) => {
      const hit = helper._obstructionInternals.describeHitTarget(doc.getElementById('cover')!)
      assert.equal(hit.recovery.kind, 'clickThrough')
      assert.equal(hit.recovery.cssPath, '#lab')
    },
    { patchBox: true },
  )
})

test('describeHitTarget falls back to force for an overlay with no handle', async () => {
  await withHelper(
    '<div id="modal" role="dialog"><div id="cover">overlay with no close button</div></div>',
    async (helper, doc) => {
      const hit = helper._obstructionInternals.describeHitTarget(doc.getElementById('cover')!)
      assert.equal(hit.recovery.kind, 'force')
    },
    { patchBox: true },
  )
})

test('obstructionHint points at the dismiss locator for a real overlay', () => {
  const hint = obstructionHint({ cssPath: '#cover', role: 'generic', recovery: { kind: 'dismiss', cssPath: '#x', elementHtml: '<button aria-label="Close">' } })
  assert.match(hint ?? '', /Clear it first: locator\("#x"\)\.click\(\)/)
  assert.match(hint ?? '', /Do not reissue the same target/)
})

test('obstructionHint suggests clicking through a cover element', () => {
  const hint = obstructionHint({ cssPath: '#cover', recovery: { kind: 'clickThrough', cssPath: '#lab', elementHtml: '<label>' } })
  assert.match(hint ?? '', /click that element directly/)
  assert.match(hint ?? '', /locator\("#lab"\)/)
})

test('obstructionHint falls back to force when no handle is known', () => {
  const hint = obstructionHint({ cssPath: '#cover', role: 'dialog', recovery: { kind: 'force' } })
  assert.match(hint ?? '', /retry with \{ force: true \}/)
  assert.match(hint ?? '', /locator\("#cover"\)/)
})

test('obstructionHint is null without hit-target data', () => {
  assert.equal(obstructionHint(undefined), null)
  assert.equal(obstructionHint({}), null)
})

// No-match candidate suggestions: when a locator resolves nothing, the engine
// proposes the closest visible interactive elements by role + name similarity,
// and the user-runtime folds them into the error.
test('suggestCandidates proposes same-role elements with similar names', async () => {
  await withHelper(
    '<button id="bag">Add to bag</button><button id="wish">Add to wishlist</button><a id="home" href="/">Home</a>',
    async (helper) => {
      const candidates = helper._resolveInternals.suggestCandidates({ kind: 'role', value: 'button', name: 'Add to Cart' })
      const paths = candidates.map((c) => c.cssPath)
      assert.ok(paths.includes('#bag'), 'expected the "Add to bag" button suggested')
      assert.ok(paths.includes('#wish'), 'expected the "Add to wishlist" button suggested')
      assert.ok(!paths.includes('#home'), 'unrelated link should not be suggested')
    },
    { patchBox: true },
  )
})

test('clickPrep on a no-match attaches candidates end to end', async () => {
  await withHelper(
    '<button id="bag">Add to bag</button><button id="wish">Add to wishlist</button>',
    async (helper) => {
      const res = await helper.performLocatorAction(
        { kind: 'role', value: 'button', name: 'Add to Cart' },
        'clickPrep',
      ) as Record<string, unknown>
      assert.equal(res.ok, false)
      assert.equal(res.error, 'element not found')
      const candidates = (res.candidates as Candidate[]) ?? []
      assert.ok(candidates.some((c) => c.cssPath === '#bag'), 'expected a candidate suggestion on no-match')
    },
    { patchBox: true },
  )
})

test('getByRole name matching is accent-insensitive', async () => {
  await withHelper('<button id="b">Café Économy</button>', async (helper) => {
    const count = await helper.performLocatorAction({ kind: 'role', value: 'button', name: 'cafe economy' }, 'count')
    assert.equal(count, 1, 'plain ASCII name should match the accented button')
  })
})

test('compactObserve returns a lean snapshot without duplicated subsets', async () => {
  await withHelper(
    '<a id="lnk" href="/x">Home</a><button id="btn">Buy now</button><input id="in">',
    async (helper) => {
      const snap = helper.compactObserve()
      assert.equal(typeof snap.url, 'string')
      assert.ok(Array.isArray(snap.controls), 'controls is an array')
      assert.ok(snap.controls.length >= 2, 'collected the visible controls')
      assert.ok(snap.controls.every((c) => 'node_id' in c && 'role' in c && 'name' in c))
      // The lean shape must NOT carry the full observe()'s duplicated arrays.
      assert.ok(!('links' in snap) && !('buttons' in snap) && !('inputs' in snap) && !('text' in snap))
    },
    { patchBox: true },
  )
})

test('findLinks filters visible links by text and href', async () => {
  await withHelper(
    '<a id="a1" href="/cart">View cart</a><a id="a2" href="/help">Help center</a><a id="a3" href="/cart/checkout">Checkout</a>',
    async (helper) => {
      const byText = helper.findLinks({ text: 'cart' })
      assert.ok(byText.some((l) => l.cssPath === '#a1'), 'matched link text "cart"')
      assert.ok(!byText.some((l) => l.cssPath === '#a2'), 'unrelated link excluded')
      const byHref = helper.findLinks({ href: '/cart/checkout' })
      assert.equal(byHref.length, 1)
      assert.equal(byHref[0].cssPath, '#a3')
    },
    { patchBox: true },
  )
})

test('searchText returns visible elements containing the query with locators', async () => {
  await withHelper('<div id="d">Order total: $42.00</div><span id="s">Subtotal</span>', async (helper) => {
    const hits = helper.searchText('Order total')
    assert.ok(hits.some((h) => h.cssPath === '#d'), 'found the matching element')
    assert.ok(hits.every((h) => typeof h.node_id === 'string'))
  }, { patchBox: true })
})

test('parseHtml extracts title, links, and text from an HTML string', async () => {
  await withHelper('<div></div>', async (helper) => {
    const parsed = helper.parseHtml('<html><head><title>Report</title></head><body><a href="/doc/1">Volume 1</a><p>Body text here</p></body></html>')
    assert.equal(parsed.title, 'Report')
    assert.ok(parsed.links?.some((l) => l.href === '/doc/1' && l.text === 'Volume 1'))
    assert.match(parsed.text ?? '', /Body text here/)
  })
})

test('suggestCandidates excludes accessibility skip-links', async () => {
  await withHelper(
    '<button id="skip">Skip to content</button><button id="bag">Add to bag</button>',
    async (helper) => {
      // #skip scores higher (role + name similar to "Skip to cart") but is a
      // skip-link, so it must be dropped; #bag is the only valid suggestion.
      const paths = helper._resolveInternals.suggestCandidates({ kind: 'role', value: 'button', name: 'Skip to cart' }).map((c) => c.cssPath)
      assert.ok(!paths.includes('#skip'), 'skip-link should be excluded')
      assert.ok(paths.includes('#bag'), 'the real button should still be suggested')
    },
    { patchBox: true },
  )
})

test('suggestCandidates returns nothing for a CSS locator', async () => {
  await withHelper('<button id="bag">Add to bag</button>', async (helper) => {
    assert.deepEqual(helper._resolveInternals.suggestCandidates({ kind: 'css', value: '#nope' }), [])
  }, { patchBox: true })
})

test('candidateHint lists locators for the suggestions', () => {
  const hint = candidateHint([
    { role: 'button', name: 'Add to bag', cssPath: '#bag', elementHtml: '<button>' },
    { role: 'button', name: 'Add to wishlist', cssPath: '#wish', elementHtml: '<button>' },
  ])
  assert.match(hint ?? '', /Nearby visible candidates/)
  assert.match(hint ?? '', /locator\("#bag"\) \[button\] "Add to bag"/)
  assert.match(hint ?? '', /do not reissue the same locator/)
})

test('candidateHint is null without candidates', () => {
  assert.equal(candidateHint(undefined), null)
  assert.equal(candidateHint([]), null)
})

test('obstructionHint routes an iframe overlay to frameLocator instead of dismissing or forcing', () => {
  const hint = obstructionHint({
    cssPath: '#entriApp',
    role: 'generic',
    recovery: { kind: 'frame', cssPath: '#entriApp', elementHtml: '<iframe id="entriApp" src="https://app.goentri.com/">', frameSrc: 'https://app.goentri.com/' },
  })
  assert.match(String(hint), /frameLocator\("#entriApp"\)/)
  assert.match(String(hint), /from https:\/\/app\.goentri\.com\//)
  assert.doesNotMatch(String(hint), /force: true/)
})

type HitTargetApi = {
  describeHitTarget: (target: Element) => { recovery: { kind: string; cssPath?: string; frameSrc?: string } }
  clickableElementFor: (element: Element) => Element | null
}

function withHitTargets(html: string, run: (api: HitTargetApi, doc: Document) => void) {
  const quiet = new VirtualConsole()
  quiet.on('jsdomError', () => {})
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { virtualConsole: quiet })
  // jsdom has no layout: give every element a box so visibility checks pass.
  dom.window.Element.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, width: 100, height: 40, top: 0, left: 0, right: 100, bottom: 40, toJSON() { return {} } } as DOMRect
  }
  const g = globalThis as Record<string, unknown>
  const names = ['window', 'document', 'CSS', 'Element', 'HTMLElement', 'SVGElement', 'Node', 'HTMLIFrameElement', 'getComputedStyle'] as const
  const prev: Record<string, unknown> = {}
  for (const name of names) { prev[name] = g[name]; g[name] = (dom.window as unknown as Record<string, unknown>)[name] }
  try {
    const helper = browserPageHelperFactory() as unknown as { _hitTargetInternals: HitTargetApi }
    run(helper._hitTargetInternals, dom.window.document)
  } finally {
    for (const name of names) g[name] = prev[name]
  }
}

test('describeHitTarget classifies an intercepting iframe as frame recovery with its src', () => {
  withHitTargets('<button id="under">Continue</button><iframe id="entriApp" src="https://app.goentri.com/"></iframe>', (api, doc) => {
    const described = api.describeHitTarget(doc.getElementById('entriApp')!)
    assert.equal(described.recovery.kind, 'frame')
    assert.equal(described.recovery.cssPath, '#entriApp')
    assert.equal(described.recovery.frameSrc, 'https://app.goentri.com/')
  })
})

test('a dismissable dialog wins over an iframe inside it', () => {
  withHitTargets('<div role="dialog"><button aria-label="Close">×</button><iframe id="widget" src="https://widget.example/"></iframe></div>', (api, doc) => {
    const described = api.describeHitTarget(doc.getElementById('widget')!)
    assert.equal(described.recovery.kind, 'dismiss')
    assert.match(String(described.recovery.cssPath), /button/)
  })
})

test('a Storyline visual layer over an aria-hidden proxy is click-through, not force', () => {
  withHitTargets('<div class="slide-object slide-object-vectorshape shown" data-acc-text="Giant Yellow Button" aria-hidden="true"><svg><image id="art"></image></svg></div>', (api, doc) => {
    const image = doc.getElementById('art')!
    const clickable = api.clickableElementFor(image)
    assert.ok(clickable && clickable.classList.contains('slide-object'), 'the slide object, not the <image>, is the click-through target')
    assert.equal(api.describeHitTarget(image).recovery.kind, 'clickThrough')
  })
})

test('an inherited pointer cursor climbs to the outermost pointer ancestor', () => {
  withHitTargets('<div id="card" style="cursor: pointer"><div id="inner" style="cursor: pointer"><span id="label">Open</span></div></div>', (api, doc) => {
    const clickable = api.clickableElementFor(doc.getElementById('label')!)
    assert.equal(clickable?.id, 'card')
  })
})

test('the pointer climb stops at a real control inside a pointer-styled card', () => {
  withHitTargets('<div id="card" style="cursor: pointer"><button id="cta" style="cursor: pointer"><span id="glyph" style="cursor: pointer">→</span></button></div>', (api, doc) => {
    assert.equal(api.clickableElementFor(doc.getElementById('glyph')!)?.id, 'cta')
  })
})

test('a display:contents link is prepared for a click on its first rendered child', async () => {
  await withHelper('<a id="card" href="/p/willoughby" style="display:contents"><span style="display:contents"><b id="name">Willoughby</b></span> <span>From $3,500</span></a>', async (helper, doc) => {
    const view = doc.defaultView!
    const elementProto = view.Element.prototype as unknown as { getBoundingClientRect: () => DOMRect; checkVisibility?: () => boolean }
    const originalRect = elementProto.getBoundingClientRect
    // Chromium: a display:contents element has no box and checkVisibility() is false.
    const boxless = (node: Element) => view.getComputedStyle(node).display === 'contents'
    elementProto.getBoundingClientRect = function (this: Element) {
      const size = boxless(this) ? 0 : 40
      return { x: 5, y: 5, width: size, height: size / 2, top: 5, left: 5, right: 5 + size, bottom: 5 + size / 2, toJSON() {} } as DOMRect
    }
    elementProto.checkVisibility = function (this: Element) { return !boxless(this) }
    try {
      const prepared = await (helper as unknown as { performLocatorPrep: (descriptor: unknown, options?: unknown) => Promise<Record<string, unknown>> })
        .performLocatorPrep({ kind: 'css', value: '#card' })
      assert.notEqual(prepared.error, 'element does not have a clickable bounding box')
      assert.equal(prepared.ok, true, JSON.stringify(prepared))
      const box = prepared.box as { width: number; height: number }
      assert.equal(box.width, 40)
      assert.equal(box.height, 20)
    } finally {
      elementProto.getBoundingClientRect = originalRect
      delete elementProto.checkVisibility
    }
  })
})

test('a display:contents link whose content is re-shown behind a hidden wrapper is prepared for a click on the re-shown part', async () => {
  await withHelper('<a id="open" href="/x" style="display:contents"><div id="wrap" style="visibility:hidden"><span id="shown" style="visibility:visible">Open</span></div></a>', async (helper, doc) => {
    const view = doc.defaultView!
    const elementProto = view.Element.prototype as unknown as { getBoundingClientRect: () => DOMRect; checkVisibility?: () => boolean }
    const originalRect = elementProto.getBoundingClientRect
    const boxless = (node: Element) => view.getComputedStyle(node).display === 'contents'
    elementProto.getBoundingClientRect = function (this: Element) {
      const width = boxless(this) ? 0 : this.id === 'shown' ? 30 : 80
      return { x: 5, y: 5, width, height: width ? 12 : 0, top: 5, left: 5, right: 5 + width, bottom: 17, toJSON() {} } as DOMRect
    }
    elementProto.checkVisibility = function (this: Element) { return !boxless(this) }
    try {
      const prepared = await (helper as unknown as { performLocatorPrep: (descriptor: unknown, options?: unknown) => Promise<Record<string, unknown>> })
        .performLocatorPrep({ kind: 'css', value: '#open' })
      assert.equal(prepared.ok, true, JSON.stringify(prepared))
      // The hidden wrapper is 80 wide; the click box is the re-shown span.
      assert.equal((prepared.box as { width: number }).width, 30)
    } finally {
      elementProto.getBoundingClientRect = originalRect
      delete elementProto.checkVisibility
    }
  })
})

