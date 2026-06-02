import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, VirtualConsole } from 'jsdom'

import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'
import { obstructionHint } from '../../src/main/features/browser-harness/user-runtime/locators/builder.ts'

const quietConsole = new VirtualConsole()
quietConsole.on('jsdomError', () => {})

type DismissInfo = { cssPath: string; elementHtml: string } | null
type HitTarget = { cssPath: string; elementHtml: string; role: string; name: string; dismiss: DismissInfo }
type Helper = {
  performLocatorAction: (
    descriptor: { kind: string; value: string },
    action: string,
    payload?: Record<string, unknown>,
  ) => Promise<unknown>
  _obstructionInternals: {
    describeHitTarget: (target: Element) => HitTarget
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
  const globalKeys = ['window', 'document', 'CSS', 'Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'HTMLLabelElement', 'HTMLDetailsElement', 'Event', 'InputEvent', 'DragEvent', 'KeyboardEvent', 'MouseEvent', 'CustomEvent']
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

test('check toggles a checkbox and verifies the resulting state', async () => {
  await withHelper('<input type="checkbox" id="cb">', async (helper, doc) => {
    const res = await helper.performLocatorAction({ kind: 'css', value: '#cb' }, 'check') as Record<string, unknown>
    assert.equal(res.ok, true)
    assert.equal((doc.getElementById('cb') as HTMLInputElement).checked, true)
  }, { patchBox: true })
})

test('check is a no-op when the box is already checked', async () => {
  await withHelper('<input type="checkbox" id="cb" checked>', async (helper, doc) => {
    const res = await helper.performLocatorAction({ kind: 'css', value: '#cb' }, 'check') as Record<string, unknown>
    assert.equal(res.ok, true)
    assert.equal((doc.getElementById('cb') as HTMLInputElement).checked, true)
  }, { patchBox: true })
})

// Obstruction hint: when an overlay intercepts a click, the engine describes
// the intercepting element and finds a dismiss control within the overlay
// surface, and the user-runtime folds that into an actionable error hint.
test('describeHitTarget surfaces the overlay dismiss control', async () => {
  await withHelper(
    '<div id="modal" role="dialog"><button id="x" aria-label="Close">×</button><div id="cover">overlay</div></div>',
    async (helper, doc) => {
      const hit = helper._obstructionInternals.describeHitTarget(doc.getElementById('cover')!)
      assert.equal(hit.cssPath, '#cover')
      assert.ok(hit.dismiss, 'expected a dismiss control to be found')
      assert.equal(hit.dismiss?.cssPath, '#x')
    },
    { patchBox: true },
  )
})

test('describeHitTarget returns no dismiss when the overlay has no close control', async () => {
  await withHelper(
    '<div id="modal" role="dialog"><div id="cover">overlay with no close button</div></div>',
    async (helper, doc) => {
      const hit = helper._obstructionInternals.describeHitTarget(doc.getElementById('cover')!)
      assert.equal(hit.dismiss, null)
    },
    { patchBox: true },
  )
})

test('obstructionHint points at the dismiss locator when one is known', () => {
  const hint = obstructionHint({ cssPath: '#cover', role: 'generic', dismiss: { cssPath: '#x', elementHtml: '<button aria-label="Close">' } })
  assert.match(hint ?? '', /Clear it first: locator\("#x"\)\.click\(\)/)
  assert.match(hint ?? '', /Do not reissue the same target/)
})

test('obstructionHint falls back to naming the intercepting overlay', () => {
  const hint = obstructionHint({ cssPath: '#cover', role: 'dialog', dismiss: null })
  assert.match(hint ?? '', /intercepting overlay is locator\("#cover"\)/)
  assert.match(hint ?? '', /Switching click→press on the same blocked target/)
})

test('obstructionHint is null without hit-target data', () => {
  assert.equal(obstructionHint(undefined), null)
  assert.equal(obstructionHint({}), null)
})
