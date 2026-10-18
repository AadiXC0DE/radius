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
  TabHoverCardUpdateRequest,
  TabHoverPreviewPane,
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
  let suppressionListener: (() => void) | null = null
  let suppressed = false
  let unsubscribeCount = 0
  const timers = new Map<TimerHandle, { callback: () => void; delayMs: number }>()
  const showRequests: TabHoverCardShowRequest[] = []
  const updateRequests: TabHoverCardUpdateRequest[] = []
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
    isSuppressed: () => suppressed,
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
    update: async request => { updateRequests.push(request); return true },
    subscribeButton: subscribe((listener) => { buttonListener = listener }),
    subscribeHover: subscribe((listener) => { hoverListener = listener }),
    subscribeSuppression: subscribe((listener) => { suppressionListener = listener }),
    subscribeWindowBlur: subscribe((listener) => { blurListener = listener }),
    subscribeWindowPageHide: subscribe((listener) => { pageHideListener = listener }),
  }
  const presenter = new TabHoverCardPresenter(host)

  return {
    emitBlur: () => blurListener?.(),
    emitButton: (event: TabHoverCardButtonEvent) => buttonListener?.(event),
    emitHover: (event: TabHoverCardHoverEvent) => hoverListener?.(event),
    emitPageHide: () => pageHideListener?.(),
    setSuppressed: (value: boolean) => {
      suppressed = value
      if (value) suppressionListener?.()
    },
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
    updateRequests,
    timers,
    unsubscribeCount: () => unsubscribeCount,
  }
}

const PREVIEW = 'data:image/png;base64,aW1hZ2U='

test('activation dismisses immediately and resets visible, warm, and pending hover to the full dwell', async () => {
  for (const phase of ['visible', 'leave-grace', 'warm', 'pending', 'preparing'] as const) {
    const h = makeHarness()
    const rect = { x: 10, y: 20, width: 100, height: 30 }
    const payload = { tabId: 7, title: 'Page', url: 'https://example.test' }
    const favicon = deferred<string | null>()
    const preview = deferred<string | null>()
    if (phase === 'preparing') h.setEnsureFavicon(() => favicon.promise)
    h.presenter.requestShowAtRect(rect, { ...payload, resolvePreviewImage: () => preview.promise })
    if (phase !== 'pending') {
      assert.equal(h.runOnlyTimer(), 500)
      await flushPromises()
    }
    if (phase === 'leave-grace') h.presenter.scheduleHide()
    if (phase === 'warm') h.presenter.hide()
    const shown = h.showRequests.length

    h.presenter.hide({ resetDelay: true })
    assert.equal(h.timers.size, 0, phase)
    assert.equal(h.hiddenPromptIds.length, shown, 'A visible card closes without waiting for leave grace')
    favicon.resolve(null)
    preview.resolve(PREVIEW)
    await flushPromises()
    assert.equal(h.showRequests.length, shown, 'Late preparation cannot reopen a dismissed card')
    assert.deepEqual(h.updateRequests, [], 'Late preview data cannot update a dismissed card')

    for (const tabId of [7, 8]) {
      h.presenter.requestShowAtRect(rect, { ...payload, tabId })
      assert.equal([...h.timers.values()][0].delayMs, 500, `${phase}: tab ${tabId} waits a full dwell`)
      h.presenter.hide({ resetDelay: true })
    }
    h.presenter.dispose()
  }
})

test('pinned bottom-right offset follows tile height once and survives preview updates and card entry', async () => {
  for (const height of [32, 40, 52]) {
    const h = makeHarness()
    const capture = deferred<string | null>()
    h.presenter.start()
    h.presenter.requestShowAtRect({ x: 182, y: 18, width: 172, height }, {
      tabId: 7, title: 'Pinned page', url: 'https://pinned.test', pinned: true,
      placement: 'right', anchorOffsetY: 'anchor-height', resolvePreviewImage: () => capture.promise,
    })
    h.runOnlyTimer()
    await flushPromises()
    const request = h.showRequests[0]
    assert.equal(request.coordinateSpace, 'screen')
    assert.deepEqual(request.anchorRect, { x: 282, y: 218 + height, width: 172, height })
    h.presenter.scheduleHide()
    h.emitHover({ promptId: request.promptId, hovered: true })
    assert.equal(h.timers.size, 0)
    capture.resolve(PREVIEW)
    await flushPromises()
    assert.equal(h.updateRequests.length, 1)
    assert.deepEqual(h.hiddenPromptIds, [])
    assert.equal(h.showRequests.length, 1, 'An arriving image updates the card instead of applying the offset again')
    h.presenter.dispose()
  }
})

test('split composites update atomically and late work cannot paint a retargeted, hidden, or suppressed card', async () => {
  const panes: TabHoverPreviewPane[] = [
    { tabId: 7, title: 'Left', rect: { x: 0, y: 0, width: 0.4, height: 1 }, previewDataUri: PREVIEW },
    { tabId: 8, title: 'Right', rect: { x: 0.4, y: 0, width: 0.6, height: 1 }, previewDataUri: null },
  ]
  for (const change of ['none', 'retarget', 'hide', 'suppressed', 'dispose'] as const) {
    const h = makeHarness()
    const capture = deferred<TabHoverPreviewPane[] | null>()
    let reads = 0
    const rect = { x: 10, y: 20, width: 100, height: 30 }
    h.presenter.requestShowAtRect(rect, { tabId: 7, title: 'Left', url: 'https://left.test',
      previewPanes: panes, resolvePreviewPanes: () => { reads++; return capture.promise } })
    assert.equal(reads, 0)
    h.runOnlyTimer()
    await flushPromises()
    assert.equal(reads, 1)
    assert.deepEqual(h.showRequests[0].previewPanes, panes)
    if (change === 'retarget') h.presenter.requestShowAtRect(rect,
      { tabId: 9, title: 'Other', url: 'https://other.test' })
    if (change === 'hide') h.presenter.hide()
    if (change === 'suppressed') h.setSuppressed(true)
    if (change === 'dispose') h.presenter.dispose()
    const ready = panes.map(pane => ({ ...pane, previewDataUri: PREVIEW }))
    capture.resolve(ready)
    await flushPromises()
    if (change === 'none') assert.deepEqual(h.updateRequests, [{ ...h.showRequests[0], previewPanes: ready }])
    else assert.deepEqual(h.updateRequests, [], change)
    h.presenter.dispose()
  }
})

test('opening the omnibox dismisses a visible card and fences its pending preview', async () => {
  const h = makeHarness()
  const preview = deferred<string | null>()
  const rect = { x: 10, y: 20, width: 100, height: 30 }
  const payload = { tabId: 7, title: 'Page', url: 'https://example.test',
    resolvePreviewImage: () => preview.promise }
  h.presenter.requestShowAtRect(rect, payload)
  h.runOnlyTimer()
  await flushPromises()
  assert.equal(h.showRequests.length, 1)
  h.setSuppressed(true)
  assert.deepEqual(h.hiddenPromptIds, [h.showRequests[0].promptId])
  preview.resolve(PREVIEW)
  await flushPromises()
  assert.equal(h.updateRequests.length, 0)
  h.presenter.requestShowAtRect(rect, payload)
  assert.equal(h.timers.size, 0, 'Hover cannot queue work behind the omnibox')
  h.setSuppressed(false)
  assert.equal(h.timers.size, 0, 'Closing the menu must not replay stale hover')
  h.presenter.requestShowAtRect(rect, payload)
  h.runOnlyTimer()
  await flushPromises()
  assert.equal(h.showRequests.length, 2, 'Fresh hover resumes after closing')
  h.presenter.dispose()
})

test('omnibox suppression cancels dwell and invalidates in-flight favicon work across reopen', async () => {
  for (const phase of ['before-subscription', 'dwell', 'favicon'] as const) {
    const h = makeHarness()
    const favicon = deferred<string | null>()
    h.setEnsureFavicon(() => favicon.promise)
    let previewReads = 0
    const rect = { x: 0, y: 0, width: 100, height: 30 }
    const payload = { tabId: 7, title: 'Page', url: 'https://example.test',
      resolvePreviewImage: async () => { previewReads += 1; return PREVIEW } }
    if (phase === 'before-subscription') h.setSuppressed(true)
    h.presenter.requestShowAtRect(rect, payload)
    if (phase === 'favicon') {
      h.runOnlyTimer()
      await flushPromises()
    }
    h.setSuppressed(true)
    assert.equal(h.timers.size, 0)
    h.setSuppressed(false)
    favicon.resolve(null)
    await flushPromises()
    assert.equal(h.showRequests.length, 0, phase)
    assert.equal(h.updateRequests.length, 0, phase)
    assert.equal(previewReads, phase === 'favicon' ? 1 : 0)
    h.presenter.dispose()
  }
})

test('preview resolution starts after dwell and never blocks the card or changes its actions', async () => {
  const h = makeHarness()
  const preview = deferred<string | null>()
  let reads = 0
  h.presenter.requestShowAtRect({ x: 10, y: 20, width: 100, height: 30 }, {
    tabId: 7, title: 'Page', url: 'https://example.test', pinned: true,
    bookmarkFilled: true, showBookmarkAction: true,
    resolvePreviewImage: () => { reads += 1; return preview.promise },
  })
  assert.equal(reads, 0)
  assert.equal(h.runOnlyTimer(), 500)
  await flushPromises()
  assert.equal(reads, 1)
  assert.equal(h.showRequests.length, 1, 'Text and actions appear before capture completes')
  assert.equal(h.showRequests[0].previewDataUri, null)
  preview.resolve(PREVIEW)
  await flushPromises()
  assert.equal(h.updateRequests.length, 1)
  assert.deepEqual(h.updateRequests[0], { ...h.showRequests[0], previewDataUri: PREVIEW })
})

test('cached previews show immediately and late captures cannot paint a different or dismissed card', async () => {
  for (const change of ['retarget', 'hide', 'dispose'] as const) {
    const h = makeHarness()
    const preview = deferred<string | null>()
    h.presenter.requestShowAtRect({ x: 10, y: 20, width: 100, height: 30 }, {
      tabId: 7, title: 'Page', url: 'https://example.test', previewDataUri: PREVIEW,
      resolvePreviewImage: () => preview.promise,
    })
    h.runOnlyTimer()
    await flushPromises()
    assert.equal(h.showRequests[0].previewDataUri, PREVIEW)
    if (change === 'retarget') {
      h.presenter.requestShowAtRect({ x: 10, y: 60, width: 100, height: 30 }, {
        tabId: 8, title: 'Other page', url: 'https://other.test',
      })
      h.runOnlyTimer()
      await flushPromises()
      assert.equal(h.showRequests[1].previewDataUri, null)
    } else h.presenter[change]()
    preview.resolve('data:image/png;base64,bmV3')
    await flushPromises()
    assert.equal(h.updateRequests.length, 0, change)
  }
})

test('missing, malformed, or rejected captures leave the text card usable', async () => {
  for (const result of [null, 'https://example.test/image.png', 'reject']) {
    const h = makeHarness()
    h.presenter.requestShowAtRect({ x: 10, y: 20, width: 100, height: 30 }, {
      tabId: 7, title: 'Page', url: 'https://example.test',
      resolvePreviewImage: async () => { if (result === 'reject') throw Error('No frame'); return result },
    })
    h.runOnlyTimer()
    await flushPromises()
    assert.equal(h.showRequests.length, 1)
    assert.equal(h.updateRequests.length, 0)
  }
})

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
  assert.equal(harness.runOnlyTimer(), 140)
  assert.equal(harness.hiddenPromptIds.at(-1), nextPromptId)

  harness.emitBlur()
  harness.emitPageHide()
  harness.presenter.dispose()
  assert.equal(harness.unsubscribeCount(), 5)
})

test('one live card retargets between tabs without hiding on panel-generated exits', async () => {
  const h = makeHarness()
  const actions: TabHoverCardActionEvent[] = []
  for (const tabId of [1, 2, 3]) {
    if (tabId > 1) h.presenter.scheduleHide()
    h.presenter.requestShowAtRect({ x: 0, y: tabId * 40, width: 200, height: 32 }, {
      tabId, title: `Tab ${tabId}`, url: `https://tab-${tabId}.test`,
      onActionButton: event => actions.push(event),
    })
    assert.equal(h.runOnlyTimer(), tabId === 1 ? 500 : 0)
    await flushPromises()
    h.emitHover({ promptId: h.showRequests[0].promptId, hovered: false })
    assert.equal(h.timers.size, 0, 'A panel exit cannot dismiss a hovered tab')
  }
  assert.equal(new Set(h.showRequests.map(request => request.promptId)).size, 1)
  assert.deepEqual(h.hiddenPromptIds, [])
  h.emitButton({ promptId: h.showRequests[0].promptId, buttonId: 'pin', action: 'click' })
  assert.equal(actions[0].tabId, 3, 'Actions immediately belong to the latest tab')
})

test('crossing from the card back to a tab cancels dismissal without a new dwell', async () => {
  const h = makeHarness()
  h.presenter.requestShowAtRect({ x: 0, y: 40, width: 200, height: 32 }, {
    tabId: 1, title: 'First', url: 'https://first.test',
  })
  h.runOnlyTimer()
  await flushPromises()
  const promptId = h.showRequests[0].promptId
  h.emitHover({ promptId, hovered: true })
  h.presenter.scheduleHide()
  h.emitHover({ promptId, hovered: false })
  assert.equal(h.timers.size, 1)
  h.presenter.requestShowAtRect({ x: 0, y: 80, width: 200, height: 32 }, {
    tabId: 2, title: 'Second', url: 'https://second.test',
  })
  assert.equal(h.runOnlyTimer(), 0)
  await flushPromises()
  assert.deepEqual(h.hiddenPromptIds, [])
  assert.equal(h.showRequests[1].promptId, promptId)
})
