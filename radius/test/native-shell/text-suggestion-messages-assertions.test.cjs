/* global require */
/* eslint-disable @typescript-eslint/no-require-imports -- Exercises the shared CommonJS fixture oracle. */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { findOnPagePopup, acceptsTrustedFill } = require('./fixtures/text-suggestion-messages-assertions.cjs')
const sample = () => ({
  native: { applicationActive: true, keyWindow: true,
    page: { x: 300, y: 100, width: 600, height: 500 },
    autoFillPanels: [{ frame: { x: 345, y: 196, width: 175, height: 61 } }] },
  dom: { id: 'otp', value: '', focused: true, now: 100, zoom: 1,
    field: { x: 40, y: 50, width: 280, height: 48 },
    values: { otp: '', username: '' }, events: [] },
})
const filled = () => {
  const state = sample()
  state.dom.value = state.dom.values.otp = '123456'
  state.dom.events = [{ id: 'otp', value: '123456', trusted: true, inputType: 'insertFromPaste', time: 101 }]
  return state
}
test('live validator accepts on-page native popup followed by trusted fill', () => {
  assert(acceptsTrustedFill(findOnPagePopup(sample()), filled(), '123456'))
})
test('live validator rejects the original off-page popup', () => {
  const state = sample(); state.native.autoFillPanels[0].frame.x = 50
  assert.equal(findOnPagePopup(state), null)
})
test('live validator rejects absent and distant popups', () => {
  const state = sample(); state.native.autoFillPanels = []
  assert.equal(findOnPagePopup(state), null)
  const distant = sample(); distant.native.autoFillPanels[0].frame.y = 400
  assert.equal(findOnPagePopup(distant), null)
})
test('live validator requires focused empty field and active native window', () => {
  for (const mutate of [s => { s.dom.value = 'old' }, s => { s.dom.focused = false },
    s => { s.native.keyWindow = false }, s => { s.native.applicationActive = false }]) {
    const state = sample(); mutate(state); assert.equal(findOnPagePopup(state), null)
  }
})
test('live validator rejects untrusted injected and preexisting input events', () => {
  for (const mutate of [s => { s.dom.events[0].trusted = false }, s => { s.dom.events[0].time = 99 },
    s => { s.dom.events[0].inputType = 'insertText' },
    s => { s.dom.events = [] }]) {
    const state = filled(); mutate(state)
    assert.equal(acceptsTrustedFill(findOnPagePopup(sample()), state, '123456'), false)
  }
})
test('live validator rejects wrong code, wrong field and changes to other fields', () => {
  const proof = findOnPagePopup(sample())
  assert.equal(acceptsTrustedFill(proof, filled(), '654321'), false)
  const wrong = filled(); wrong.dom.id = 'username'
  assert.equal(acceptsTrustedFill(proof, wrong, '123456'), false)
  const other = filled(); other.dom.values.username = 'changed'
  assert.equal(acceptsTrustedFill(proof, other, '123456'), false)
  assert.equal(acceptsTrustedFill(null, filled(), '123456'), false)
  assert.equal(acceptsTrustedFill(proof, {}, '123456'), false)
})
