import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { connectFileViewerFocus, focusFileViewerEditor } from '../../src/renderer/features/file-viewer/lib/file-viewer-focus'

test('initial focus seeds a typing caret while an existing selection is preserved', () => {
  const calls: unknown[] = []
  let selections: unknown[] = []
  const editor = { getViewState: () => ({ selections }), focus: (options: unknown) => { calls.push(options) } }
  focusFileViewerEditor(editor)
  focusFileViewerEditor(editor, 12, 7)
  selections = [{ start: 1, end: 3 }]
  focusFileViewerEditor(editor, 12, 7)
  assert.deepEqual(calls, [
    { preventScroll: true, lineNumber: 1, character: 0 },
    { preventScroll: true, lineNumber: 12, character: 6 },
    { preventScroll: true },
  ])
})

function fixture() {
  const dom = new JSDOM('<button>Toolbar</button><div id="editor" tabindex="0"></div>')
  const doc = dom.window.document
  const editor = doc.querySelector<HTMLElement>('#editor')!
  let focused = true, visible = true, calls = 0
  Object.defineProperty(doc, 'hasFocus', { value: () => focused })
  Object.defineProperty(doc, 'visibilityState', { get: () => visible ? 'visible' : 'hidden' })
  const connect = () => connectFileViewerFocus({ document: doc, window: dom.window as unknown as Window,
    focusEditor: () => { calls++; editor.focus({ preventScroll: true }) } })
  return { dom, doc, editor, connect, calls: () => calls,
    focus: (value: boolean) => { focused = value; dom.window.dispatchEvent(new dom.window.Event(value ? 'focus' : 'blur')) },
    visible: (value: boolean) => { visible = value; doc.dispatchEvent(new dom.window.Event('visibilitychange')) } }
}

test('an editor that attaches after native page focus receives keyboard focus immediately', () => {
  const h = fixture(), disconnect = h.connect()
  try {
    assert.equal(h.doc.activeElement, h.editor)
    assert.equal(h.calls(), 1)
    h.focus(true)
    assert.equal(h.calls(), 1, 'do not refocus an editor that already owns the caret')
  } finally { disconnect(); h.dom.window.close() }
})

test('attachment before native focus waits for the page, including reuse after an omnibox visit', () => {
  const h = fixture()
  h.focus(false)
  const disconnect = h.connect()
  try {
    assert.equal(h.calls(), 0)
    h.focus(true)
    assert.equal(h.doc.activeElement, h.editor)
    h.focus(false)
    h.editor.blur()
    h.focus(true)
    assert.equal(h.calls(), 2)
  } finally { disconnect(); h.dom.window.close() }
})

test('background and hidden file pages cannot take focus', () => {
  const h = fixture()
  h.visible(false)
  const disconnect = h.connect()
  try {
    assert.equal(h.calls(), 0)
    h.focus(false)
    h.visible(true)
    assert.equal(h.calls(), 0)
    h.focus(true)
    assert.equal(h.calls(), 1)
  } finally { disconnect(); h.dom.window.close() }
})

test('toolbar controls, editor shadow roots and user interactions retain focus ownership', () => {
  for (const kind of ['toolbar', 'shadow-editor', 'pointer', 'keyboard']) {
    const h = fixture()
    h.visible(false)
    const disconnect = h.connect()
    try {
      if (kind === 'toolbar') h.doc.querySelector('button')!.focus()
      if (kind === 'shadow-editor') {
        const shadow = h.editor.attachShadow({ mode: 'open' })
        shadow.innerHTML = '<textarea></textarea>'
        shadow.querySelector('textarea')!.focus()
      }
      if (kind === 'pointer' || kind === 'keyboard') {
        h.doc.dispatchEvent(new h.dom.window.Event(kind === 'pointer' ? 'pointerdown' : 'keydown', { bubbles: true }))
      }
      const previous = h.doc.activeElement
      h.visible(true)
      assert.equal(h.calls(), 0, kind)
      assert.equal(h.doc.activeElement, previous, kind)
    } finally { disconnect(); h.dom.window.close() }
  }
})

test('unmounted file editors cannot respond to later window focus', () => {
  const h = fixture()
  h.focus(false)
  const disconnect = h.connect()
  disconnect()
  h.focus(true)
  h.visible(true)
  assert.equal(h.calls(), 0)
  h.dom.window.close()
})
