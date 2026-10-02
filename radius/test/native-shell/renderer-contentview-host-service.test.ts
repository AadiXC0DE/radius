import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererContentViewHostService,
  type RendererContentViewHostBinding,
} from '../../src/renderer/features/contentview/runtime/renderer-contentview-host-service.ts'

class FakeContentView extends EventTarget {
  boundWebContentsId: number | null = null
  readonly bindCalls: number[] = []
  focusCalls = 0
  syncCalls = 0
  unbindCalls = 0
  pendingBindAcks: Array<() => void> = []

  getBoundingClientRect(): DOMRect {
    return {
      bottom: 100,
      height: 100,
      left: 0,
      right: 200,
      top: 0,
      width: 200,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }
  }

  getBoundWebContentsId(): number | undefined {
    return this.boundWebContentsId ?? undefined
  }

  bindWebContents(webContents: ElectronWebContents): Promise<void> {
    this.bindCalls.push(webContents.id)
    this.boundWebContentsId = webContents.id
    return new Promise<void>((resolve) => {
      this.pendingBindAcks.push(resolve)
    })
  }

  unbindWebContents(): Promise<void> {
    this.unbindCalls += 1
    this.boundWebContentsId = null
    return Promise.resolve()
  }

  focusGuest(): boolean {
    this.focusCalls += 1
    return true
  }

  syncViewportRect(): boolean {
    this.syncCalls += 1
    return true
  }
}

function element(value: FakeContentView): ContentViewElement {
  return value as unknown as ContentViewElement
}

function webContents(id: number): ElectronWebContents {
  return {
    id,
    isDestroyed: false,
    url: `https://tab-${id}.test/`,
  } as unknown as ElectronWebContents
}

function binding(
  target: ElectronWebContents,
  overrides: Partial<RendererContentViewHostBinding> = {},
): RendererContentViewHostBinding {
  return {
    webContents: target,
    ...overrides,
  }
}

test('pane resize observations follow the current binding and stop after host replacement', () => {
  const callbacks: Array<() => void> = []
  const notified: Array<{ webContentsId: number; width: number; height: number }> = []
  let disconnects = 0
  const service = new RendererContentViewHostService({
    observe: (_element, callback) => {
      callbacks.push(callback)
      return { disconnect: () => { disconnects += 1 } }
    },
    notify: (event) => notified.push(event),
  })
  const owner = {}
  const view = new FakeContentView()
  service.mount('pane', owner, element(view))
  callbacks[0]()
  assert.equal(notified.length, 0)
  service.bind({ hostId: 'pane', webContentsId: 1 }, owner, binding(webContents(1)))
  callbacks[0]()
  service.bind({ hostId: 'pane', webContentsId: 2 }, owner, binding(webContents(2)))
  callbacks[0]()
  assert.deepEqual(notified.map((event) => event.webContentsId), [1, 2])
  assert.deepEqual(notified[1], { webContentsId: 2, width: 200, height: 100 })
  const release = service.mount('pane', {}, element(new FakeContentView()))
  callbacks[0]()
  assert.equal(notified.length, 2)
  assert.equal(disconnects, 1)
  release()
  assert.equal(disconnects, 2)
})

test('contentview host rebinds atomically and detaches only on host teardown', async () => {
  const service = new RendererContentViewHostService()
  const owner = {}
  const view = new FakeContentView()
  const first = webContents(1)
  const second = webContents(2)
  const bound: number[] = []
  const ready: number[] = []

  const releaseHost = service.mount('browser-cell:cell-1', owner, element(view))
  const releaseFirst = service.bind(
    { hostId: 'browser-cell:cell-1', webContentsId: 1 },
    owner,
    binding(first, {
      onBound: (_element, target) => bound.push(target.id),
      onBoundReady: (_element, target) => ready.push(target.id),
    }),
  )
  assert.deepEqual(view.bindCalls, [1])
  assert.deepEqual(bound, [1])

  assert.equal(releaseFirst(), true)
  assert.equal(view.unbindCalls, 0)

  service.bind(
    { hostId: 'browser-cell:cell-1', webContentsId: 2 },
    owner,
    binding(second, {
      onBound: (_element, target) => bound.push(target.id),
      onBoundReady: (_element, target) => ready.push(target.id),
    }),
  )
  assert.deepEqual(view.bindCalls, [1, 2])
  assert.deepEqual(bound, [1, 2])
  assert.equal(view.unbindCalls, 0)

  view.pendingBindAcks.shift()?.()
  view.pendingBindAcks.shift()?.()
  await Promise.resolve()
  assert.deepEqual(ready, [2])

  assert.equal(service.focus('browser-cell:cell-1', owner, 1), false)
  assert.equal(service.focus('browser-cell:cell-1', owner, 2), true)
  assert.equal(service.syncViewportRect('browser-cell:cell-1', owner, 2), true)
  assert.equal(view.focusCalls, 1)
  assert.equal(view.syncCalls, 1)

  assert.equal(releaseHost(), true)
  assert.equal(view.unbindCalls, 1)
})

test('contentview host refreshes callbacks without rebinding an unchanged native identity', () => {
  const service = new RendererContentViewHostService()
  const owner = {}
  const view = new FakeContentView()
  view.boundWebContentsId = 7
  const target = webContents(7)
  const calls: string[] = []

  service.mount('browser-cell:cell-7', owner, element(view))
  service.bind(
    { hostId: 'browser-cell:cell-7', webContentsId: 7 },
    owner,
    binding(target, {
      onBound: () => calls.push('bound'),
      onBoundReady: () => calls.push('ready'),
    }),
  )

  assert.deepEqual(view.bindCalls, [])
  assert.deepEqual(calls, ['bound', 'ready'])
})

test('contentview host rejects stale owner and element cleanup after replacement', () => {
  const service = new RendererContentViewHostService()
  const firstOwner = {}
  const secondOwner = {}
  const firstView = new FakeContentView()
  const secondView = new FakeContentView()
  firstView.boundWebContentsId = 1
  secondView.boundWebContentsId = 2

  const staleSameOwnerRelease = service.mount(
    'browser-cell:stable',
    firstOwner,
    element(firstView),
  )
  const releaseFirst = service.mount(
    'browser-cell:stable',
    firstOwner,
    element(firstView),
  )
  assert.equal(staleSameOwnerRelease(), false)
  assert.equal(firstView.unbindCalls, 0)
  const releaseSecond = service.mount(
    'browser-cell:stable',
    secondOwner,
    element(secondView),
  )

  assert.equal(firstView.unbindCalls, 1)
  assert.equal(releaseFirst(), false)
  assert.equal(secondView.unbindCalls, 0)
  assert.equal(service.isBoundTo('browser-cell:stable', secondOwner, 2), true)
  assert.equal(releaseSecond(), true)
  assert.equal(secondView.unbindCalls, 1)
})

test('contentview host cancels delayed binds without detaching the current surface', async () => {
  const service = new RendererContentViewHostService()
  const owner = {}
  const view = new FakeContentView()
  view.boundWebContentsId = 1
  service.mount('browser-cell:delayed', owner, element(view))

  const release = service.bind(
    { hostId: 'browser-cell:delayed', webContentsId: 2 },
    owner,
    binding(webContents(2), { bindDelayMs: 10 }),
  )
  assert.equal(release(), true)
  await new Promise((resolve) => setTimeout(resolve, 20))

  assert.deepEqual(view.bindCalls, [])
  assert.equal(view.boundWebContentsId, 1)
  assert.equal(view.unbindCalls, 0)
})

test('contentview host synchronizes every currently bound mounted viewport', () => {
  const service = new RendererContentViewHostService()
  const firstOwner = {}
  const secondOwner = {}
  const firstView = new FakeContentView()
  const secondView = new FakeContentView()
  firstView.boundWebContentsId = 31
  secondView.boundWebContentsId = 32

  service.mount('browser-cell:first', firstOwner, element(firstView))
  service.mount('browser-cell:second', secondOwner, element(secondView))
  service.bind(
    { hostId: 'browser-cell:first', webContentsId: 31 },
    firstOwner,
    binding(webContents(31)),
  )
  service.bind(
    { hostId: 'browser-cell:second', webContentsId: 32 },
    secondOwner,
    binding(webContents(32)),
  )

  assert.equal(service.syncMountedViewportRects(), 2)
  assert.equal(firstView.syncCalls, 1)
  assert.equal(secondView.syncCalls, 1)
})
