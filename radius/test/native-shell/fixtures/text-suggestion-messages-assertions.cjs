/* global module */
// Used by the live run, not a substitute for receiving and clicking a code.
function findOnPagePopup(state) {
  const { native: n, dom: d } = state
  if (!n?.applicationActive || !n.keyWindow || !d?.focused || !d.field || d.value !== '') return null
  const f = { x: n.page.x + d.field.x * d.zoom, y: n.page.y + d.field.y * d.zoom,
    width: d.field.width * d.zoom, height: d.field.height * d.zoom }
  const panel = n.autoFillPanels.find(({ frame: p }) => p.width > 0 && p.height > 0 &&
    p.x >= n.page.x && p.x + p.width <= n.page.x + n.page.width &&
    p.y >= n.page.y && p.y + p.height <= n.page.y + n.page.height &&
    p.x >= f.x - 12 && p.x <= f.x + f.width &&
    p.y >= f.y + f.height - 20 && p.y <= f.y + f.height + 40)
  return panel ? { state, field: f, panel } : null
}
function acceptsTrustedFill(proof, state, code) {
  const before = proof?.state.dom, after = state.dom
  if (!before || !after || after.id !== before.id || after.value !== code) return false
  // The observed native AutoFill route emits a trusted paste, not a series of
  // keystrokes or an untrusted JavaScript input event.
  if (!after.events.some(e => e.id === before.id && e.value === code && e.trusted &&
    e.inputType === 'insertFromPaste' && e.time > before.now)) return false
  return Object.keys(before.values).every(id => id === before.id || before.values[id] === after.values[id])
}
module.exports = { findOnPagePopup, acceptsTrustedFill }
