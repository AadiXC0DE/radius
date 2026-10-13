import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { setTimeout } from 'node:timers'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const radius = resolve(import.meta.dirname, '../..')

test('closed docks do not initialize Wasm; first attachment opens before PTY ready without resets or lost input', async () => {
  const artifact = await readFile(resolve(radius, '../packages/ghostty-terminal/assets/ghostty-vt.wasm'))
  const bundle = await build({ absWorkingDir: radius, bundle: true, write: false, platform: 'node', format: 'cjs',
    tsconfig: 'tsconfig.test.json', external: ['react'],
    stdin: { resolveDir: radius, contents: `
      export {useTerminalViews} from './src/renderer/features/terminal/use-terminal-views';
      export {getTerminalEngineState} from './src/renderer/features/terminal/terminal-engine';
      export {Terminal} from '../packages/ghostty-terminal/src/index';
    ` },
    plugins: [{ name: 'fixture-asset', setup(builder) {
      builder.onResolve({ filter: /ghostty-vt\.wasm\?url&inline$/ }, () => ({ path: 'asset', namespace: 'asset' }))
      builder.onLoad({ filter: /.*/, namespace: 'asset' }, () => ({
        contents: `export default ${JSON.stringify(`data:application/wasm;base64,${artifact.toString('base64')}`)}`, loader: 'js',
      }))
    } }],
  })
  const module = { exports: {} }
  new Function('require', 'exports', 'module', bundle.outputFiles[0].text)(require, module.exports, module)
  const { useTerminalViews, Terminal, getTerminalEngineState } = module.exports
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://terminal.test', pretendToBeVisual: true })
  const { window } = dom
  let resolveAsset, resolveStart, initialized = 0, resets = 0, terminal, api, starts = 0
  const written = [], frames = new Map(), saved = new Map()
  let frameId = 0
  const globals = { window, document: window.document, navigator: window.navigator, localStorage: window.localStorage,
    HTMLElement: window.HTMLElement, Node: window.Node, AbortController: window.AbortController,
    MutationObserver: window.MutationObserver, ResizeObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} }, IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: callback => { frames.set(++frameId, callback); return frameId },
    cancelAnimationFrame: id => frames.delete(id),
    fetch: () => { throw new TypeError('Failed to fetch') },
    crypto: { randomUUID: webcrypto.randomUUID.bind(webcrypto), subtle: { digest: (...args) => {
      initialized++
      return new Promise((done, reject) => { resolveAsset = () => webcrypto.subtle.digest(...args).then(done, reject) })
    } } },
  }
  for (const [name, value] of Object.entries(globals)) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, value })
  }
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  window.HTMLElement.prototype.checkVisibility = function () { return this.isConnected }
  window.HTMLCanvasElement.prototype.getContext = () => new Proxy({ measureText: () => ({ width: 8, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3 }) }, {
    get: (target, name) => Reflect.get(target, name) ?? (() => {}),
  })
  const open = Terminal.prototype.open, reset = Terminal.prototype.reset
  Terminal.prototype.open = function (...args) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- Capture the actual production view for input/replay assertions.
    terminal = this
    return open.apply(this, args)
  }
  Terminal.prototype.reset = function () { resets++; return reset.call(this) }
  window.browserShell = { terminal: {
    start: request => { starts++; return new Promise(done => { resolveStart = () => done({ success: true, replayData: 'REPLAY', snapshot: {
      ...request, id: 'fixture-session', state: 'running', cols: request.cols, rows: request.rows,
    } }) }) },
    stop: async () => ({ success: true }), stopSession: async () => ({ success: true }),
    resize: async () => ({ success: true }), setOutputPaused: async () => ({ success: true }),
    write: async request => { written.push(request.data); return { success: true } },
    onData: () => () => {}, onState: () => () => {},
  } }
  function Page({ isOpen }) {
    api = useTerminalViews({ activeInstanceId: 'one', conversationId: 'one', scopeId: 'startup-test',
      isOpen, allowHomeDirectory: true, retentionScope: 'test' })
    return isOpen ? React.createElement('div', { ref: api.getTerminalContainerRef('one') }) : null
  }
  const root = createRoot(window.document.getElementById('root'))
  try {
    await act(async () => root.render(React.createElement(Page, { isOpen: false })))
    assert.equal(initialized, 0, 'unopened chat dock must not allocate an engine')
    await act(async () => root.render(React.createElement(Page, { isOpen: true })))
    assert.equal(initialized, 1)
    assert.doesNotMatch(window.document.body.textContent, /Loading libghostty/)
    assert(window.document.querySelector('[aria-busy="true"][aria-label="Starting terminal"]'))
    assert.equal(starts, 0)
    await act(async () => { resolveAsset(); while (getTerminalEngineState().status === 'loading') await new Promise(done => setTimeout(done, 1)) })
    assert(window.document.querySelector('canvas'), 'canvas mounts before shell acknowledgement')
    assert.equal(window.document.querySelector('[aria-busy]'), null)
    assert.equal(starts, 1)
    assert.equal(resets, 0)
    terminal.paste('EARLY_INPUT')
    assert.deepEqual(written, [])
    await act(async () => resolveStart())
    assert.deepEqual(written, ['EARLY_INPUT'])
    assert.equal(resets, 0)
    assert.equal(terminal.wasmTerm.getLine(0).slice(0, 6).map(c => String.fromCodePoint(c.codepoint)).join(''), 'REPLAY')
    await act(async () => root.render(React.createElement(Page, { isOpen: false })))
    await act(async () => root.render(React.createElement(Page, { isOpen: true })))
    assert.equal(initialized, 1)
    assert.equal(starts, 1, 'retained remount must not restart the shell')
    assert.equal(resets, 0)
  } finally {
    await act(async () => { api.stopTerminalInstance('one'); root.unmount() })
    Terminal.prototype.open = open; Terminal.prototype.reset = reset
    dom.window.close()
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})
