import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createActiveContentViewRegistry } from '../../src/renderer/features/tabs/state/active-contentview-registry.ts'
import type { BrowserPasswordSavePromptRequest, WebContentsHandle } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'
import type { PasswordSavePromptDecision, PasswordSavePromptShowRequest } from '../../src/shared/password-save-prompt/contracts.ts'

const requestEvent = 'browser-shell:password-save-request'
// Keep the real component and registry; replace the application context and
// unrelated TabManager module graph so this suite never loads Electron/UI.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@renderer/features/tabs/context/tabs-context') {
      return { shortCircuit: true, url: 'data:text/javascript,export const useTabsFrameActions = () => globalThis.__passwordPromptTestActions' }
    }
    if (specifier === '@renderer/features/tabs/runtime/tab-manager.ts') {
      return { shortCircuit: true, url: `data:text/javascript,export const BROWSER_PASSWORD_SAVE_REQUEST_EVENT = ${JSON.stringify(requestEvent)}` }
    }
    return nextResolve(specifier, context)
  },
})
const { PasswordSavePromptOverlay } = await import('../../src/renderer/features/passwords/components/password-save-prompt-overlay.tsx')
hooks.deregister()

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

class FakeWebContents extends EventTarget {
  isDestroyed = false
  constructor(readonly id: number) { super() }
  destroy() {
    this.isDestroyed = true
    this.dispatchEvent(new Event('destroyed'))
  }
}

async function harness(availability = Promise.resolve(true)) {
  const dom = new JSDOM('<!doctype html><div class="browser-frame" id="root"></div>', { pretendToBeVisual: true })
  const registry = createActiveContentViewRegistry()
  const first = new FakeWebContents(1)
  const second = new FakeWebContents(2)
  const handles = new Map([[1, first], [2, second]])
  let boundId = 1
  const element = { getBoundWebContentsId: () => boundId } as ContentViewElement
  registry.bind('cell', element)
  registry.setActiveCellId('cell')
  const shown: PasswordSavePromptShowRequest[] = []
  const hidden: string[] = []
  const decisions = new Map<string, ReturnType<typeof deferred<PasswordSavePromptDecision>>>()
  const ownerDepartureListeners = new Set<() => void>()
  const globals: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    __passwordPromptTestActions: {
      getContentViewElement: registry.getActive,
      getWebContentsById: (id: number) => handles.get(id) ?? null,
      subscribeContentViewChange: registry.subscribeActiveChange,
    },
  }
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  Object.assign(dom.window, { browserShell: { passwordSavePrompt: {
    onOwnerDeparture(callback: () => void) {
      ownerDepartureListeners.add(callback)
      return () => { ownerDepartureListeners.delete(callback) }
    },
    isNativeAvailable: () => availability,
    show(request: PasswordSavePromptShowRequest) {
      shown.push(request)
      const result = deferred<PasswordSavePromptDecision>()
      decisions.set(request.promptId, result)
      return result.promise
    },
    async hide({ promptId }: { promptId: string }) { hidden.push(promptId); return true },
  } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  let mounted = true
  await act(async () => { root.render(React.createElement(PasswordSavePromptOverlay)) })
  const unmount = async () => {
    if (!mounted) return
    mounted = false
    await act(async () => { root.unmount() })
  }
  return {
    first, second, shown, hidden, decisions, dom, registry, handles, ownerDepartureListeners,
    async departOwner() {
      await act(async () => { for (const listener of ownerDepartureListeners) listener() })
    },
    async request(id: string, owner = first) {
      const resolved: string[] = []
      const request: BrowserPasswordSavePromptRequest = {
        id, webContents: owner as unknown as WebContentsHandle,
        origin: 'https://example.test', username: 'test', isUpdate: false,
        resolve: (decision) => resolved.push(decision),
      }
      await act(async () => {
        dom.window.dispatchEvent(new dom.window.CustomEvent(requestEvent, { detail: request }))
      })
      return resolved
    },
    async rebind(id: number) {
      await act(async () => { boundId = id; registry.bind('cell', element) })
    },
    unmount,
    async cleanup() {
      await unmount()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
      dom.window.close()
    },
  }
}

test('background request declines without replacing the foreground native prompt', async (t) => {
  const h = await harness(); t.after(h.cleanup)
  const foreground = await h.request('foreground')
  const background = await h.request('background', h.second)
  assert.deepEqual(background, ['decline'])
  assert.deepEqual(foreground, [])
  assert.deepEqual(h.shown.map((request) => request.promptId), ['foreground'])
  assert.deepEqual(h.hidden, [])
})

test('delayed availability cannot show a replaced request', async (t) => {
  const available = deferred<boolean>()
  const h = await harness(available.promise); t.after(h.cleanup)
  const old = await h.request('old')
  const current = await h.request('current')
  await act(async () => { available.resolve(true) })
  assert.deepEqual(old, ['decline'])
  assert.deepEqual(current, [])
  assert.deepEqual(h.shown.map((request) => request.promptId), ['current'])
})

for (const departure of ['unmount', 'destroy', 'rebind', 'owner-window', 'hidden'] as const) {
  test(`delayed availability cannot revive a request after ${departure}`, async (t) => {
    const available = deferred<boolean>()
    const h = await harness(available.promise); t.after(h.cleanup)
    const resolved = await h.request('pending')
    if (departure === 'unmount') await h.unmount()
    else if (departure === 'rebind') await h.rebind(2)
    else if (departure === 'owner-window') await h.departOwner()
    else await act(async () => {
      if (departure === 'destroy') h.first.destroy()
      if (departure === 'hidden') {
        Object.defineProperty(h.dom.window.document, 'hidden', { configurable: true, value: true })
        h.dom.window.document.dispatchEvent(new h.dom.window.Event('visibilitychange'))
      }
    })
    await act(async () => { available.resolve(true) })
    assert.deepEqual(h.shown, [])
    assert.deepEqual(resolved, ['decline'])
  })
}

for (const nativeAvailable of [true, false]) {
  test(`DOM blur preserves pending and shown ${nativeAvailable ? 'native' : 'fallback'} prompt`, async (t) => {
    const available = deferred<boolean>()
    const h = await harness(available.promise); t.after(h.cleanup)
    assert.equal(h.ownerDepartureListeners.size, 1)
    const resolved = await h.request('guest-focus')
    await act(async () => { h.dom.window.dispatchEvent(new h.dom.window.Event('blur')) })
    assert.deepEqual(resolved, [])
    await act(async () => { available.resolve(nativeAvailable) })
    await act(async () => { h.dom.window.dispatchEvent(new h.dom.window.Event('blur')) })
    assert.deepEqual(resolved, [])
    assert.equal(h.shown.length, nativeAvailable ? 1 : 0)
    assert.equal(!!h.dom.window.document.querySelector('[role="dialog"]'), !nativeAvailable)
    await h.departOwner()
    await h.departOwner()
    assert.deepEqual(resolved, ['decline'])
    assert.deepEqual(h.hidden, nativeAvailable ? ['guest-focus'] : [])
    await h.unmount()
    assert.equal(h.ownerDepartureListeners.size, 0)
  })

  test(`departure then refocus cannot revive pending ${nativeAvailable ? 'native' : 'fallback'} request`, async (t) => {
    const available = deferred<boolean>()
    const h = await harness(available.promise); t.after(h.cleanup)
    const resolved = await h.request('pending')
    await h.departOwner()
    await act(async () => {
      h.dom.window.dispatchEvent(new h.dom.window.Event('focus'))
      available.resolve(nativeAvailable)
    })
    assert.deepEqual(resolved, ['decline'])
    assert.deepEqual(h.shown, [])
    assert.equal(h.dom.window.document.querySelector('[role="dialog"]'), null)
  })
}

test('native request destruction resolves once even when native save arrives late', async (t) => {
  const h = await harness(); t.after(h.cleanup)
  const resolved = await h.request('native')
  await act(async () => { h.first.destroy(); h.decisions.get('native')!.resolve('save') })
  assert.deepEqual(h.hidden, ['native'])
  assert.deepEqual(resolved, ['decline'])
})

test('same-element tab rebind dismisses permanently; stale native completion cannot settle replacement', async (t) => {
  const h = await harness(); t.after(h.cleanup)
  const first = await h.request('first')
  await h.rebind(2)
  const second = await h.request('second', h.second)
  await act(async () => { h.decisions.get('first')!.resolve('save') })
  assert.deepEqual(first, ['decline'])
  assert.deepEqual(second, [])
  assert.deepEqual(h.hidden, ['first'])
  await h.rebind(1)
  assert.deepEqual(second, ['decline'])
  assert.equal(h.shown.length, 2, 'returning to the original tab never restores its prompt')
})

test('request must match the live TabManager handle, not just a recycled numeric id', async (t) => {
  const h = await harness(); t.after(h.cleanup)
  h.handles.set(1, new FakeWebContents(1))
  assert.deepEqual(await h.request('stale-handle'), ['decline'])
  assert.deepEqual(h.shown, [])
})

for (const decision of ['save', 'decline', 'never', 'dismiss'] as const) {
  test(`native ${decision} settles the owner once and detaches destruction cleanup`, async (t) => {
    const h = await harness(); t.after(h.cleanup)
    const resolved = await h.request('native')
    await act(async () => { h.decisions.get('native')!.resolve(decision) })
    await act(async () => { h.first.destroy() })
    assert.deepEqual(resolved, [decision === 'dismiss' ? 'decline' : decision])
    assert.deepEqual(h.hidden, [])
  })
}

test('fallback follows the same owner departure and ignores modified Enter', async (t) => {
  const h = await harness(Promise.resolve(false)); t.after(h.cleanup)
  const resolved = await h.request('fallback')
  assert.ok(h.dom.window.document.querySelector('[role="dialog"]'))
  await act(async () => {
    h.dom.window.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', metaKey: true }))
  })
  assert.deepEqual(resolved, [])
  await h.rebind(2)
  assert.deepEqual(resolved, ['decline'])
  assert.equal(h.dom.window.document.querySelector('[role="dialog"]'), null)
})
