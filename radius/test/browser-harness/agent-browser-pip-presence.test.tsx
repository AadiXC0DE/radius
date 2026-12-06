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
}) => Promise<void>, { corner = 'bottom-right', height = 800 }: { corner?: geometry.PipCorner; height?: number } = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://local.test' })
  dom.window.localStorage.setItem('radius.agentBrowserPip.placement', JSON.stringify({ corner }))
  const keys = ['window', 'document', 'HTMLElement', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT'] as const
  const saved = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const raf = new Map<number, FrameRequestCallback>(); let next = 0
  Object.defineProperties(dom.window.HTMLElement.prototype, { clientWidth: { get: () => 1000 }, clientHeight: { get: () => height } })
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

test('offscreen previews stagger diagonally as the stack grows', async () => {
  await harness(async h => {
    const tiles = () => Array.from(h.document.querySelectorAll<HTMLElement>('[data-pip-tile]'))
    await h.show([7])
    assert.deepEqual(tiles().map(tile => tile.style.transform), ['translate(0px, 0px) scale(1)'])
    await h.show([8])
    assert.deepEqual(tiles().map(tile => tile.style.transform), [
      'translate(0px, 0px) scale(1)',
      'translate(-28px, -14px) scale(1)',
    ])
    await h.show([9, 10])
    assert.equal(tiles()[2].style.transform, 'translate(-56px, -28px) scale(1)')
    assert.equal(tiles()[3].style.opacity, '0')
  })
})

test('previews stagger down from a top corner and fit a short chat', async () => {
  await harness(async h => {
    await h.show([7, 8, 9])
    const tiles = h.document.querySelectorAll<HTMLElement>('[data-pip-tile]')
    assert.equal(tiles[1].style.transform, 'translate(28px, 6px) scale(1)')
    assert.equal(tiles[2].style.transform, 'translate(56px, 12px) scale(1)')
  }, { corner: 'top-left', height: 300 })
})

test('a trackpad pan follows the gesture off the PiP and saves its snapped corner', async () => {
  await harness(async h => {
    await h.show([7, 8])
    const pip = h.document.querySelector<HTMLElement>('[data-agent-browser-pip]')!
    const tile = pip.querySelector('[data-pip-tile]')!
    const wheel = (target: Element, options: WheelEventInit) => target.dispatchEvent(
      new h.document.defaultView!.WheelEvent('wheel', { bubbles: true, cancelable: true, ...options }),
    )
    assert.equal(wheel(h.document.body, { deltaY: 200 }), true)
    assert.equal(wheel(tile, { ctrlKey: true, deltaY: 200 }), true)
    assert.equal(wheel(tile, { deltaMode: 1, deltaY: 3 }), true)
    assert.match(pip.style.transform, /^translate3d\(708px, 415px, 0\)/)

    await act(async () => {
      assert.equal(wheel(tile, { deltaX: 200, deltaY: 180 }), false)
    })
    assert.match(pip.style.transform, /^translate3d\(508px, 235px, 0\)/)
    await act(async () => {
      assert.equal(wheel(h.document.body, { deltaX: 180, deltaY: 180 }), false)
    })
    assert.match(pip.style.transform, /^translate3d\(328px, 55px, 0\)/)
    assert.equal(pip.style.transition, 'none')

    await act(async () => { await new Promise(resolve => setTimeout(resolve, 170)) })
    assert.equal(pip.dataset.corner, 'top-left')
    assert.match(pip.style.transform, /^translate3d\(12px, 12px, 0\)/)
    assert.equal(
      h.document.defaultView!.localStorage.getItem('radius.agentBrowserPip.placement'),
      JSON.stringify({ corner: 'top-left', width: 280 }),
    )
    assert.equal(wheel(h.document.body, { deltaY: 200 }), true)
  })
})

test('grabbing the PiP during a trackpad pan keeps its position until the pointer moves', async () => {
  await harness(async h => {
    await h.show()
    const pip = h.document.querySelector<HTMLElement>('[data-agent-browser-pip]')!
    const tile = pip.querySelector('[data-pip-tile]')!
    const { WheelEvent, PointerEvent } = h.document.defaultView!
    pip.setPointerCapture = () => {}
    const pointer = (type: string, clientX: number, clientY: number) => tile.dispatchEvent(
      new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX, clientY }),
    )

    await act(async () => {
      flushSync(() => {
        tile.dispatchEvent(new WheelEvent('wheel', {
          bubbles: true, cancelable: true, deltaX: 380, deltaY: 360,
        }))
      })
      const pannedTransform = pip.style.transform
      assert.match(pannedTransform, /^translate3d\(328px, 55px, 0\)/)

      flushSync(() => { pointer('pointerdown', 400, 100) })
      assert.equal(pip.style.transform, pannedTransform)
      assert.equal(pip.dataset.corner, 'bottom-right')
    })
    assert.equal(h.document.body.dispatchEvent(new WheelEvent('wheel', {
      bubbles: true, cancelable: true, deltaY: 100,
    })), true)

    await act(async () => { pointer('pointermove', 425, 115) })
    assert.match(pip.style.transform, /^translate3d\(353px, 70px, 0\)/)

    // Cancel the drag to settle at the nearest corner without flick velocity.
    await act(async () => { pointer('pointercancel', 425, 115) })
    assert.equal(pip.dataset.corner, 'top-left')
    assert.match(pip.style.transform, /^translate3d\(12px, 12px, 0\)/)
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
