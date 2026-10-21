import { withBrowserCursorActivity, type BrowserCursorActivity } from '../../src/main/features/browser-harness/cursor/activity-scope.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'

import { BrowserPageSession } from '../../src/main/features/browser-harness/page-session/index.ts'

type CdpCommand = { method: string; params: Record<string, unknown>; sessionId?: string }

// Minimal CDP fake for a page with one out-of-process iframe (`#f`, content
// frame `oopif-1`, subordinate session `s1`) sitting 1800 px below the fold.
class FakeDebugger extends EventEmitter {
  attached = false
  commands: CdpCommand[] = []
  scrolled = false

  isAttached(): boolean { return this.attached }
  attach(): void { this.attached = true }
  detach(): void { this.attached = false }

  async sendCommand(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    this.commands.push({ method, params, sessionId })
    switch (method) {
      case 'Page.getFrameTree':
        return sessionId === 's1'
          ? { frameTree: { frame: { id: 'oopif-1' } } }
          : { frameTree: { frame: { id: 'main-frame' } } }
      case 'Page.addScriptToEvaluateOnNewDocument':
        return { identifier: 'radius-helper' }
      case 'Page.createIsolatedWorld':
        return { executionContextId: sessionId === 's1' ? 77 : 42 }
      case 'DOM.getDocument':
        return { root: { nodeId: 1 } }
      case 'DOM.querySelector':
        assert.equal(params.selector, '#f')
        return { nodeId: 7 }
      case 'DOM.describeNode':
        return { node: { frameId: 'oopif-1' } }
      case 'DOM.scrollIntoViewIfNeeded':
        this.scrolled = true
        return {}
      case 'DOM.getContentQuads': {
        // Before the scroll the frame sits at y=1898; after it, at y=573.
        const top = this.scrolled ? 573 : 1898
        return { quads: [[32, top, 454, top, 454, top + 142, 32, top + 142]] }
      }
      case 'Runtime.evaluate': {
        const expression = String(params.expression || '')
        if (expression.includes('helper["performLocatorAction"]')) {
          return { result: { value: { ok: true, nodeId: 'css:#iframe-action', point: { x: 101, y: 61 }, box: { x: 40, y: 40, width: 122, height: 42 } } } }
        }
        return { result: { value: null } }
      }
      default:
        return {}
    }
  }
}

function makeSession() {
  const fakeDebugger = new FakeDebugger()
  const wc = {
    id: 321,
    debugger: fakeDebugger,
    getURL: () => 'https://top.example/',
    isDestroyed: () => false, getZoomFactor: () => 1,
    once: () => undefined,
  } as unknown as WebContents
  return { fakeDebugger, session: new BrowserPageSession(wc) }
}

test('a frame action issued before the OOPIF session registers waits for it instead of falling to the in-page path', async () => {
  const { fakeDebugger, session } = makeSession()
  await session.ensureReady()
  // Attach lands 250 ms AFTER the action starts (the first-cell-after-claim race).
  setTimeout(() => {
    fakeDebugger.emit('message', {}, 'Target.attachedToTarget', { sessionId: 's1', targetInfo: { targetId: 't1', type: 'iframe' } })
  }, 250)
  const startedAt = Date.now()
  const result = await session.performLocatorAction(
    { kind: 'css', value: '#iframe-action', frameSelectors: ['#f'] },
    'click',
  ) as Record<string, unknown>
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.ok(Date.now() - startedAt >= 200, 'waited for the attach')
  assert.ok(fakeDebugger.commands.some((command) => command.method === 'Runtime.evaluate' && command.sessionId === 's1' && String(command.params.expression).includes('performLocatorAction')), 'routed into the OOPIF session')
  // The top session's frame tree was consulted to tell an OOPIF from a same-process frame.
  assert.ok(fakeDebugger.commands.some((command) => command.method === 'Page.getFrameTree' && !command.sessionId))
})

test('a frame action during the placeholder → cross-site swap retries until the OOPIF session exists', async () => {
  const { fakeDebugger, session } = makeSession()
  await session.ensureReady()
  // Phase 1: the iframe is still the same-process about:blank placeholder: the
  // top frame tree lists it, the in-page helper finds nothing in it, and
  // frameScopeState reports it pending. Phase 2 (after 300 ms): the frame
  // committed cross-site, left the top tree and attached as session s1.
  let swapped = false
  const original = fakeDebugger.sendCommand.bind(fakeDebugger)
  fakeDebugger.sendCommand = async (method, params = {}, sessionId) => {
    if (method === 'Page.getFrameTree' && !sessionId && !swapped) {
      fakeDebugger.commands.push({ method, params, sessionId })
      return { frameTree: { frame: { id: 'main-frame' }, childFrames: [{ frame: { id: 'oopif-1', url: 'about:blank' } }] } }
    }
    if (method === 'Runtime.evaluate' && !sessionId) {
      const expression = String(params.expression || '')
      // frameScopeState is dispatched through performLocatorAction with the
      // action name in the serialized args, so match it first.
      if (expression.includes('"frameScopeState"')) {
        fakeDebugger.commands.push({ method, params, sessionId })
        return { result: { value: swapped ? { frames: 1, pending: 0, opaque: 1 } : { frames: 1, pending: 1, opaque: 0 } } }
      }
      if (expression.includes('helper["performLocatorAction"]')) {
        fakeDebugger.commands.push({ method, params, sessionId })
        return { result: { value: { ok: false, error: 'element not found', matchCount: 0 } } }
      }
    }
    return original(method, params, sessionId)
  }
  setTimeout(() => {
    swapped = true
    fakeDebugger.emit('message', {}, 'Target.attachedToTarget', { sessionId: 's1', targetInfo: { targetId: 't1', type: 'iframe' } })
  }, 300)
  const startedAt = Date.now()
  const result = await session.performLocatorAction(
    { kind: 'css', value: '#iframe-action', frameSelectors: ['#f'] },
    'click',
    { settleTimeoutMs: 5_000 },
  ) as Record<string, unknown>
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.ok(Date.now() - startedAt >= 300, 'retried across the swap')
  assert.ok(fakeDebugger.commands.some((command) => command.method === 'Runtime.evaluate' && String(command.params.expression).includes('"frameScopeState"')), 'consulted the frame scope state before retrying')
  assert.ok(fakeDebugger.commands.some((command) => command.method === 'Runtime.evaluate' && command.sessionId === 's1' && String(command.params.expression).includes('performLocatorAction')), 'ended up in the OOPIF session')
})

test('a frame-scoped miss in a settled frame still fails fast', async () => {
  const { fakeDebugger, session } = makeSession()
  await session.ensureReady()
  const original = fakeDebugger.sendCommand.bind(fakeDebugger)
  fakeDebugger.sendCommand = async (method, params = {}, sessionId) => {
    if (method === 'Page.getFrameTree' && !sessionId) {
      return { frameTree: { frame: { id: 'main-frame' }, childFrames: [{ frame: { id: 'oopif-1', url: 'http://same.example/child' } }] } }
    }
    if (method === 'Runtime.evaluate' && !sessionId) {
      const expression = String(params.expression || '')
      if (expression.includes('"frameScopeState"')) return { result: { value: { frames: 1, pending: 0, opaque: 0 } } }
      if (expression.includes('helper["performLocatorAction"]')) return { result: { value: { ok: false, error: 'element not found', matchCount: 0 } } }
    }
    return original(method, params, sessionId)
  }
  const startedAt = Date.now()
  const result = await session.performLocatorAction(
    { kind: 'css', value: '#missing', frameSelectors: ['#f'] },
    'click',
    { settleTimeoutMs: 5_000 },
  ) as Record<string, unknown>
  assert.equal(result.ok, false)
  assert.equal(result.error, 'element not found')
  assert.ok(Date.now() - startedAt < 1_000, 'no settle wait for a genuine miss')
})

test('a click inside an out-of-process iframe scrolls the frame owner into view from the parent session before measuring offsets', async () => {
  const { fakeDebugger, session } = makeSession()
  await session.ensureReady()
  fakeDebugger.emit('message', {}, 'Target.attachedToTarget', { sessionId: 's1', targetInfo: { targetId: 't1', type: 'iframe' } })
  await new Promise((resolve) => setTimeout(resolve, 30))

  const result = await session.performLocatorAction(
    { kind: 'css', value: '#iframe-action', frameSelectors: ['#f'] },
    'click',
  ) as Record<string, unknown>
  assert.equal(result.ok, true, JSON.stringify(result))

  const order = fakeDebugger.commands
    .filter((command) => ['DOM.scrollIntoViewIfNeeded', 'DOM.getContentQuads', 'Input.dispatchMouseEvent'].includes(command.method))
    .map((command) => `${command.method}${command.sessionId ? `@${command.sessionId}` : ''}${command.params.type ? `:${command.params.type}` : ''}`)
  assert.deepEqual(order.slice(0, 2), ['DOM.scrollIntoViewIfNeeded', 'DOM.getContentQuads'], 'frame owner scrolled in the PARENT session before its quads are read')

  // The click is dispatched on the OOPIF's own session at frame-local
  // coordinates: under the scaled desktop-viewport emulation a page-session
  // dispatch at top-level coordinates never reached the frame (overlay-frames
  // replay, Oct 6 2026). The frame owner is still scrolled into view and its
  // quads read, so the frame is on screen and the cursor/review point is right.
  const press = fakeDebugger.commands.find((command) => command.method === 'Input.dispatchMouseEvent' && command.params.type === 'mousePressed')
  assert.equal(press?.sessionId, 's1', 'pointer input goes to the OOPIF session')
  assert.deepEqual({ x: press?.params.x, y: press?.params.y }, { x: 101, y: 61 })
  // The in-frame helper ran in the OOPIF session.
  assert.ok(fakeDebugger.commands.some((command) => command.method === 'Runtime.evaluate' && command.sessionId === 's1' && String(command.params.expression).includes('performLocatorAction')))
})

test('RADIUS_OOPIF_INPUT_ROUTE=top keeps the legacy page-session dispatch at offset top-level coordinates', async () => {
  const previous = process.env.RADIUS_OOPIF_INPUT_ROUTE
  process.env.RADIUS_OOPIF_INPUT_ROUTE = 'top'
  try {
    const { fakeDebugger, session } = makeSession()
    await session.ensureReady()
    fakeDebugger.emit('message', {}, 'Target.attachedToTarget', { sessionId: 's1', targetInfo: { targetId: 't1', type: 'iframe' } })
    await new Promise((resolve) => setTimeout(resolve, 30))
    const result = await session.performLocatorAction(
      { kind: 'css', value: '#iframe-action', frameSelectors: ['#f'] },
      'click',
    ) as Record<string, unknown>
    assert.equal(result.ok, true, JSON.stringify(result))
    const press = fakeDebugger.commands.find((command) => command.method === 'Input.dispatchMouseEvent' && command.params.type === 'mousePressed')
    assert.equal(press?.sessionId, undefined)
    // In-frame point offset by the post-scroll frame position (573 + 61).
    assert.deepEqual({ x: press?.params.x, y: press?.params.y }, { x: 32 + 101, y: 573 + 61 })
  } finally {
    if (previous === undefined) delete process.env.RADIUS_OOPIF_INPUT_ROUTE
    else process.env.RADIUS_OOPIF_INPUT_ROUTE = previous
  }
})

test('OOPIF input remains frame-local while the native cursor uses scaled widget coordinates', async () => {
  const { fakeDebugger, session } = makeSession()
  await session.ensureReady()
  await session.applyViewportEmulation({ width: 1024, height: 640, deviceScaleFactor: 0, mobile: false, scale: 0.5 }, 0.5)
  fakeDebugger.emit('message', {}, 'Target.attachedToTarget', { sessionId: 's1', targetInfo: { targetId: 't1', type: 'iframe' } })
  await new Promise(resolve => setTimeout(resolve, 30))
  const activities: BrowserCursorActivity[] = []
  await withBrowserCursorActivity((_id, activity) => { activities.push(activity) }, () => session.performLocatorAction(
    { kind: 'css', value: '#iframe-action', frameSelectors: ['#f'] }, 'click',
  ))
  const press = fakeDebugger.commands.find(command => command.method === 'Input.dispatchMouseEvent' && command.params.type === 'mousePressed')
  assert.equal(press?.sessionId, 's1')
  assert.deepEqual({ x: press?.params.x, y: press?.params.y }, { x: 101, y: 61 })
  assert.deepEqual(activities.find(activity => activity.pressed)?.point, { x: (32 + 101) * 0.5, y: (573 + 61) * 0.5 })
})
