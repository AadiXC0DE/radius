/* global require, module */
/* eslint-disable @typescript-eslint/no-require-imports -- Shared with the Electron main-process fixture. */
const assert = require('node:assert/strict')

function contains(outer, inner, tolerance = 2) {
  return inner.x >= outer.x - tolerance && inner.y >= outer.y - tolerance &&
    inner.x + inner.width <= outer.x + outer.width + tolerance &&
    inner.y + inner.height <= outer.y + outer.height + tolerance
}

function validateAnchor(sample) {
  const { native, dom, zoomFactor, display } = sample
  for (const [name, rect] of Object.entries({ anchor: native.anchor, page: native.page,
    window: native.window, field: dom.field })) {
    assert.ok(rect && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(rect[key])), `${name}: finite rectangle`)
    assert.ok(rect.height > 0 && rect.width >= 0, `${name}: nonempty height`)
  }
  assert.equal(native.displayId, display.id, 'window must remain on leased display')
  assert.ok(contains(display.bounds, native.window, 0), 'window containment')
  assert.equal(dom.focused, true, 'page has keyboard focus')
  assert.equal(dom.activeId, dom.id, 'correct input owns focus')
  assert.equal(native.selectedLocation, 0, 'fixture caret at start')
  assert.equal(native.actualLocation, 0, 'AppKit returned the requested range')
  assert.equal(native.actualLength, 0, 'AppKit returned a caret, not another range')
  const field = { x: native.page.x + dom.field.x * zoomFactor,
    y: native.page.y + dom.field.y * zoomFactor,
    width: dom.field.width * zoomFactor, height: dom.field.height * zoomFactor }
  assert.ok(contains(native.page, field), 'fixture input visible inside actual native page')
  assert.ok(contains(native.page, native.anchor), 'suggestion anchor must be on the page, never in the sidebar')
  assert.ok(contains(field, native.anchor),
    `suggestion anchor must be inside the focused field: anchor=${JSON.stringify(native.anchor)}, field=${JSON.stringify(field)}`)
  const expectedX = native.page.x + dom.caretX * zoomFactor
  assert.ok(Math.abs(native.anchor.x - expectedX) <= 3,
    `caret x ${native.anchor.x} differs from independently measured ${expectedX}`)
  return { field, anchor: native.anchor }
}

module.exports = { contains, validateAnchor }
