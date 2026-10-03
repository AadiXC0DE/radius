import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as printContracts from '../../src/shared/print/contracts'
import * as printOwner from '../../src/main/features/print/print-preview-owner'

const SOURCE_TAB_ID = 17
const PREVIEW_TAB_ID = 23
const PREVIEW_WEB_CONTENTS_ID = 123

type PopupResult = { success: boolean; error?: string }
type Preview = ReturnType<typeof createPreview>
type PopupRequest = {
  hostedWebContents: Preview
  metadata: { ownerTabId: number; previewBrowserTabId: number; previewWebContentsId: number }
  destroyHostedWebContentsOnClose: boolean
}

function createPreview() {
  return {
    id: PREVIEW_WEB_CONTENTS_ID,
    session: {},
    destroyed: false,
    watcherCount: 0,
    // The fork emits before chrome://print navigation starts.
    getURL: () => '',
    isDestroyed() { return this.destroyed },
    executeJavaScript() {
      this.watcherCount++
      return Promise.resolve('still-open')
    },
  }
}

function harness() {
  const calls: string[] = []
  const requests: PopupRequest[] = []
  const errors: unknown[][] = []
  const ownerWebContents = new EventEmitter()
  let preview = createPreview()
  let show: (request: PopupRequest) => Promise<PopupResult> = async () => ({ success: true })
  const owner = Object.assign(new EventEmitter(), {
    id: 1,
    webContents: ownerWebContents,
    isDestroyed: () => false,
    getContentBounds: () => ({ width: 1200, height: 800 }),
    getBrowserTabs: () => [{ id: SOURCE_TAB_ID, active: true, webContents: { id: 117, isDestroyed: () => false, getURL: () => 'https://example.test' } }],
    setBrowserTabSurfaceHosted: (id: number, hosted: boolean) => {
      calls.push(`host:${id}:${hosted}`)
      return true
    },
    closeBrowserTab: (id: number) => {
      calls.push(`close:${id}`)
      assert.equal(id, PREVIEW_TAB_ID, 'Cleanup must never close the source tab')
      preview.destroyed = true
      return true
    },
  })
  const dependencies: Record<string, unknown> = {
    electron: {
      app: new EventEmitter(),
      BrowserWindow: { getAllWindows: () => [owner] },
      ipcMain: { handle: () => {} },
      webContents: {},
    },
    '@main/features/browser-surfaces/browser-surface-popup': {
      BrowserSurfacePopupHost: class {
        show(request: PopupRequest) {
          calls.push('show')
          requests.push(request)
          return show(request)
        }
      },
    },
    '@shared/print/contracts': printContracts,
    './print-preview-owner': printOwner,
  }
  // Execute the production handler, mocking only Electron and the popup host.
  const source = readFileSync(resolve(import.meta.dirname, '../../src/main/features/print/print-preview-surface.ts'), 'utf8')
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {} as { registerPrintPreviewSurfaceHandlers: () => void }
  runInNewContext(code, {
    exports,
    require: (name: string) => {
      assert.ok(name in dependencies, `Unexpected dependency ${name}`)
      return dependencies[name]
    },
    console: { warn: (...args: unknown[]) => errors.push(args), error: (...args: unknown[]) => errors.push(args) },
  })
  exports.registerPrintPreviewSurfaceHandlers()
  return {
    calls, requests, errors, owner, ownerWebContents,
    get preview() { return preview },
    setShow(handler: typeof show) { show = handler },
    replacePreview() { preview = createPreview() },
    emitPreview() {
      const event = { defaultPrevented: false, preventDefault() {
        this.defaultPrevented = true
        calls.push('claim')
      } }
      ownerWebContents.emit('print-preview-created', event, PREVIEW_TAB_ID, preview, SOURCE_TAB_ID)
      return event
    },
  }
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

test('native print preview is claimed and hosted synchronously before navigation or popup completion', async () => {
  const h = harness()
  let finish!: (result: PopupResult) => void
  h.setShow(() => new Promise((resolve) => { finish = resolve }))
  const event = h.emitPreview()

  // Inspect immediately after emit, without yielding to promises or navigation.
  assert.equal(event.defaultPrevented, true)
  assert.deepEqual(h.calls, ['claim', `host:${PREVIEW_TAB_ID}:true`, 'show'])
  assert.equal(h.preview.getURL(), '')
  assert.equal(h.requests[0].hostedWebContents, h.preview)
  assert.equal(h.requests[0].metadata.ownerTabId, SOURCE_TAB_ID)
  assert.equal(h.requests[0].metadata.previewBrowserTabId, PREVIEW_TAB_ID)
  assert.equal(h.requests[0].metadata.previewWebContentsId, PREVIEW_WEB_CONTENTS_ID)
  assert.equal(h.requests[0].destroyHostedWebContentsOnClose, true)
  assert.equal(h.preview.watcherCount, 0)

  finish({ success: true })
  await settle()
  assert.equal(h.preview.watcherCount, 1)
  assert.equal(h.preview.destroyed, false)
  assert.equal(h.errors.length, 0)
  h.owner.emit('closed')
  assert.equal(h.ownerWebContents.listenerCount('print-preview-created'), 0)
})

for (const failure of ['returned failure', 'synchronous exception', 'rejected promise'] as const) {
  test(`native print popup ${failure} closes the preview and allows a new attempt`, async () => {
    const h = harness()
    h.setShow(() => {
      if (failure === 'returned failure') return Promise.resolve({ success: false, error: 'Popup unavailable' })
      if (failure === 'synchronous exception') throw new Error('Popup unavailable')
      return Promise.reject(new Error('Popup unavailable'))
    })
    assert.equal(h.emitPreview().defaultPrevented, true)
    await settle()
    assert.deepEqual(h.calls, ['claim', `host:${PREVIEW_TAB_ID}:true`, 'show', `close:${PREVIEW_TAB_ID}`])
    assert.equal(h.preview.destroyed, true)
    assert.equal(h.preview.watcherCount, 0)

    // Reuse the ID to detect a leaked hosted-preview deduplication entry.
    h.replacePreview()
    h.setShow(async () => ({ success: true }))
    assert.equal(h.emitPreview().defaultPrevented, true)
    await settle()
    assert.equal(h.requests.length, 2, 'Failure cleanup must release the preview claim')
    assert.equal(h.preview.watcherCount, 1)
    assert.equal(h.preview.destroyed, false)
    assert.equal(h.calls.filter((call) => call.startsWith('close:')).length, 1)
    assert.ok(!h.calls.includes(`host:${PREVIEW_TAB_ID}:false`), 'A failed direct preview must not become a normal tab')
  })
}
