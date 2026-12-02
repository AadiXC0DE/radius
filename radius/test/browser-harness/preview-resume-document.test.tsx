import assert from 'node:assert/strict'
import test from 'node:test'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { agentBrowserPreviewStore as store, useAgentBrowserPreview } from '../../src/renderer/features/browser-harness/agent-browser-preview-store'
import type { BrowserHarnessPreviewFrame, BrowserHarnessPreviewVisibility, BrowserHarnessPreviewResumeRequest, BrowserHarnessPreviewResumeResponse } from '../../src/shared/browser-harness/preview-contracts'

test('full-page lifecycle shields cached DOM, hidden frames and stale replies until the fresh projection commits', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://chat.test' })
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const previous = { window: globalThis.window, document: globalThis.document, act: globals.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  let documentVisible = true
  Object.defineProperty(dom.window.document, 'visibilityState', { get: () => documentVisible ? 'visible' : 'hidden' })
  let onFrame: (frame: BrowserHarnessPreviewFrame) => void = () => {}
  let onVisibility: (event: BrowserHarnessPreviewVisibility) => void = () => {}
  const queries: Array<{ request: BrowserHarnessPreviewResumeRequest; resolve: (answer: BrowserHarnessPreviewResumeResponse | null) => void }> = []
  Object.assign(window, { browserShell: { browserHarnessPreview: {
    onFrame: (callback: typeof onFrame) => { onFrame = callback; return () => {} },
    onEnd: () => () => {},
    onVisibility: (callback: typeof onVisibility) => { onVisibility = callback; return () => {} },
    resumeVisibility: (request: BrowserHarnessPreviewResumeRequest) => new Promise(resolve => queries.push({ request, resolve })),
  } } })
  const frame: BrowserHarnessPreviewFrame = { conversationId: 'chat', requestId: 'r', turnId: 't', sequence: 1,
    targetWebContentsId: 7, targetVisible: false, dataUrl: 'data:image/png;base64,eA==', width: 10, height: 10, url: '', title: '', capturedAt: 0 }
  function Projection() {
    const { entry, suspended } = useAgentBrowserPreview('chat')
    return <div data-agent-browser-pip-layer="">{!suspended && entry?.tiles.some(tile => !tile.targetVisible) ? <span data-agent-browser-pip="">preview</span> : null}</div>
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const shield = () => document.documentElement.hasAttribute('data-agent-preview-suspended')
  const reply = async (index: number, visible: boolean) => act(async () => {
    const query = queries[index]!
    query.resolve({ epoch: query.request.epoch, revision: `owner:layout:${index}`, targets: query.request.targets.map(targetWebContentsId => ({ targetWebContentsId, targetVisible: visible })) })
  })
  try {
    await act(async () => root.render(React.createElement(Projection)))
    await act(async () => onFrame(frame))
    assert(shield()); await reply(0, false)
    assert(!shield()); assert(document.querySelector('[data-agent-browser-pip]'))
    await act(async () => {
      documentVisible = false; document.dispatchEvent(new dom.window.Event('visibilitychange'))
      assert(shield(), 'DOM shield changes in the hidden event, without waiting for React')
    })
    assert.equal(document.querySelector('[data-agent-browser-pip]'), null)
    await act(async () => onFrame({ ...frame, sequence: 2 }))
    assert.equal(queries.length, 1, 'hidden frame cannot open a query or tile')
    await act(async () => { documentVisible = true; document.dispatchEvent(new dom.window.Event('visibilitychange')) })
    assert(shield()); assert.equal(document.querySelector('[data-agent-browser-pip]'), null)
    await reply(1, true)
    assert(!shield()); assert.equal(document.querySelector('[data-agent-browser-pip]'), null, 'shield only lifted after fresh adjacent target removed')
    await act(async () => onFrame({ ...frame, sequence: 3 }))
    assert.equal(queries.length, 2, 'normal live screenshot does not repeatedly hide the stack')
    await act(async () => onVisibility({ conversationId: 'chat', requestId: 'r', turnId: 't', targetWebContentsId: 7, targetVisible: true }))
    await act(async () => { documentVisible = false; document.dispatchEvent(new dom.window.Event('visibilitychange')) })
    await act(async () => { documentVisible = true; document.dispatchEvent(new dom.window.Event('visibilitychange')) })
    await act(async () => { documentVisible = false; document.dispatchEvent(new dom.window.Event('visibilitychange')) })
    await reply(2, false); assert(shield())
    await act(async () => { documentVisible = true; document.dispatchEvent(new dom.window.Event('visibilitychange')) })
    await reply(3, false)
    assert(!shield()); assert(document.querySelector('[data-agent-browser-pip]'), 'genuinely offscreen target returns with the response, no extra timer')

    await act(async () => onFrame({ ...frame, targetWebContentsId: 8, sequence: 4 }))
    await reply(4, false)
    await act(async () => { documentVisible = false; document.dispatchEvent(new dom.window.Event('visibilitychange')) })
    await act(async () => { documentVisible = true; document.dispatchEvent(new dom.window.Event('visibilitychange')) })
    assert.deepEqual(queries[5]?.request.targets, [7, 8])
    await act(async () => queries[5]!.resolve(null)) // main has already retired 7
    assert(shield())
    await act(async () => onFrame({ ...frame, targetWebContentsId: 8, sequence: 5 }))
    assert.equal(queries.length, 6, 'screenshots alone cannot repair the stale target list')
    await act(async () => onVisibility({ ...frame, targetVisible: true, targetClosed: true }))
    assert.deepEqual(queries[6]?.request.targets, [8], 'trusted retirement re-queries only the survivor')
    await reply(6, false)
    assert(!shield()); assert(document.querySelector('[data-agent-browser-pip]'), 'surviving preview recovers after a closed-target rejection')
    await act(async () => onFrame({ ...frame, sequence: 99 }))
    assert.deepEqual(store.get('chat')?.tiles.map(tile => tile.targetWebContentsId), [8])
    assert.equal(queries.length, 7, 'late closed-target frame cannot poison the resumed identity')
    await act(async () => onVisibility({ ...frame, targetWebContentsId: 8, targetVisible: true, targetClosed: true }))
    assert.equal(store.get('chat'), null)
    assert.equal(document.querySelector('[data-agent-browser-pip]'), null)
  } finally {
    await act(async () => root.unmount()); store.reset()
    Object.assign(globalThis, { window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act })
    dom.window.close()
  }
})
