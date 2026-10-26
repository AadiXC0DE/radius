import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test, { type TestContext } from 'node:test'
import { JSDOM } from 'jsdom'
import { Terminal, instantiateGhostty } from '../../../packages/ghostty-terminal/src/index.ts'

// Exercise DOM -> production adapter -> the shipped WASM, without mocking encoding.
async function fixture(t: TestContext, platform = 'MacIntel', macOptionIsMeta = true) {
  const dom = new JSDOM('<div id="terminal"></div>', { pretendToBeVisual: true })
  const { window } = dom
  Object.defineProperty(window.navigator, 'platform', { value: platform })
  const saved = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator,
    HTMLElement: window.HTMLElement, Node: window.Node, AbortController: window.AbortController,
    IntersectionObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
  })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, value })
  }
  window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
  window.HTMLElement.prototype.checkVisibility = function () { return this.isConnected && !this.hidden }
  window.HTMLCanvasElement.prototype.getContext = (() => new Proxy({ measureText: () => ({ width: 8 }) }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
  })) as unknown as typeof window.HTMLCanvasElement.prototype.getContext
  const { ghostty } = await instantiateGhostty(await readFile(new URL('../../../packages/ghostty-terminal/assets/ghostty-vt.wasm', import.meta.url)))
  const terminal = new Terminal({ ghostty, cols: 80, rows: 24, macOptionIsMeta })
  terminal.open(window.document.getElementById('terminal')!)
  let data = '', responses = ''
  terminal.onData(value => { data += value })
  terminal.onResponse(value => { responses += value })
  t.after(() => {
    terminal.dispose(); window.close()
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  })
  return {
    terminal, window,
    output(sequence: string) { responses = ''; terminal.write(sequence); return responses },
    key(key: string, code: string, mods: KeyboardEventInit = {}, type = 'keydown') {
      data = ''
      const event = new window.KeyboardEvent(type, { key, code, bubbles: true, cancelable: true, ...mods })
      terminal.textarea!.dispatchEvent(event)
      return { data, prevented: event.defaultPrevented }
    },
  }
}

test('WASM answers Kitty queries in stream order, across screen stacks and reset', async t => {
  const f = await fixture(t)
  assert.equal(f.output('\x1b[?u'), '\x1b[?0u')
  assert.equal(f.output('\x1b[>1u\x1b[?u\x1b[>3u\x1b[?u\x1b[<u\x1b[?u'), '\x1b[?1u\x1b[?3u\x1b[?1u')
  assert.equal(f.output('\x1b[?1049h\x1b[?u'), '\x1b[?0u')
  assert.equal(f.output('\x1b[>9u\x1b[?u\x1b[?1049l\x1b[?u'), '\x1b[?9u\x1b[?1u')
  assert.equal(f.output('\x1b[=4;2u\x1b[?u\x1b[=1;3u\x1b[?u'), '\x1b[?5u\x1b[?4u')
  assert.equal(f.output('\x1bc\x1b[?u'), '\x1b[?0u')
})

const optionCases: [string, string, string, string, KeyboardEventInit?][] = [
  ['Option+comma', '≤', 'Comma', '\x1b,'],
  ['Option+period', '≥', 'Period', '\x1b.'],
  ['Option+R', '®', 'KeyR', '\x1br'],
  ['Option+B', '∫', 'KeyB', '\x1bb'],
  ['Option+F', 'ƒ', 'KeyF', '\x1bf'],
  ['Option+D', '∂', 'KeyD', '\x1bd'],
  ['Ctrl+Option+H', 'h', 'KeyH', '\x1b\x08', { ctrlKey: true }],
  ['Shift+Option+comma', '¯', 'Comma', '\x1b<', { shiftKey: true }],
  ['Shift+Option+period', '˘', 'Period', '\x1b>', { shiftKey: true }],
  ['ASCII Alt+period', '.', 'Period', '\x1b.'],
]
for (const [name, key, code, expected, mods] of optionCases) {
  test(`${name} reaches a legacy terminal with its Alt modifier`, async t => {
    const f = await fixture(t)
    assert.equal(f.key(key, code, { altKey: true, ...mods }).data, expected)
  })
}

const enhancedCases: [string, string, string, KeyboardEventInit][] = [
  ['Enter', 'Enter', '\x1b[13;2u', { shiftKey: true }],
  [' ', 'Space', '\x1b[32;2u', { shiftKey: true }],
  ['Backspace', 'Backspace', '\x1b[127;5u', { ctrlKey: true }],
  ['Backspace', 'Backspace', '\x1b[127;6u', { ctrlKey: true, shiftKey: true }],
  ['≥', 'Period', '\x1b[46;3u', { altKey: true }],
  ['®', 'KeyR', '\x1b[114;3u', { altKey: true }],
  ['h', 'KeyH', '\x1b[104;7u', { ctrlKey: true, altKey: true }],
]
for (const [key, code, expected, mods] of enhancedCases) {
  test(`negotiated Kitty preserves ${JSON.stringify(mods)} ${code}`, async t => {
    const f = await fixture(t)
    f.output('\x1b[>1u')
    assert.equal(f.key(key, code, mods).data, expected)
  })
}

test('keyboard modes follow terminal output, screen switch, pop and reset', async t => {
  const f = await fixture(t)
  assert.equal(f.key('Enter', 'Enter', { shiftKey: true }).data, '\x1b[27;2;13~')
  f.output('\x1b[>1u')
  assert.equal(f.key('Enter', 'Enter', { shiftKey: true }).data, '\x1b[13;2u')
  f.output('\x1b[?1049h')
  assert.equal(f.key('Enter', 'Enter', { shiftKey: true }).data, '\x1b[27;2;13~')
  f.output('\x1b[?1049l')
  assert.equal(f.key('Enter', 'Enter', { shiftKey: true }).data, '\x1b[13;2u')
  f.output('\x1b[<u')
  assert.equal(f.key('Enter', 'Enter', { shiftKey: true }).data, '\x1b[27;2;13~')
  // Shift+Enter has the same encoding in both modes; Shift+Space distinguishes
  // mode synchronization from an encoder that stays disabled or enabled.
  assert.equal(f.key(' ', 'Space', { shiftKey: true }).data, ' ')
  f.output('\x1b[>4;2m')
  assert.equal(f.key(' ', 'Space', { shiftKey: true }).data, '\x1b[27;2;32~')
  f.output('\x1bc')
  assert.equal(f.key(' ', 'Space', { shiftKey: true }).data, ' ')
  f.output('\x1b[?1h')
  assert.equal(f.key('ArrowUp', 'ArrowUp').data, '\x1bOA')
  f.output('\x1b[?1l')
  assert.equal(f.key('ArrowUp', 'ArrowUp').data, '\x1b[A')
  f.output('\x1b[?1036l')
  assert.equal(f.key('.', 'Period', { altKey: true }).data, '.')
})

test('macOS Ctrl+V is terminal input while Command+V remains browser paste', async t => {
  const f = await fixture(t)
  assert.deepEqual(f.key('v', 'KeyV', { ctrlKey: true }), { data: '\x16', prevented: true })
  assert.deepEqual(f.key('v', 'KeyV', { metaKey: true }), { data: '', prevented: false })
})

test('non-macOS browser paste is Ctrl+Shift+V; Ctrl+V remains terminal input', async t => {
  const f = await fixture(t, 'Linux x86_64')
  assert.equal(f.key('v', 'KeyV', { ctrlKey: true }).data, '\x16')
  assert.deepEqual(f.key('V', 'KeyV', { ctrlKey: true, shiftKey: true }), { data: '', prevented: false })
})

test('text, AltGraph, Option text and composition retain their characters', async t => {
  const f = await fixture(t, 'MacIntel', false)
  for (const text of ['a', 'A', '?', 'é', '日', '😀']) assert.equal(f.key(text, 'KeyA').data, text)
  assert.equal(f.key('≥', 'Period', { altKey: true }).data, '≥')
  assert.equal(f.key('Dead', 'KeyE', { altKey: true }).prevented, false)
  assert.equal(f.key('x', 'KeyX', { isComposing: true }).data, '')
  const event = new f.window.KeyboardEvent('keydown', { key: '@', code: 'KeyQ', ctrlKey: true, altKey: true, bubbles: true, cancelable: true })
  Object.defineProperty(event, 'getModifierState', { value: (name: string) => name === 'AltGraph' })
  let typed = ''; f.terminal.onData(value => { typed += value })
  f.terminal.textarea!.dispatchEvent(event)
  assert.equal(typed, '@')
})

test('Kitty report-all/repeat/release and alternate codepoints reach the encoder', async t => {
  const f = await fixture(t)
  f.output('\x1b[>15u')
  assert.equal(f.key('A', 'KeyA', { shiftKey: true }).data, '\x1b[97:65;2u')
  assert.equal(f.key('a', 'KeyA', { repeat: true }).data, '\x1b[97;1:2u')
  assert.equal(f.key('a', 'KeyA', {}, 'keyup').data, '\x1b[97;1:3u')
  f.output('\x1b[<u')
  assert.equal(f.key('a', 'KeyA', {}, 'keyup').data, '')
})


test('host shortcuts do not leak release events into a negotiated terminal', async t => {
  const f = await fixture(t)
  f.output('\x1b[>15u')
  f.terminal.attachCustomKeyEventHandler(event => !(event.ctrlKey && event.code === 'KeyF'))
  assert.equal(f.key('f', 'KeyF', { ctrlKey: true }).data, '')
  assert.equal(f.key('f', 'KeyF', { ctrlKey: true }, 'keyup').data, '')
})

test('browser clipboard shortcuts suppress key releases after their modifiers are released', async t => {
  const f = await fixture(t)
  f.output('\x1b[>15u')
  for (const key of ['v', 'c']) {
    assert.equal(f.key(key, `Key${key.toUpperCase()}`, { metaKey: true }).data, '')
    assert.equal(f.key(key, `Key${key.toUpperCase()}`, {}, 'keyup').data, '')
  }
  // The next ordinary press of the same key must not be suppressed.
  assert.equal(f.key('v', 'KeyV').data, '\x1b[118u')
  assert.equal(f.key('v', 'KeyV', {}, 'keyup').data, '\x1b[118;1:3u')
})

test('non-macOS browser paste suppresses release after Control and Shift are released', async t => {
  const f = await fixture(t, 'Linux x86_64')
  f.output('\x1b[>15u')
  assert.equal(f.key('V', 'KeyV', { ctrlKey: true, shiftKey: true }).data, '')
  assert.equal(f.key('v', 'KeyV', {}, 'keyup').data, '')
})

test('paste stays bracketed and composition is delivered exactly once', async t => {
  const f = await fixture(t)
  f.output('\x1b[>7u\x1b[?2004h')
  let typed = ''
  f.terminal.onData(value => { typed += value })
  f.terminal.paste('two\nlines')
  assert.equal(typed, '\x1b[200~two\nlines\x1b[201~')
  typed = ''
  f.terminal.textarea!.dispatchEvent(new f.window.CompositionEvent('compositionstart', { bubbles: true }))
  f.key('Enter', 'Enter', { isComposing: true })
  f.terminal.textarea!.dispatchEvent(new f.window.CompositionEvent('compositionend', { data: '日本語', bubbles: true }))
  f.terminal.textarea!.dispatchEvent(new f.window.InputEvent('beforeinput', { data: '日本語', inputType: 'insertText', bubbles: true, cancelable: true }))
  assert.equal(typed, '日本語')
})
