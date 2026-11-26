import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { JSDOM, VirtualConsole } from 'jsdom'

import { BrowserPageSession } from '../../src/main/features/browser-harness/page-session/index.ts'
import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'
import { extractPdfTextFromBuffer, readBoundedResponseBuffer, resolvePdfTargetUrl } from '../../src/main/features/browser-harness/user-runtime/facades/pdf.ts'

const quietConsole = new VirtualConsole()
quietConsole.on('jsdomError', () => {})

function withAxDom(html: string, url: string, run: (helper: Record<string, unknown>, doc: Document) => void) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { url, virtualConsole: quietConsole })
  const g = globalThis as Record<string, unknown>
  const prev = { window: g.window, document: g.document, CSS: g.CSS }
  g.window = dom.window
  g.document = dom.window.document
  g.CSS = dom.window.CSS
  const proto = dom.window.Element.prototype as Element & { getBoundingClientRect: () => DOMRect }
  const original = proto.getBoundingClientRect
  proto.getBoundingClientRect = function (this: Element) {
    return { x: 10, y: 10, width: 400, height: 300, top: 10, left: 10, right: 410, bottom: 310 } as DOMRect
  }
  try {
    const helper = browserPageHelperFactory() as unknown as Record<string, unknown>
    run(helper, dom.window.document)
  } finally {
    proto.getBoundingClientRect = original
    g.window = prev.window
    g.document = prev.document
    g.CSS = prev.CSS
  }
}

test('axSnapshot annotates cross-origin iframes with selector, name, src, and frameLocator.ax hint', () => {
  withAxDom(
    `<main><iframe id="sbox-iframe" name="sandbox" src="https://sandbox.cryptpad.info/sheet/inner.html"></iframe></main>`,
    'https://cryptpad.fr/sheet/#/1',
    (helper, doc) => {
      const iframe = doc.getElementById('sbox-iframe')!
      Object.defineProperty(iframe, 'contentDocument', {
        get() { throw new Error('Blocked a frame with origin') },
        configurable: true,
      })
      const ax = (helper as { axSnapshot: (o?: Record<string, unknown>) => { text: string; empty?: boolean } }).axSnapshot({ mode: 'full' })
      assert.match(ax.text, /cross-origin frame selector="#sbox-iframe"/)
      assert.match(ax.text, /name="sandbox"/)
      assert.match(ax.text, /src="https:\/\/sandbox\.cryptpad\.info\/sheet\/inner\.html"/)
      assert.match(ax.text, /tab\.playwright\.frameLocator\("#sbox-iframe"\)\.ax\.get\(\)/)
    },
  )
})

test('axSnapshot surfaces embedded PDFs and standalone PDF documents instead of empty tree', () => {
  const longSig = 'sig=' + 'a'.repeat(260)
  withAxDom(
    `<base href="https://cdn.other-host.org/files/"><main><h1>Certificate</h1><embed type="application/pdf" src="SCS-FS-08338.pdf?${longSig}"></main>`,
    'https://scsglobalservices.com/certified-green-products-guide',
    (helper) => {
      const ax = (helper as { axSnapshot: (o?: Record<string, unknown>) => { text: string; empty?: boolean } }).axSnapshot({ mode: 'full' })
      const expectedFullUrl = `https://cdn.other-host.org/files/SCS-FS-08338.pdf?${longSig}`
      assert.ok(ax.text.includes(`tab.pdf.extractText(${JSON.stringify(expectedFullUrl)})`), 'must preserve full baseURI-resolved PDF URL without truncation')
    },
  )

  // Chained outerFrameSelectors carry into nested cross-origin frame hints
  withAxDom(
    `<main><iframe id="inner-cross" src="https://editor.example.org/doc"></iframe></main>`,
    'https://sandbox.cryptpad.info/sheet/inner.html',
    (helper, doc) => {
      const iframe = doc.getElementById('inner-cross')!
      Object.defineProperty(iframe, 'contentDocument', {
        get() { throw new Error('Blocked a frame with origin') },
        configurable: true,
      })
      const ax = (helper as { axSnapshot: (o?: Record<string, unknown>) => { text: string } }).axSnapshot({ mode: 'full', outerFrameSelectors: ['#sbox-iframe'] })
      assert.ok(ax.text.includes('tab.playwright.frameLocator("#sbox-iframe").frameLocator("#inner-cross").ax.get()'))
    },
  )

  withAxDom(
    ``,
    'https://example.com/reports/cessation-notice.pdf',
    (helper) => {
      const ax = (helper as { axSnapshot: (o?: Record<string, unknown>) => { text: string; empty?: boolean } }).axSnapshot({ mode: 'full' })
      assert.equal(ax.empty, false)
      assert.match(ax.text, /\[pdf document: https:\/\/example\.com\/reports\/cessation-notice\.pdf; browser PDF viewer has no DOM text tree/)
      assert.match(ax.text, /tab\.pdf\.extractText\(\)/)
    },
  )
})

test('resolveOopifTarget preserves OOPIF session when a nested iframe inside it is same-origin (CryptPad/OnlyOffice pattern)', async () => {
  const sent: Array<{ method: string; params: Record<string, unknown>; sessionId?: string }> = []
  class MixedFrameDebugger extends EventEmitter {
    attached = false
    isAttached() { return this.attached }
    attach() { this.attached = true }
    detach() { this.attached = false }
    async sendCommand(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
      sent.push({ method, params, sessionId })
      if (method === 'Page.getFrameTree') {
        if (sessionId === 'oopif-sess-1') {
          return { frameTree: { frame: { id: 'oopif-frame-1' }, childFrames: [{ frame: { id: 'same-origin-editor-frame' } }] } }
        }
        return { frameTree: { frame: { id: 'main-frame' } } }
      }
      if (method === 'Page.createIsolatedWorld') return { executionContextId: sessionId === 'oopif-sess-1' ? 99 : 42 }
      if (method === 'DOM.getDocument') return { root: { nodeId: sessionId === 'oopif-sess-1' ? 200 : 100 } }
      if (method === 'DOM.querySelector') {
        if (params.selector === '#sbox-iframe' && !sessionId) return { nodeId: 101 }
        if (params.selector === 'iframe[name="frameEditor"]' && sessionId === 'oopif-sess-1') return { nodeId: 201 }
        if (params.selector === 'iframe[name="dynamicEditor"]' && sessionId === 'oopif-sess-1') return { nodeId: 203 }
        if (params.selector === 'iframe[name="deepLeaf"]' && sessionId === 'oopif-sess-1' && params.nodeId === 204) return { nodeId: 205 }
        return { nodeId: 0 }
      }
      if (method === 'DOM.describeNode') {
        if (params.nodeId === 101) return { node: { frameId: 'oopif-frame-1' } }
        if (params.nodeId === 201) return { node: { frameId: 'same-origin-editor-frame', contentDocument: { nodeId: 202 } } }
        if (params.nodeId === 203) return { node: { frameId: 'dynamic-editor-frame', contentDocument: { nodeId: 204 } } }
        if (params.nodeId === 205) return { node: { frameId: 'deep-leaf-frame', contentDocument: { nodeId: 206 } } }
        return { node: {} }
      }
      if (method === 'DOM.getContentQuads') return { quads: [[10, 20, 510, 20, 510, 420, 10, 420]] }
      if (method === 'Runtime.evaluate') {
        const expr = String(params.expression || '')
        if (expr.includes('helper["axSnapshot"]')) {
          return { result: { value: { text: '- textbox "Cell A1" [ref=e1]', truncated: false, nodeCount: 1, refCount: 1, lineCount: 1, maxChars: 16000, mode: 'full', changed: null, budgetExceeded: false, elapsedMs: 1, empty: false } } }
        }
        return { result: { value: { ok: true } } }
      }
      return {}
    }
  }

  const dbg = new MixedFrameDebugger()
  const wc = Object.assign(new EventEmitter(), {
    id: 999,
    debugger: dbg,
    isDestroyed: () => false,
    getZoomFactor: () => 1,
    getURL: () => 'https://cryptpad.fr/sheet/#/1',
    getTitle: () => 'CryptPad Sheet',
  }) as unknown as WebContents

  const session = new BrowserPageSession(wc)
  await session.axSnapshot({ mode: 'full' })
  // Register the cross-origin OOPIF session for #sbox-iframe
  dbg.emit('message', {}, 'Target.attachedToTarget', {
    sessionId: 'oopif-sess-1',
    targetInfo: { targetId: 'oopif-frame-1', type: 'iframe', url: 'https://sandbox.cryptpad.info/sheet/inner.html' },
  })

  // Case A: child frame is registered in OOPIF's frame tree → isolated world created directly in child frame
  const ax = await session.axSnapshotInFrame(['#sbox-iframe', 'iframe[name="frameEditor"]'], { mode: 'full' })
  assert.equal(ax.text, '- textbox "Cell A1" [ref=e1]')
  const childWorld = sent.find((c) => c.method === 'Page.createIsolatedWorld' && c.sessionId === 'oopif-sess-1' && c.params.frameId === 'same-origin-editor-frame')
  assert.ok(childWorld, 'expected isolated world inside same-origin-editor-frame on oopif-sess-1')

  // Case B: 3-hop chain A (OOPIF) -> B (dynamic same-origin) -> C (dynamic same-origin) preserves BOTH [B, C]
  const beforeLen = sent.length
  const axDyn = await session.axSnapshotInFrame(['#sbox-iframe', 'iframe[name="dynamicEditor"]', 'iframe[name="deepLeaf"]'], { mode: 'full' })
  assert.equal(axDyn.text, '- textbox "Cell A1" [ref=e1]')
  const dynEval = sent.slice(beforeLen).find((c) => c.method === 'Runtime.evaluate' && c.sessionId === 'oopif-sess-1' && String(c.params.expression).includes('helper["axSnapshot"]'))
  assert.ok(dynEval, 'expected dynamic same-origin chain to stay inside oopif-sess-1')
  assert.match(String(dynEval!.params.expression), /dynamicEditor.*deepLeaf/)
})

test('readBoundedResponseBuffer enforces streaming byte limit without Content-Length', async () => {
  let chunksPulled = 0
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksPulled += 1
      controller.enqueue(new Uint8Array(600))
    },
    cancel() {
      cancelled = true
    },
  })
  const resp = new Response(stream)
  await assert.rejects(() => readBoundedResponseBuffer(resp, 1_000), /exceeds 1000 byte limit/)
  assert.equal(cancelled, true)
  assert.equal(chunksPulled, 2)
})

test('resolvePdfTargetUrl resolves relative links and blocks non-http protocols', () => {
  assert.equal(resolvePdfTargetUrl('/docs/cert.pdf', 'https://example.com/page/1'), 'https://example.com/docs/cert.pdf')
  assert.equal(resolvePdfTargetUrl(undefined, 'https://example.com/report.pdf'), 'https://example.com/report.pdf')
  assert.throws(() => resolvePdfTargetUrl('file:///etc/passwd', 'https://example.com/'), /only supports http\(s\)/)
  assert.throws(() => resolvePdfTargetUrl('javascript:alert(1)', 'https://example.com/'), /only supports http\(s\)/)
})

test('extractPdfTextFromBuffer validates PDF header and extracts text via PDFKit on macOS', async () => {
  await assert.rejects(() => extractPdfTextFromBuffer(Buffer.from('<html>not a pdf</html>')), /missing %PDF- header/)
  const minimalPdf = Buffer.from([
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    '4 0 obj << /Length 55 >> stream',
    'BT /F1 18 Tf 20 80 Td (SCS Certificate 2023-2024) Tj ET',
    'endstream endobj',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    'xref',
    '0 6',
    '0000000000 65535 f ',
    '0000000009 00000 n ',
    '0000000058 00000 n ',
    '0000000115 00000 n ',
    '0000000241 00000 n ',
    '0000000346 00000 n ',
    'trailer << /Size 6 /Root 1 0 R >>',
    'startxref',
    '416',
    '%%EOF',
  ].join('\n'), 'latin1')
  const result = await extractPdfTextFromBuffer(minimalPdf, {
    extractor: process.platform === 'darwin'
      ? undefined
      : async () => ({ pageCount: 1, text: '--- Page 1 ---\nSCS Certificate 2023-2024' }),
  })
  assert.equal(result.pageCount, 1)
  assert.match(result.text, /SCS Certificate 2023-2024/)
})
