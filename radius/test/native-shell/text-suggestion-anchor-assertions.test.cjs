/* global require */
/* eslint-disable @typescript-eslint/no-require-imports -- Exercises the shared CommonJS fixture oracle. */
const test = require('node:test')
const assert = require('node:assert/strict')
const { validateAnchor } = require('./fixtures/text-suggestion-anchor-assertions.cjs')

function sample() {
  return { display: { id: 77, bounds: { x: 2000, y: 0, width: 1920, height: 1080 } }, zoomFactor: 1,
    native: { displayId: 77, window: { x: 2040, y: 40, width: 1200, height: 800 },
      page: { x: 2360, y: 60, width: 870, height: 770 },
      anchor: { x: 2413, y: 284, width: 1, height: 20 },
      selectedLocation: 0, actualLocation: 0, actualLength: 0 },
    dom: { id: 'username', activeId: 'username', focused: true, otp: false,
      field: { x: 40, y: 210, width: 280, height: 48 }, caretX: 53 } }
}
test('accepts independently measured page/field/caret coordinates', () => validateAnchor(sample()))
test('OTP uses the same actual caret contract as ordinary text', () => {
  const s = sample(); s.dom.otp = true; validateAnchor(s)
  s.native.anchor.x += 50
  assert.throws(() => validateAnchor(s), /caret x/)
})
for (const [name, mutate] of [
  ['missing sidebar offset', s => { s.native.anchor.x -= 320 }],
  ['double page offset', s => { s.native.anchor.x += 320 }],
  ['stale window origin', s => { s.native.anchor.y -= 90 }],
  ['wrong display', s => { s.native.displayId = 1 }],
  ['wrong focused field', s => { s.dom.activeId = 'other' }],
  ['zero native rectangle', s => { s.native.anchor.height = 0 }],
  ['OTP anchor past field edge', s => { s.dom.otp = true; s.native.anchor.x = 2820 }],
  ['wrong actual range', s => { s.native.actualLocation = 7 }],
]) test(`rejects ${name}`, () => { const s = sample(); mutate(s); assert.throws(() => validateAnchor(s)) })
