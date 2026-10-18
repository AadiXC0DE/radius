import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { blurPageEditor, focusPageEditor } from '../../src/renderer/internal-pages/shared/page-editor-focus'
import { PageInputFocus } from '../../src/renderer/internal-pages/shared/page-input-focus'

function setup() {
  const dom = new JSDOM('<div id="editor"></div><input id="other">', { pretendToBeVisual: true })
  const saved = new Map<string, PropertyDescriptor | undefined>()
  const frames: FrameRequestCallback[] = []
  let focused = true, visible = true, blocked = false
  const { document } = dom.window
  Object.defineProperty(document, 'hasFocus', { value: () => focused })
  Object.defineProperty(document, 'visibilityState', { get: () => visible ? 'visible' : 'hidden' })
  const globals = {
    window: dom.window, document, navigator: dom.window.navigator,
    Node: dom.window.Node, HTMLElement: dom.window.HTMLElement,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: (callback: FrameRequestCallback) => frames.push(callback),
    cancelAnimationFrame: () => {},
  }
  for (const [name, value] of Object.entries(globals)) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  const editor = new Editor({ element: document.querySelector('#editor') as HTMLElement,
    extensions: [StarterKit], content: '<p>keep this draft</p>' })
  const controller = new PageInputFocus(document, () => { focusPageEditor(editor) }, () => blocked)
  const stop = controller.start()
  const flushFrame = () => { for (const callback of frames.splice(0)) callback(0) }
  return { dom, document, editor, controller, frames, flushFrame,
    setFocused: (value: boolean) => { focused = value },
    setVisible: (value: boolean) => { visible = value },
    setBlocked: (value: boolean) => { blocked = value },
    cleanup: () => {
      stop(); editor.destroy(); dom.window.close()
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
    } }
}

test('reproduces why the deferred Tiptap blur must not cross a page focus handoff', () => {
  const page = setup()
  try {
    assert.equal(focusPageEditor(page.editor), true)
    // Previous implementation: opening the omnibox queues, rather than
    // performs, this blur. Returning to the tab can happen before that frame.
    page.editor.commands.blur()
    page.editor.view.dom.blur()
    page.controller.restore()
    assert.equal(page.document.activeElement, page.editor.view.dom)
    page.flushFrame()
    assert.notEqual(page.document.activeElement, page.editor.view.dom,
      'the old blur incorrectly undoes the newer focus')
  } finally { page.cleanup() }
})

test('reproduces a delayed Tiptap focus running after the page loses foreground ownership', () => {
  const page = setup()
  try {
    page.editor.commands.focus('end', { scrollIntoView: false })
    page.editor.view.dom.blur()
    page.setFocused(false)
    page.flushFrame()
    assert.equal(page.document.hasFocus(), false)
    assert.equal(page.document.activeElement, page.editor.view.dom,
      'the old callback attempts focus even after the page loses native ownership')
  } finally { page.cleanup() }
})

test('immediate blur cannot undo the next tab activation and preserves the saved caret', () => {
  const page = setup()
  try {
    for (let i = 0; i < 24; i++) {
      page.editor.commands.setTextSelection({ from: 3, to: 6 })
      page.document.dispatchEvent(new page.dom.window.Event('selectionchange'))
      page.setBlocked(true)
      blurPageEditor(page.editor)
      assert.notEqual(page.document.activeElement, page.editor.view.dom)
      page.setBlocked(false)
      page.controller.restore()
      page.flushFrame()
      assert.equal(page.document.activeElement, page.editor.view.dom)
      assert.equal(page.editor.isFocused, true)
      assert.equal(page.document.getSelection()?.toString(), 'ep ')
      assert.equal(page.editor.getText(), 'keep this draft')
      assert.equal(page.frames.length, 0)
    }
  } finally { page.cleanup() }
})

test('foreground focus is immediate and does not steal focus back after another interaction', () => {
  const page = setup()
  try {
    assert.equal(focusPageEditor(page.editor), true)
    assert.equal(page.frames.length, 0)
    const other = page.document.querySelector<HTMLInputElement>('#other')!
    other.focus()
    page.flushFrame()
    assert.equal(page.document.activeElement, other)
    page.setFocused(false)
    assert.equal(focusPageEditor(page.editor), false)
    page.setFocused(true); page.setVisible(false)
    assert.equal(focusPageEditor(page.editor), false)
    page.flushFrame()
    assert.equal(page.document.activeElement, other)
  } finally { page.cleanup() }
})

test('explicit focus positions and boot handoff keep their caret semantics without a deferred focus', () => {
  const page = setup()
  try {
    assert.equal(focusPageEditor(page.editor, 4), true)
    assert.equal(page.editor.state.selection.from, 4)
    assert.equal(focusPageEditor(page.editor, 'end'), true)
    assert.equal(page.editor.state.selection.from, page.editor.state.doc.content.size - 1)
    assert.equal(page.frames.length, 0)
    page.setFocused(false)
    assert.equal(focusPageEditor(page.editor, 2), false)
    assert.equal(page.editor.state.selection.from, page.editor.state.doc.content.size - 1)
  } finally { page.cleanup() }
})

test('blur is editor-local and preserves selection in another control', () => {
  const page = setup()
  try {
    const other = page.document.querySelector<HTMLInputElement>('#other')!
    other.value = 'search terms'; other.focus(); other.setSelectionRange(2, 5)
    blurPageEditor(page.editor)
    page.flushFrame()
    assert.equal(page.document.activeElement, other)
    assert.deepEqual([other.selectionStart, other.selectionEnd], [2, 5])
    const selected = page.document.createElement('p')
    selected.textContent = 'selected transcript'; page.document.body.append(selected)
    const range = page.document.createRange(); range.selectNodeContents(selected)
    page.document.getSelection()?.removeAllRanges()
    page.document.getSelection()?.addRange(range)
    blurPageEditor(page.editor)
    assert.equal(page.document.getSelection()?.toString(), 'selected transcript')
  } finally { page.cleanup() }
})

test('unmounted and destroyed editors do not receive focus', () => {
  const page = setup()
  try {
    page.editor.view.dom.remove()
    assert.equal(focusPageEditor(page.editor), false)
    page.editor.destroy()
    assert.equal(focusPageEditor(page.editor), false)
    assert.doesNotThrow(() => blurPageEditor(page.editor))
    assert.equal(focusPageEditor(null), false)
  } finally { page.cleanup() }
})

test('real Tiptap unmount and remount do not expose the throwing view proxy to focus', () => {
  const page = setup()
  try {
    page.editor.unmount()
    assert.equal(focusPageEditor(page.editor), false)
    assert.doesNotThrow(() => blurPageEditor(page.editor))
    page.editor.mount(page.document.querySelector('#editor') as HTMLElement)
    assert.equal(focusPageEditor(page.editor), true)
    assert.equal(page.editor.getText(), 'keep this draft')
  } finally { page.cleanup() }
})
