import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { JSDOM, VirtualConsole } from 'jsdom'
import { buildNuxTerminalHtml } from '../../native/macos-settings/import-prototype/build-nux-terminal.mjs'
import { createTerminalPresentationOptions } from '../../src/renderer/features/terminal/terminal-presentation'

const build = buildNuxTerminalHtml()

test('shared presentation preserves production defaults, both palettes, and caller font preference', async () => {
  const light = createTerminalPresentationOptions('light')
  assert.deepEqual(light, {
    convertEol: false, macOptionIsMeta: true, cursorBlink: true, cursorStyle: 'bar',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    fontSize: 12, rows: 18, scrollback: 5000, smoothScrollDuration: 0,
    theme: {
      background: '#ffffff', black: '#24292f', blue: '#0969da', brightBlack: '#57606a',
      brightBlue: '#218bff', brightCyan: '#3192aa', brightGreen: '#1a7f37', brightMagenta: '#8250df',
      brightRed: '#cf222e', brightWhite: '#f6f8fa', brightYellow: '#9a6700', cursor: '#111827',
      cyan: '#1b7c83', foreground: '#24292f', green: '#116329', magenta: '#8250df', red: '#cf222e',
      selectionBackground: '#dbeafe', white: '#eaeef2', yellow: '#9a6700',
    },
  })
  const dark = createTerminalPresentationOptions('dark', 19)
  assert.equal(dark.fontSize, 19)
  assert.deepEqual(dark.theme, {
    background: '#0a0a0a', black: '#1f2937', blue: '#60a5fa', brightBlack: '#6b7280',
    brightBlue: '#93c5fd', brightCyan: '#67e8f9', brightGreen: '#6ee7b7', brightMagenta: '#d8b4fe',
    brightRed: '#fca5a5', brightWhite: '#ffffff', brightYellow: '#fcd34d', cursor: '#f9fafb',
    cyan: '#22d3ee', foreground: '#e5e7eb', green: '#34d399', magenta: '#c084fc', red: '#f87171',
    selectionBackground: '#1d4ed8', white: '#e5e7eb', yellow: '#fbbf24',
  })
  light.theme!.background = '#badbad'
  assert.equal(createTerminalPresentationOptions('light').theme?.background, '#ffffff')
  const retention = await readFile(new URL('../../src/renderer/features/terminal/terminal-view-retention.ts', import.meta.url), 'utf8')
  assert.match(retention, /\.\.\.createTerminalPresentationOptions\(documentTheme, terminalFontSize\(\)\)/)
  assert.match(retention, /const theme = getGhosttyTheme\(documentTheme\)/)
  assert.doesNotMatch(retention, /const GHOSTTY_(LIGHT|DARK)_THEME/)
})

test('HTML is a single hashed script with inline WASM and no external runtime dependencies', async () => {
  const { html, metafile } = await build
  const dom = new JSDOM(html)
  try {
    const document = dom.window.document
    const scripts = document.querySelectorAll('script')
    assert.equal(scripts.length, 1)
    assert.equal(scripts[0].hasAttribute('src'), false)
    assert.equal(document.querySelectorAll('link,img,iframe,object,embed,audio,video').length, 0)
    assert.equal(document.querySelectorAll('h1,header').length, 0, 'no invented terminal interior header')
    const script = scripts[0].textContent!
    const digest = createHash('sha256').update(script).digest('base64')
    const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')!.getAttribute('content')!
    assert(csp.includes(`'sha256-${digest}'`))
    assert(csp.includes("'wasm-unsafe-eval'"))
    assert(!csp.includes("'unsafe-eval'"), 'WASM only, never JavaScript eval')
    for (const directive of ['connect', 'font', 'img', 'worker', 'frame', 'object']) assert(csp.includes(`${directive}-src 'none'`))
    assert.match(script, /data:application\/wasm;base64,/)
    assert.doesNotMatch(script, /\beval\s*\(|new Function\s*\(/)
    const inputs = Object.keys(metafile.inputs).join('\n')
    for (const name of ['terminal-presentation.ts', 'terminal-engine.ts', 'passive-nux-terminal.ts', 'ghostty-web/lib/renderer.ts', 'ghostty-web/lib/addons/fit.ts']) assert(inputs.includes(name))
    assert.doesNotMatch(inputs, /terminal-view-retention|terminal-experience|use-terminal-views|terminal-service|terminal-session|node-pty|sentry|preload/)
    for (const output of Object.values(metafile.outputs) as { imports: unknown[] }[]) assert.deepEqual(output.imports, [])
  } finally { dom.window.close() }
})

// DOM layout/canvas calls are instrumented, but the bundled production engine,
// integrity check, parser, Terminal, FitAddon and CanvasRenderer all run unchanged.
async function renderHtml(html: string, options: { width?: number; failCanvas?: boolean } = {}) {
  const calls: string[] = [], painted: string[] = [], errors: Error[] = [], readyAfterDraw: boolean[] = []
  const observers: Array<() => void> = []
  let width = options.width ?? 722
  const console = new VirtualConsole()
  console.on('jsdomError', error => errors.push(error))
  const dom = new JSDOM(html, {
    url: 'about:blank', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: console,
    beforeParse(window) {
      const denied = (name: string) => () => { calls.push(name); throw new Error(`Forbidden: ${name}`) }
      for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'SharedWorker', 'open']) {
        Object.defineProperty(window, name, { configurable: true, value: denied(name) })
      }
      for (const name of ['browserShell', 'contentViewPage', 'webkit', 'localStorage', 'sessionStorage']) {
        Object.defineProperty(window, name, { configurable: true, get: denied(name) })
      }
      Object.defineProperty(window.navigator, 'clipboard', { configurable: true, get: denied('clipboard') })
      Object.assign(window, { TextDecoder, TextEncoder })
      window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
      Object.assign(window, {
        IntersectionObserver: class { observe() {} disconnect() {} },
        ResizeObserver: class {
          constructor(callback: () => void) { observers.push(callback) }
          observe() {} disconnect() {}
        },
      })
      window.HTMLElement.prototype.checkVisibility = function () { return this.isConnected && !this.hidden }
      Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get: () => width - 24 })
      Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get: () => 418 - 16 })
      window.HTMLCanvasElement.prototype.getContext = (() => {
        if (options.failCanvas) return null
        return new Proxy({
          measureText: () => ({ width: 8, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 2 }),
          fillText: (value: string) => { painted.push(value) },
        }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) })
      }) as unknown as typeof window.HTMLCanvasElement.prototype.getContext
      const title = Object.getOwnPropertyDescriptor(window.Document.prototype, 'title')!
      Object.defineProperty(window.document, 'title', {
        get() { return title.get!.call(this) },
        set(value) {
          if (value === 'RadiusTerminalReady') readyAfterDraw.push(painted.join('').includes('radius'))
          title.set!.call(this, value)
        },
      })
    },
  })
  const untilSettled = async () => {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (['RadiusTerminalReady', 'RadiusTerminalFailed'].includes(dom.window.document.title)) return
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    throw new Error(`Renderer did not settle: ${errors.map(error => error.message).join('; ')}`)
  }
  try { await untilSettled() } catch (error) { dom.window.close(); throw error }
  return { dom, calls, errors, painted, readyAfterDraw, resize(next: number) { width = next; for (const callback of observers) callback() } }
}

for (const appearance of ['light', 'dark'] as const) {
  test(`self-contained ${appearance} HTML draws real Ghostty without network, IPC, preferences or input`, async () => {
    const { html } = await build
    const f = await renderHtml(html.replace('data-radius-theme="light"', `data-radius-theme="${appearance}"`))
    try {
      const { document } = f.dom.window
      const container = document.getElementById('terminal')!
      assert.equal(document.title, 'RadiusTerminalReady')
      assert.equal(document.documentElement.dataset.radiusTerminalReady, 'true')
      assert.deepEqual(f.readyAfterDraw, [true], 'ready may only be published after prompt glyphs are drawn')
      assert.equal(container.dataset.terminalEngine, 'libghostty-vt')
      assert.equal(container.dataset.terminalEngineSelfTest, 'true')
      assert.equal(container.dataset.terminalRenderer, 'canvas2d')
      assert.equal(container.dataset.terminalAppearance, appearance)
      assert(f.painted.join('').includes('radius'))
      assert.doesNotMatch(f.painted.join(''), /sample|demo/i)
      assert.doesNotMatch(container.getAttribute('aria-label')!, /sample|demo/i)
      assert.equal(container.style.backgroundColor, appearance === 'light' ? 'rgb(255, 255, 255)' : 'rgb(10, 10, 10)')
      const canvas = container.querySelector('canvas')!
      assert(canvas.width > 0 && canvas.height > 0)
      assert(container.hasAttribute('inert'))
      assert.equal(container.getAttribute('contenteditable'), 'false')
      assert.equal(container.tabIndex, -1)
      const input = container.querySelector('textarea')!
      assert.equal(input.disabled, true)
      assert.equal(input.tabIndex, -1)
      assert.notEqual(document.activeElement, input)
      const before = f.painted.join('')
      input.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'x', code: 'KeyX', bubbles: true }))
      input.dispatchEvent(new f.dom.window.InputEvent('beforeinput', { data: 'touch-user-files', bubbles: true }))
      assert.equal(f.painted.join(''), before)
      const columns = Number(container.dataset.terminalColumns)
      f.resize(1000)
      assert(Number(container.dataset.terminalColumns) > columns, 'FitAddon uses current viewport dimensions')
      assert.deepEqual(f.calls, [], 'no host, preferences, clipboard, or network API accessed')
      assert.deepEqual(f.errors, [])
    } finally { f.dom.window.close() }
  })
}

test('canvas failure never claims ready and presents a plain unavailable state', async () => {
  const f = await renderHtml((await build).html, { failCanvas: true })
  try {
    assert.equal(f.dom.window.document.title, 'RadiusTerminalFailed')
    assert.equal(f.dom.window.document.documentElement.dataset.radiusTerminalReady, 'false')
    assert.equal(f.dom.window.document.getElementById('terminal')!.textContent, 'Terminal preview unavailable.')
    assert.deepEqual(f.readyAfterDraw, [])
    assert.deepEqual(f.calls, [])
  } finally { f.dom.window.close() }
})

test('tampered embedded WASM fails integrity before rendering', async () => {
  const { html } = await build
  const tampered = html.replace(/(data:application\/wasm;base64,)([A-Za-z])/, (_: string, prefix: string, byte: string) => `${prefix}${byte === 'A' ? 'B' : 'A'}`)
  assert.notEqual(tampered, html)
  const f = await renderHtml(tampered)
  try {
    assert.equal(f.dom.window.document.title, 'RadiusTerminalFailed')
    assert.equal(f.dom.window.document.querySelector('canvas'), null)
    assert.deepEqual(f.readyAfterDraw, [])
    assert.deepEqual(f.calls, [])
  } finally { f.dom.window.close() }
})
