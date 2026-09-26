import assert from 'node:assert/strict'
import test from 'node:test'

import {
  TabHoverCardPresenter,
  type TabHoverCardPresentationHost,
} from '../../src/renderer/features/tabs/runtime/tab-hover-card-presenter.ts'
import type { TabHoverCardActionEvent } from '../../src/renderer/features/tabs/runtime/tab-hover-card-controller.ts'
import type {
  TabHoverCardButtonEvent,
  TabHoverCardHoverEvent,
  TabHoverCardShowRequest,
} from '../../src/shared/tab-hover-card/contracts.ts'

type TimerHandle = ReturnType<typeof setTimeout>

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function flushPromises(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

function makeHarness() {
  let now = 1_000
  let nextTimerId = 0
  let buttonListener: ((event: TabHoverCardButtonEvent) => void) | null = null
  let hoverListener: ((event: TabHoverCardHoverEvent) => void) | null = null
  let blurListener: (() => void) | null = null
  let pageHideListener: (() => void) | null = null
  let unsubscribeCount = 0
  const timers = new Map<TimerHandle, { callback: () => void; delayMs: number }>()
  const showRequests: TabHoverCardShowRequest[] = []
  const hiddenPromptIds: string[] = []
  let ensureFavicon: TabHoverCardPresentationHost['ensureFavicon'] = async (favicon) => (
    favicon ? `data:${favicon}` : null
  )

  const subscribe = <Listener>(assign: (listener: Listener | null) => void) => (
    listener: Listener,
  ) => {
    assign(listener)
    return () => {
      unsubscribeCount += 1
      assign(null)
    }
  }
  const host: TabHoverCardPresentationHost = {
    clearTimer: (timer) => { timers.delete(timer) },
    ensureFavicon: (favicon) => ensureFavicon(favicon),
    hide: async ({ promptId }) => {
      hiddenPromptIds.push(promptId)
      return true
    },
    now: () => now,
    screenOrigin: () => ({ x: 100, y: 200 }),
    setTimer: (callback, delayMs) => {
      const timer = ++nextTimerId as unknown as TimerHandle
      timers.set(timer, { callback, delayMs })
      return timer
    },
    show: async (request) => {
      showRequests.push(request)
      return true
    },
    subscribeButton: subscribe((listener) => { buttonListener = listener }),
    subscribeHover: subscribe((listener) => { hoverListener = listener }),
    subscribeWindowBlur: subscribe((listener) => { blurListener = listener }),
    subscribeWindowPageHide: subscribe((listener) => { pageHideListener = listener }),
  }
  const presenter = new TabHoverCardPresenter(host)

  return {
    emitBlur: () => blurListener?.(),
    emitButton: (event: TabHoverCardButtonEvent) => buttonListener?.(event),
    emitHover: (event: TabHoverCardHoverEvent) => hoverListener?.(event),
    emitPageHide: () => pageHideListener?.(),
    hiddenPromptIds,
    presenter,
    runOnlyTimer: () => {
      assert.equal(timers.size, 1)
      const [timer, scheduled] = [...timers.entries()][0]
      timers.delete(timer)
      scheduled.callback()
      return scheduled.delayMs
    },
    setEnsureFavicon: (resolver: TabHoverCardPresentationHost['ensureFavicon']) => {
      ensureFavicon = resolver
    },
    setNow: (value: number) => { now = value },
    showRequests,
    timers,
    unsubscribeCount: () => unsubscribeCount,
  }
}

test('presenter applies cold and warm timing, screen geometry, and native button routing', async () => {
  const harness = makeHarness()
  const actions: TabHoverCardActionEvent[] = []
  harness.presenter.start()
  harness.presenter.requestShowAtRect(
    { x: 10.4, y: 20.4, width: 100.2, height: 30.2 },
    {
      tabId: 7,
      title: 'Example',
      url: 'https://example.com/path',
      favicon: 'favicon.png',
      pinned: true,
      placement: 'right',
      resolveBookmarkFilled: async () => true,
      onActionButton: (event) => actions.push(event),
    },
  )

  assert.equal(harness.runOnlyTimer(), 500)
  await flushPromises()
  assert.equal(harness.showRequests.length, 1)
  const request = harness.showRequests[0]
  assert.match(request.promptId, /^tab-hover-card:/)
  assert.deepEqual(request.anchorRect, { x: 110, y: 220, width: 100, height: 30 })
  assert.equal(request.coordinateSpace, 'screen')
  assert.equal(request.host, 'example.com')
  assert.equal(request.faviconDataUri, 'data:favicon.png')
  assert.equal(request.bookmarkFilled, true)
  assert.equal(request.pinned, true)
  assert.equal(request.placement, 'right')
  assert.deepEqual(request.items, [{
    title: 'Example',
    url: 'https://example.com/path',
    host: 'example.com',
  }])

  harness.emitButton({
    promptId: request.promptId,
    action: 'click',
    buttonId: 'comment',
    buttonAnchorRect: { x: 400, y: 300, width: 24, height: 20 },
  })
  assert.deepEqual(actions, [{
    action: 'click',
    anchorRect: { x: 400, y: 300, width: 24, height: 20 },
    anchorCoordinateSpace: 'screen',
    buttonId: 'comment',
    splitMenuPlacement: 'left',
    tabId: 7,
  }])
  assert.deepEqual(harness.hiddenPromptIds, [request.promptId])

  harness.presenter.requestShowAtRect(
    { x: 12, y: 22, width: 100, height: 30 },
    { tabId: 8, title: 'Warm', url: 'https://warm.test', placement: 'right' },
  )
  assert.equal(harness.runOnlyTimer(), 0)
})

test('presenter suppresses stale asynchronous results even for repeated requests of one tab', async () => {
  const harness = makeHarness()
  const oldFavicon = deferred<string | null | undefined>()
  const newFavicon = deferred<string | null | undefined>()
  harness.setEnsureFavicon((favicon) => {
    if (favicon === 'old.png') return oldFavicon.promise
    if (favicon === 'new.png') return newFavicon.promise
    return Promise.resolve(null)
  })

  harness.presenter.requestShowAtRect(
    { x: 10, y: 20, width: 100, height: 30 },
    { tabId: 7, title: 'Old', url: 'https://old.test', favicon: 'old.png' },
  )
  assert.equal(harness.runOnlyTimer(), 500)
  harness.presenter.requestShowAtRect(
    { x: 10, y: 20, width: 100, height: 30 },
    { tabId: 7, title: 'New', url: 'https://new.test', favicon: 'new.png' },
  )
  assert.equal(harness.runOnlyTimer(), 500)

  oldFavicon.resolve('data:old')
  await flushPromises()
  assert.equal(harness.showRequests.length, 0)

  newFavicon.resolve('data:new')
  await flushPromises()
  assert.deepEqual(harness.showRequests.map((request) => request.title), ['New'])
  assert.equal(harness.showRequests[0].faviconDataUri, 'data:new')
})

test('presenter owns hover grace, window hiding, and subscription disposal', async () => {
  const harness = makeHarness()
  harness.presenter.start()
  harness.presenter.start()
  harness.presenter.requestShowAtRect(
    { x: 0, y: 0, width: 100, height: 30 },
    { tabId: 1, title: 'Visible', url: 'https://visible.test' },
  )
  assert.equal(harness.runOnlyTimer(), 500)
  await flushPromises()
  const promptId = harness.showRequests[0].promptId

  harness.presenter.scheduleHide()
  assert.equal(harness.runOnlyTimer(), 140)
  assert.deepEqual(harness.hiddenPromptIds, [promptId])

  harness.presenter.requestShowAtRect(
    { x: 0, y: 0, width: 100, height: 30 },
    { tabId: 2, title: 'Again', url: 'https://again.test' },
  )
  assert.equal(harness.runOnlyTimer(), 0)
  await flushPromises()
  const nextPromptId = harness.showRequests.at(-1)?.promptId
  assert.ok(nextPromptId)
  harness.emitHover({ promptId: nextPromptId, hovered: true })
  harness.presenter.scheduleHide()
  assert.equal(harness.timers.size, 0)
  harness.emitHover({ promptId: nextPromptId, hovered: false })
  assert.equal(harness.hiddenPromptIds.at(-1), nextPromptId)

  harness.emitBlur()
  harness.emitPageHide()
  harness.presenter.dispose()
  assert.equal(harness.unsubscribeCount(), 4)
})
