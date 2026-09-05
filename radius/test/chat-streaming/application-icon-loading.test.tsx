import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { BrowserToolTargetInfo } from '@inspector/chat-core/agent/browser-harness'
import { ComputerUseApplicationIcon } from '../../src/renderer/features/chat/components/computer-use-application-icon'
import {
  applicationIconCacheKey,
  ensureApplicationIcon,
  getApplicationIconSnapshot,
  preloadApplicationIcons,
} from '../../src/renderer/features/chat/components/application-icon-cache'

let dom: JSDOM
let root: Root
let container: HTMLDivElement
let restoreGlobals: () => void
let sequence = 0
const icon = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='
const className = 'size-3.5 shrink-0 text-current opacity-75'
function identity(): BrowserToolTargetInfo {
  return { applicationName: `Fixture-${++sequence}` }
}
function installResolver(resolve: (target: BrowserToolTargetInfo) => Promise<string | null>): void {
  Object.defineProperty(dom.window, 'browserShell', { configurable: true, value: { resolveChatApplicationIcon: resolve } })
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
beforeEach(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>')
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true }
  const previous = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value })
  restoreGlobals = () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  dom.window.close()
  restoreGlobals()
})

test('cold rows reserve the browser-icon size without displaying a pointer while loading', async () => {
  const pending = deferred<string | null>()
  installResolver(() => pending.promise)
  await act(async () => root.render(<ComputerUseApplicationIcon target={identity()} className={className} />))
  const placeholder = container.querySelector('[data-browser-activity-icon="application-loading"]')
  assert.equal(placeholder?.tagName, 'SPAN')
  assert.equal(placeholder?.getAttribute('class'), className)
  assert.equal(container.querySelector('svg'), null)
  await act(async () => pending.resolve(icon))
  const image = container.querySelector('img')!
  assert.ok(image)
  assert.equal(image.style.opacity, '1')
  assert.equal(image.style.transform, 'scale(1.15)')
  assert.ok(image.classList.contains('size-3.5'))
  assert.ok(image.classList.contains('object-contain'))
})

test('preloaded collapsed-row icons render immediately on first expansion without new requests', async () => {
  const target = identity()
  let calls = 0
  installResolver(async () => { calls += 1; return icon })
  preloadApplicationIcons([target, target, target])
  await ensureApplicationIcon(target)
  assert.equal(calls, 1)
  await act(async () => root.render(<>{[0, 1, 2].map((i) => <ComputerUseApplicationIcon key={i} target={target} className={className} />)}</>))
  assert.equal(container.querySelectorAll('img').length, 3)
  assert.equal(container.querySelector('[data-browser-activity-icon="application-loading"]'), null)
  assert.equal(container.querySelector('svg'), null)
  assert.equal(calls, 1)
})

test('preloading and concurrent cold rows share one in-flight request and update together', async () => {
  const target = identity()
  const pending = deferred<string | null>()
  let calls = 0
  installResolver(() => { calls += 1; return pending.promise })
  preloadApplicationIcons([target, target])
  const first = ensureApplicationIcon(target)
  assert.equal(first, ensureApplicationIcon(target))
  await act(async () => root.render(<>{[0, 1, 2].map((i) => <ComputerUseApplicationIcon key={i} target={target} />)}</>))
  assert.equal(calls, 1)
  assert.equal(container.querySelector('svg'), null)
  await act(async () => pending.resolve(icon))
  assert.equal(container.querySelectorAll('img').length, 3)
  await act(async () => root.render(null))
  await act(async () => root.render(<ComputerUseApplicationIcon target={target} />))
  assert.equal(container.querySelectorAll('img').length, 1)
  assert.equal(calls, 1)
})

test('late completion of an old target never replaces the current target icon', async () => {
  const oldTarget = identity()
  const newTarget = identity()
  const oldPending = deferred<string | null>()
  const newPending = deferred<string | null>()
  installResolver((target) => target.applicationName === oldTarget.applicationName ? oldPending.promise : newPending.promise)
  await act(async () => root.render(<ComputerUseApplicationIcon target={oldTarget} />))
  await act(async () => root.render(<ComputerUseApplicationIcon target={newTarget} />))
  await act(async () => oldPending.resolve(icon))
  assert.equal(container.querySelector('img'), null)
  assert.equal(container.querySelector('svg'), null)
  await act(async () => newPending.resolve(null))
  assert.ok(container.querySelector('[data-browser-activity-icon="application-fallback"]'))
})

test('missing icons and resolver failures show the pointer only after lookup completes', async () => {
  installResolver(async (target) => {
    if (target.applicationId) throw new Error('native unavailable')
    return null
  })
  for (const target of [identity(), { applicationId: `missing-${++sequence}` }]) {
    await act(async () => root.render(<ComputerUseApplicationIcon target={target} className={className} />))
    assert.ok(container.querySelector('svg[data-browser-activity-icon="application-fallback"]'))
    assert.equal(container.querySelector('img'), null)
  }
})

test('image decode errors use a stable fallback instead of retrying every mount', async () => {
  const target = identity()
  let calls = 0
  installResolver(async () => { calls += 1; return icon })
  await act(async () => root.render(<ComputerUseApplicationIcon target={target} />))
  await act(async () => container.querySelector('img')!.dispatchEvent(new dom.window.Event('error')))
  assert.ok(container.querySelector('[data-browser-activity-icon="application-fallback"]'))
  await act(async () => root.render(null))
  await act(async () => root.render(<ComputerUseApplicationIcon target={target} />))
  assert.ok(container.querySelector('[data-browser-activity-icon="application-fallback"]'))
  assert.equal(calls, 1)
})

test('preloading name-only and ID-only identities covers both without guessing app aliases', async () => {
  const target = identity()
  const byId = { applicationId: `id-${++sequence}` }
  let calls = 0
  installResolver(async () => { calls += 1; return icon })
  preloadApplicationIcons([target, byId, target, { url: 'https://example.com/' }])
  await Promise.all([ensureApplicationIcon(target), ensureApplicationIcon(byId)])
  assert.equal(calls, 2)
  assert.equal(getApplicationIconSnapshot(applicationIconCacheKey(target)), icon)
  assert.equal(getApplicationIconSnapshot(applicationIconCacheKey(byId)), icon)
})

test('unmounting an in-flight row preserves the result for later expansion', async () => {
  const target = identity()
  const pending = deferred<string | null>()
  installResolver(() => pending.promise)
  await act(async () => root.render(<ComputerUseApplicationIcon target={target} />))
  await act(async () => root.render(null))
  await act(async () => pending.resolve(icon))
  await act(async () => root.render(<ComputerUseApplicationIcon target={target} />))
  assert.ok(container.querySelector('img'))
  assert.equal(container.querySelector('svg'), null)
})
