import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { Terminal, instantiateGhostty, readTerminalTextRow } from '../../../packages/ghostty-terminal/src/index.ts'

test('only the focused terminal blinks; visible split peers and inactive documents stay steady', async () => {
  const dom = new JSDOM('<input id="composer"><div id="one"></div><div id="two"></div>', {
    url: 'http://terminal.test', pretendToBeVisual: true,
  })
  const { window } = dom
  const frames = new Map<number, FrameRequestCallback>(), intervals = new Map<number, () => void>()
  const outlines = new Map<HTMLCanvasElement, number>()
  let nextId = 0, documentFocused = true, hidden = false, paints = 0
  const saved = new Map<string, PropertyDescriptor | undefined>()
  const globals: Record<string, unknown> = {
    window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement,
    Node: window.Node, AbortController: window.AbortController,
    IntersectionObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (callback: FrameRequestCallback) => { frames.set(++nextId, callback); return nextId },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    clearInterval: (id: number) => intervals.delete(id),
  }
  for (const [name, value] of Object.entries(globals)) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, value })
  }
  window.setInterval = ((callback: () => void, delay: number) => {
    assert.equal(delay, 530, 'Cursor cadence is not a short UI transition')
    intervals.set(++nextId, callback)
    return nextId
  }) as typeof window.setInterval
  window.clearInterval = id => { if (id !== undefined) intervals.delete(id) }
  window.document.hasFocus = () => documentFocused
  Object.defineProperty(window.document, 'hidden', { get: () => hidden })
  window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
  window.HTMLElement.prototype.checkVisibility = function () { return this.isConnected && !this.hidden }
  window.HTMLCanvasElement.prototype.getContext = (function (this: HTMLCanvasElement) {
    return new Proxy({
      measureText: () => ({ width: 8, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3 }),
      strokeRect: () => outlines.set(this, (outlines.get(this) ?? 0) + 1),
    }, { get: (target, name) => Reflect.get(target, name) ?? (() => {}) })
  }) as unknown as typeof window.HTMLCanvasElement.prototype.getContext
  const { ghostty } = await instantiateGhostty(await readFile(new URL('../../../packages/ghostty-terminal/assets/ghostty-vt.wasm', import.meta.url)))
  const terminals = [new Terminal({ ghostty, cols: 20, rows: 4, cursorBlink: true }),
    new Terminal({ ghostty, cols: 20, rows: 4, cursorBlink: true })]
  const tick = () => {
    outlines.clear()
    const callbacks = [...frames.values()]; frames.clear()
    callbacks.forEach(callback => callback(performance.now()))
  }
  const caretVisible = (terminal: Terminal) =>
    (terminal as unknown as { renderer: { cursorVisible: boolean } }).renderer.cursorVisible
  const isOutlined = (terminal: Terminal) => outlines.has(terminal.element!.querySelector('canvas')!)
  try {
    terminals.forEach((terminal, index) => {
      terminal.open(window.document.getElementById(index ? 'two' : 'one')!)
      terminal.onRender(() => { paints++ })
    })
    tick()
    terminals.forEach(terminal => assert(isOutlined(terminal), 'Initially unfocused terminals paint outlines'))
    assert.equal(intervals.size, 0, 'Opening a visible, unfocused terminal must not start blinking')
    const [first, second] = terminals
    for (let cycle = 0; cycle < 4; cycle++) {
      first.focus()
      assert.equal(intervals.size, 1)
      const timer = [...intervals.keys()][0]
      window.dispatchEvent(new window.Event('focus'))
      first.setVisible(true)
      assert.equal([...intervals.keys()][0], timer, 'Repeated focus/visibility must not restart the blink cycle')
      intervals.get(timer)!(); tick()
      assert.equal(caretVisible(first), false)
      second.focus()
      assert.equal(caretVisible(first), true, 'Blur restores a steady visible cursor, including its off phase')
      assert.equal(intervals.size, 1, 'Only one split peer may own a timer')
      tick()
      assert(isOutlined(first), 'An inactive split peer paints a hollow cursor, including after the blink off phase')
      assert(!isOutlined(second))
      window.document.getElementById('composer')!.focus()
      assert.equal(intervals.size, 0, 'Composer/search focus stops terminal blinking immediately')
      assert.equal(caretVisible(second), true)
    }
    tick()
    const idlePaints = paints
    tick()
    assert.equal(paints, idlePaints, 'Unfocused terminals do not schedule idle cursor paints')
    first.write('BACKGROUND_OUTPUT'); tick()
    assert.match(readTerminalTextRow(first.wasmTerm!, 0).text, /BACKGROUND_OUTPUT/)
    assert.equal(intervals.size, 0, 'Background output must not restart blinking')
    first.focus(); tick()
    const idleTimer = [...intervals.keys()][0]
    intervals.get(idleTimer)!(); tick()
    assert.equal(caretVisible(first), false)
    first.textarea!.dispatchEvent(new window.KeyboardEvent('keydown', {
      key: 'a', code: 'KeyA', bubbles: true, cancelable: true,
    }))
    assert.equal(caretVisible(first), true, 'Typing immediately restores the cursor from its off phase')
    assert.equal(intervals.has(idleTimer), false, 'Typing cancels the previous blink deadline')
    for (let keystroke = 0; keystroke < 4; keystroke++) {
      const previousTimer = [...intervals.keys()][0]
      first.input('a', true)
      assert.equal(intervals.has(previousTimer), false, 'Continued typing postpones blinking')
      assert.equal(intervals.size, 1, 'Typing must not accumulate blink timers')
      assert.equal(caretVisible(first), true)
    }
    const resumedTimer = [...intervals.keys()][0]
    first.write('echo'); tick()
    assert.equal([...intervals.keys()][0], resumedTimer, 'PTY output does not count as typing')
    intervals.get(resumedTimer)!(); tick()
    assert.equal(caretVisible(first), false, 'Blinking resumes once input is idle')
    documentFocused = false
    window.dispatchEvent(new window.Event('blur'))
    tick()
    assert(isOutlined(first), 'Window blur paints an outline even while the textarea remains activeElement')
    assert.equal(window.document.activeElement, first.textarea, 'A guest/window blur may retain its DOM activeElement')
    assert.equal(intervals.size, 0)
    first.options.cursorBlink = false
    first.options.cursorBlink = true
    first.setVisible(true)
    assert.equal(intervals.size, 0, 'Visibility and settings must not override document focus')
    documentFocused = true
    window.dispatchEvent(new window.Event('focus'))
    tick()
    assert(!isOutlined(first), 'Window focus restores the configured cursor shape')
    assert.equal(intervals.size, 1)
    hidden = true; window.document.dispatchEvent(new window.Event('visibilitychange'))
    assert.equal(intervals.size, 0)
    hidden = false; window.document.dispatchEvent(new window.Event('visibilitychange'))
    assert.equal(intervals.size, 1)
    first.setVisible(false); assert.equal(intervals.size, 0)
    first.setVisible(true); assert.equal(intervals.size, 1)
    first.blur(); assert.equal(intervals.size, 0)
    first.focus(); assert.equal(intervals.size, 1)
    first.dispose(); assert.equal(intervals.size, 0)
    window.dispatchEvent(new window.Event('focus'))
    assert.equal(intervals.size, 0, 'Disposal removes focus listeners and timers')
  } finally {
    terminals.forEach(terminal => terminal.dispose())
    dom.window.close()
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})
