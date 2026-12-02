import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import ts from 'typescript'
import * as geometry from '../../src/renderer/features/browser-harness/agent-browser-pip-geometry'
import * as preview from '../../src/renderer/features/browser-harness/agent-browser-preview-store'
import * as motion from '../../src/shared/ui-motion'
import type { BrowserHarnessPreviewFrame } from '../../src/shared/browser-harness/preview-contracts'

// Render the production component and store. Only unrelated focus commands
// and icon artwork are stubbed; no test-side presence implementation.
const source = readFileSync(new URL('../../src/renderer/features/browser-harness/agent-browser-pip.tsx', import.meta.url), 'utf8')
const imports: Record<string, unknown> = {
  react: React,
  'lucide-react': { Maximize2: () => null, Minimize2: () => null, X: () => null },
  '@shared/ui-motion': motion,
  '@renderer/features/tabs/agent-tabs/renderer-agent-tabs-bridge-service': { rendererAgentTabsBridgeService: {} },
  './agent-browser-preview-store': preview,
  './agent-browser-pip-geometry': geometry,
}
const module = { exports: {} as { AgentBrowserPip: React.ComponentType<{ conversationId: string }> } }
const executable = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
} }).outputText
new Function('require', 'module', 'exports', executable)((id: string) => {
  assert.ok(Object.hasOwn(imports, id), `Unexpected dependency: ${id}`)
  return imports[id]
}, module, module.exports)
const { AgentBrowserPip } = module.exports

function frame(targetWebContentsId = 7): BrowserHarnessPreviewFrame {
  return { conversationId: 'chat', requestId: 'r', turnId: 't', sequence: targetWebContentsId,
    targetWebContentsId, targetVisible: false, dataUrl: 'data:image/png;base64,eA==',
    width: 600, height: 800, url: 'https://example.test', title: `target-${targetWebContentsId}`, capturedAt: 0 }
}

async function harness(run: (h: {
  document: Document
  show: (targets?: number[]) => Promise<void>
  visible: (target?: number) => void
  settle: () => Promise<void>
}) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://local.test' })
  const keys = ['window', 'document', 'HTMLElement', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT'] as const
  const saved = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const raf = new Map<number, FrameRequestCallback>(); let next = 0
  Object.defineProperties(dom.window.HTMLElement.prototype, { clientWidth: { get: () => 1000 }, clientHeight: { get: () => 800 } })
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (cb: FrameRequestCallback) => { raf.set(++next, cb); return next },
    cancelAnimationFrame: (id: number) => raf.delete(id),
  })
  const store = preview.agentBrowserPreviewStore
  store.reset()
  const root = createRoot(dom.window.document.getElementById('root')!)
  const settle = async () => {
    for (let i = 0; i < 3; i++) await act(async () => {
      const callbacks = [...raf.values()]; raf.clear(); callbacks.forEach(callback => callback(i * 16))
    })
  }
  try {
    await act(async () => root.render(<AgentBrowserPip conversationId="chat" />))
    await run({ document: dom.window.document,
      show: async (targets = [7]) => {
        await act(async () => { for (const target of targets) store.pushFrame(frame(target)) })
        await settle()
        assert.equal(dom.window.document.querySelector<HTMLElement>('[data-agent-browser-pip]')?.style.opacity, '1')
      },
      visible: (target = 7) => store.setTargetVisible({ conversationId: 'chat', requestId: 'r', turnId: 't', targetWebContentsId: target, targetVisible: true }),
      settle,
    })
  } finally {
    await act(async () => root.unmount())
    store.reset()
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
}

test('target-visible update removes the production PiP in the same commit, without Reduced Motion', async () => {
  await harness(async h => {
    await h.show()
    await act(async () => {
      flushSync(() => h.visible())
      assert.equal(h.document.querySelector('[data-agent-browser-pip]'), null, 'no retained fade frame')
    })
    await act(async () => preview.agentBrowserPreviewStore.reset())
    assert.equal(h.document.querySelector('[data-agent-browser-pip]'), null, 'ending the turn cannot resurrect the snapshot')
  })
})

test('ordinary dismissal keeps its exit snapshot for the shared 80 ms transition', async () => {
  await harness(async h => {
    await h.show()
    await act(async () => preview.agentBrowserPreviewStore.dismiss('chat'))
    const tile = h.document.querySelector<HTMLElement>('[data-agent-browser-pip]')
    assert.ok(tile)
    assert.equal(tile.getAttribute('aria-hidden'), 'true')
    assert.match(tile.style.transition, new RegExp(`opacity ${motion.RADIUS_INTERACTION_DURATION_MS}ms`))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, motion.RADIUS_INTERACTION_DURATION_MS + 20)) })
    assert.equal(h.document.querySelector('[data-agent-browser-pip]'), null)
  })
})

test('visibility during a dismissal prunes the exiting snapshot immediately', async () => {
  await harness(async h => {
    await h.show()
    await act(async () => preview.agentBrowserPreviewStore.dismiss('chat'))
    assert.ok(h.document.querySelector('[data-agent-browser-pip]'))
    await act(async () => { flushSync(() => h.visible()) })
    assert.equal(h.document.querySelector('[data-agent-browser-pip]'), null)
  })
})

test('a visible stack member is removed without hiding a still-offscreen target', async () => {
  await harness(async h => {
    await h.show([7, 8])
    await act(async () => { flushSync(() => h.visible(7)) })
    assert.equal(h.document.querySelector('[data-pip-tile="7"]'), null)
    assert.ok(h.document.querySelector('[data-pip-tile="8"]'))
    await act(async () => { flushSync(() => h.visible(8)) })
    assert.equal(h.document.querySelector('[data-agent-browser-pip]'), null)
  })
})

test('ordinary end-of-turn removal still animates with the shared duration', async () => {
  await harness(async h => {
    await h.show()
    await act(async () => preview.agentBrowserPreviewStore.reset())
    const tile = h.document.querySelector<HTMLElement>('[data-agent-browser-pip]')
    assert.ok(tile)
    assert.match(tile.style.transition, new RegExp(`opacity ${motion.RADIUS_INTERACTION_DURATION_MS}ms`))
  })
})
