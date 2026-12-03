import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as policy from '../../src/main/features/pdf/pdf-split-view-policy'

test('split membership includes nested splits but not ordinary tabs', () => {
  assert.deepEqual([...policy.splitPdfTabIds([
    { root: { kind: 'leaf', tabId: 1 } },
    { root: { kind: 'split', children: [{ kind: 'leaf', tabId: 2 },
      { kind: 'split', children: [{ kind: 'leaf', tabId: 3 }, { kind: 'leaf', tabId: 4 }] }] } },
  ])], [2, 3, 4])
})

test('only bundled PDF viewer frames receive host policy', () => {
  assert(policy.isPdfViewerFrame('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html'))
  for (const url of ['https://example.com/a.pdf', 'chrome-extension://other/index.html', 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/other.html']) assert(!policy.isPdfViewerFrame(url))
})

test('live setting changes, new PDF loads, repeated geometry, and unsplit are scoped', async () => {
  const app = new EventEmitter()
  const calls: boolean[] = []
  const frame = { url: 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html',
    executeJavaScript: async (script: string) => { calls.push(script.includes('setSplitViewFitWidth(true)')); return true } }
  const other = { url: 'https://example.com', executeJavaScript: () => { throw new Error('must never inject into web pages') } }
  const page = Object.assign(new EventEmitter(), { id: 2, isDestroyed: () => false, mainFrame: { framesInSubtree: [other, frame] } })
  const source = readFileSync(new URL('../../src/main/features/pdf/pdf-split-view.ts', import.meta.url), 'utf8')
  const executable = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} as typeof import('../../src/main/features/pdf/pdf-split-view') }
  new Function('require', 'module', 'exports', executable)((id: string) => id === 'electron'
    ? { app, webContents: { fromId: (id: number) => id === 2 ? page : null, getAllWebContents: () => [page] } } : policy, module, module.exports)
  const api = module.exports
  const slots = [{ root: { kind: 'split' as const, children: [{ kind: 'leaf' as const, tabId: 2 }, { kind: 'leaf' as const, tabId: 3 }] } }]
  const flush = () => new Promise(resolve => setImmediate(resolve))
  api.initializePdfSplitView(true)
  api.syncPdfSplitView('shell', slots); await flush()
  assert.deepEqual(calls, [true])
  api.syncPdfSplitView('shell', slots); await flush()
  assert.deepEqual(calls, [true], 'divider geometry does not resend unchanged policy')
  api.initializePdfSplitView(false); await flush()
  api.initializePdfSplitView(true); await flush()
  assert.deepEqual(calls, [true, false, true])
  page.emit('did-frame-finish-load'); await flush()
  assert.deepEqual(calls, [true, false, true, true], 'reload gets current preference')
  api.syncPdfSplitView('shell', null); await flush()
  assert.equal(calls.at(-1), false)
})

test('disposed or crashed mainFrame during did-stop-loading or sync does not throw', async () => {
  const app = new EventEmitter()
  const disposedError = new Error('Render frame was disposed before WebFrameMain could be accessed')
  const page = Object.assign(new EventEmitter(), {
    id: 7,
    isDestroyed: () => false,
    isCrashed: () => false,
  })
  Object.defineProperty(page, 'mainFrame', { get() { throw disposedError } })
  const source = readFileSync(new URL('../../src/main/features/pdf/pdf-split-view.ts', import.meta.url), 'utf8')
  const executable = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} as typeof import('../../src/main/features/pdf/pdf-split-view') }
  new Function('require', 'module', 'exports', executable)((id: string) => id === 'electron'
    ? { app, webContents: { fromId: (id: number) => id === 7 ? page : null, getAllWebContents: () => [page] } } : policy, module, module.exports)
  const api = module.exports
  const flush = () => new Promise(resolve => setImmediate(resolve))
  api.initializePdfSplitView(true)
  // Reproduces RADIUS-C1: renderer crashes and emits did-stop-loading with disposed mainFrame.
  assert.doesNotThrow(() => page.emit('did-stop-loading'))
  assert.doesNotThrow(() => page.emit('did-frame-finish-load'))
  api.syncPdfSplitView('shell', [{ root: { kind: 'split' as const, children: [{ kind: 'leaf' as const, tabId: 7 }, { kind: 'leaf' as const, tabId: 8 }] } }])
  await flush()
})
