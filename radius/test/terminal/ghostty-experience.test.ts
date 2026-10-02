import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { Terminal, instantiateGhostty, readTerminalTextRow } from '../../../packages/ghostty-terminal/src/index.ts'
import { attachTerminalExperience } from '../../src/renderer/features/terminal/terminal-experience.ts'

test('terminal controls, composition, rendering invalidation and hidden ingestion', async () => {
  // A DOM/logic test, not a visual or input-latency benchmark. Canvas calls are
  // stubbed; the actual shipped Ghostty WASM and production controls execute.
  const dom = new JSDOM('<div id="host"><div id="screen"></div></div>', { url: 'http://terminal.test', pretendToBeVisual: true })
  const window = dom.window
  const saved = new Map<string, PropertyDescriptor | undefined>()
  const frames = new Map<number, FrameRequestCallback>(); let frameId = 0
  const globals: Record<string, unknown> = { window, document: window.document, navigator: window.navigator,
    localStorage: window.localStorage, HTMLElement: window.HTMLElement, Node: window.Node,
    AbortController: window.AbortController,
    IntersectionObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (callback: FrameRequestCallback) => { frames.set(++frameId, callback); return frameId },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  }
  for (const [name, value] of Object.entries(globals)) { saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name)); Object.defineProperty(globalThis, name, { configurable: true, value }) }
  window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as typeof window.matchMedia
  window.HTMLElement.prototype.checkVisibility = function () { return this.isConnected && !this.hidden }
  window.HTMLCanvasElement.prototype.getContext = (() => new Proxy({ measureText: () => ({ width: 8, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3 }) }, {
    get: (target, name) => Reflect.get(target, name) ?? (() => {}),
  })) as typeof window.HTMLCanvasElement.prototype.getContext
  const { ghostty } = await instantiateGhostty(await readFile(new URL('../../../packages/ghostty-terminal/assets/ghostty-vt.wasm', import.meta.url)))
  const terminal = new Terminal({ ghostty, cols: 20, rows: 4, cursorBlink: false, fontSize: 12 })
  let disposeUI = () => {}
  const tick = () => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback(performance.now())) }
  try {
    const host = window.document.getElementById('host')!, screen = window.document.getElementById('screen')!
    terminal.open(screen); tick()
    let layouts = 0, typed = ''
    disposeUI = attachTerminalExperience(terminal, host, () => layouts++)
    terminal.onData(data => { typed += data })
    const button = (name: string) => host.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)!
    const key = (key: string, modifiers: KeyboardEventInit = { metaKey: true }) => terminal.textarea!.dispatchEvent(
      new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers }))
    assert.equal(host.querySelector('.terminal-tools'), null, 'the terminal must not reserve a permanent toolbar row')
    for (const action of ['find', 'smaller', 'reset', 'larger']) {
      assert.equal(button(action), null, `${action} remains a shortcut, not a footer button`)
    }
    const accessibility = host.querySelector<HTMLElement>('.terminal-accessibility')!
    assert(accessibility, 'reader controls must remain available to assistive technology')
    assert.equal(window.getComputedStyle(accessibility).position, 'absolute')
    assert.equal(window.getComputedStyle(accessibility).clipPath, 'inset(50%)')
    assert.equal(window.getComputedStyle(button('bottom')).position, 'absolute', 'scrollback affordance must not shrink the terminal')
    assert.equal(host.querySelector<HTMLElement>('.terminal-find')!.hidden, true)
    terminal.write('target 日本語 e\u0301\r\n' + Array.from({ length: 30 }, (_, i) => `line ${i}\r\n`).join(''))
    tick(); assert.equal(frames.size, 0, 'idle terminal must not perpetually request animation frames')
    terminal.scrollToTop(); terminal.write('new output\r\n')
    assert.equal(button('bottom').hidden, false); assert.match(button('bottom').textContent!, /New output/)
    button('bottom').click(); assert.equal(terminal.viewportY, 0)
    key('f')
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!
    assert.equal(window.document.activeElement, input)
    input.value = '日本語 é'; input.dispatchEvent(new window.Event('input', { bubbles: true }))
    await new Promise(resolve => setTimeout(resolve, 160))
    assert.equal(host.querySelector('[data-search-status]')!.textContent, '1 / 1')
    assert.equal(typed, '', 'search must not send text to the PTY')
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    assert.equal(window.document.activeElement, terminal.textarea)
    const core = terminal.wasmTerm
    key('+'); assert.equal(terminal.options.fontSize, 13); assert.equal(terminal.wasmTerm, core)
    assert(layouts > 0); assert.equal(window.localStorage.getItem('radius.terminal.font-size.v1'), '13')
    key('-'); assert.equal(terminal.options.fontSize, 12)
    key('='); assert.equal(terminal.options.fontSize, 13)
    key('0'); assert.equal(terminal.options.fontSize, 12)
    assert.equal(typed, '', 'font shortcuts must not send text to the PTY')
    button('reader').click(); assert.match(host.querySelector('.terminal-reader')!.textContent!, /line/)
    button('announce').click(); terminal.write('\r\nannounced')
    await new Promise(resolve => setTimeout(resolve, 280))
    assert.match(host.querySelector('[role="log"]')!.textContent!, /announced/)
    terminal.textarea!.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }))
    terminal.textarea!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'f', metaKey: true, isComposing: true, bubbles: true }))
    terminal.textarea!.dispatchEvent(new window.CompositionEvent('compositionend', { data: '日本語', bubbles: true }))
    terminal.textarea!.dispatchEvent(new window.InputEvent('beforeinput', { data: '日本語', inputType: 'insertText', bubbles: true, cancelable: true }))
    assert.equal(typed, '日本語', 'IME commit must be encoded exactly once')
    terminal.textarea!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true }))
    assert.equal(typed, '日本語\x06', 'Ctrl+F remains a shell shortcut')
    terminal.textarea!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'f', code: 'KeyF', metaKey: true, bubbles: true, cancelable: true }))
    assert.equal(window.document.activeElement, input, 'Cmd+F opens terminal search')
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    terminal.setVisible(false); tick()
    terminal.enqueueOutput('\r\nhidden-ingested')
    await terminal.flushOutput()
    assert(Array.from({ length: terminal.rows }, (_, row) => readTerminalTextRow(terminal.wasmTerm!, terminal.getScrollbackLength() + row).text).join('\n').includes('hidden-ingested'))
    assert.equal(frames.size, 0, 'hidden output must not request a paint')
    terminal.setVisible(true); tick(); assert.equal(frames.size, 0)
    terminal.clear(); assert(frames.size > 0, 'clear invalidates the canvas'); tick()
  } finally {
    disposeUI(); terminal.dispose(); dom.window.close()
    for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name) }
  }
})
