import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeBrowserShellHoverCardService,
  type NativeBrowserShellHoverCardActions,
  type NativeBrowserShellHoverCardPresenter,
  type NativeBrowserShellHoverCardScheduler,
} from '../../src/renderer/features/native-shell/native-browser-shell-hover-card-service.ts'
import type {
  NativeBrowserShellSplitMenuOpenRequest,
} from '../../src/renderer/features/native-shell/native-browser-shell-split-menu-service.ts'
import type { BrowserTab } from '../../src/renderer/features/tabs/runtime/browser-tab-model.ts'
import type {
  TabHoverCardPayload,
  TabHoverCardShowAnchorRect,
} from '../../src/renderer/features/tabs/runtime/tab-hover-card-controller.ts'
import {
  NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
  type NativeBrowserShellIntent,
} from '../../src/shared/native-shell/contracts.ts'

type TimerHandle = ReturnType<typeof setTimeout>

function tab(
  tabId: number,
  overrides: Partial<BrowserTab> = {},
): BrowserTab {
  return {
    tabId,
    title: `Tab ${tabId}`,
    url: `https://example${tabId}.test/path`,
    favicons: [`https://example${tabId}.test/favicon.png`],
    pinned: false,
    active: tabId === 1,
    ...overrides,
  } as BrowserTab
}

function hoverIntent(
  tabId: number,
  anchorRect: TabHoverCardShowAnchorRect = { x: 20, y: 40, width: 180, height: 32 },
): Extract<NativeBrowserShellIntent, { action: 'hover-tab' }> {
  return {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: `hover-${tabId}`,
    sourceRevision: 1,
    sourceNativeRevision: 2,
    sourceNativeLayoutRevision: 3,
    shellId: 'native-hover-card-test',
    action: 'hover-tab',
    tabId,
    anchorRect,
  }
}

function leaveIntent(
  tabId: number,
): Extract<NativeBrowserShellIntent, { action: 'leave-tab' }> {
  return {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: `leave-${tabId}`,
    sourceRevision: 1,
    sourceNativeRevision: 2,
    sourceNativeLayoutRevision: 3,
    shellId: 'native-hover-card-test',
    action: 'leave-tab',
    tabId,
  }
}

function flushPromises(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

function makeHarness() {
  const presenterCalls: string[] = []
  const presentations: Array<{
    anchorRect: TabHoverCardShowAnchorRect
    payload: TabHoverCardPayload
  }> = []
  const presenter: NativeBrowserShellHoverCardPresenter = {
    start: () => presenterCalls.push('start'),
    dispose: () => presenterCalls.push('dispose'),
    hide: () => presenterCalls.push('hide'),
    scheduleHide: () => presenterCalls.push('schedule-hide'),
    requestShowAtRect: (anchorRect, payload) => {
      presentations.push({ anchorRect, payload })
    },
  }

  const splitMenuCalls: string[] = []
  const splitRequests: NativeBrowserShellSplitMenuOpenRequest[] = []
  const splitMenu = {
    dispose: () => splitMenuCalls.push('dispose'),
    openAt: async (request: NativeBrowserShellSplitMenuOpenRequest) => {
      splitRequests.push(request)
    },
  }

  let nextTimerId = 0
  const timers = new Map<TimerHandle, { callback: () => void; delayMs: number }>()
  const reportedErrors: unknown[] = []
  const scheduler: NativeBrowserShellHoverCardScheduler = {
    clearTimer: (timer) => { timers.delete(timer) },
    reportError: (error) => { reportedErrors.push(error) },
    setTimer: (callback, delayMs) => {
      const timer = ++nextTimerId as unknown as TimerHandle
      timers.set(timer, { callback, delayMs })
      return timer
    },
  }

  const calls = {
    active: [] as number[],
    docked: [] as unknown[][],
    pinned: [] as Array<[number, boolean]>,
    popoverPreview: [] as Array<number | null>,
    splitNew: [] as Array<'left' | 'right'>,
    splitTab: [] as Array<[number, 'left' | 'right']>,
  }
  const tabs = [
    tab(1, { title: 'Source', active: true }),
    tab(2, { title: 'Partner', active: false }),
    tab(3, { title: 'Solo', active: false }),
  ]
  const actions: NativeBrowserShellHoverCardActions = {
    activeTabId: 1,
    tabs,
    tabSlots: [
      {
        slotId: 'split-slot',
        active: true,
        split: true,
        root: {
          kind: 'split',
          id: 'split-root',
          axis: 'horizontal',
          children: [
            { kind: 'leaf', id: 'leaf-1', tabId: 1 },
            { kind: 'leaf', id: 'leaf-2', tabId: 2 },
          ],
        },
        leaves: [
          { kind: 'leaf', id: 'leaf-1', tabId: 1 },
          { kind: 'leaf', id: 'leaf-2', tabId: 2 },
        ],
      },
      {
        slotId: 'solo-slot',
        active: false,
        split: false,
        root: { kind: 'leaf', id: 'leaf-3', tabId: 3 },
        leaves: [{ kind: 'leaf', id: 'leaf-3', tabId: 3 }],
      },
    ],
    getWebContentsById: () => ({
      bookmarks: {
        search: async () => [{ id: 'bookmark-3', url: tabs[2].url }],
        create: async (details) => ({ id: 'created', ...details }),
        remove: async () => {},
      },
    }) as never,
    openDocked: (...args) => { calls.docked.push(args) },
    setActiveTab: async (tabId) => { calls.active.push(tabId) },
    setPopoverPreviewTabId: (tabId) => { calls.popoverPreview.push(tabId) },
    setTabPinned: (tabId, pinned) => { calls.pinned.push([tabId, pinned]) },
    splitTabWithNewTab: async (direction = 'right') => {
      calls.splitNew.push(direction)
      return null
    },
    splitTabWithTab: async (tabId, direction = 'right') => {
      calls.splitTab.push([tabId, direction])
    },
  }

  const service = new NativeBrowserShellHoverCardService(
    () => actions,
    presenter,
    splitMenu,
    scheduler,
  )

  return {
    actions,
    calls,
    presenterCalls,
    presentations,
    reportedErrors,
    runOnlyTimer: () => {
      assert.equal(timers.size, 1)
      const [timer, scheduled] = [...timers.entries()][0]
      timers.delete(timer)
      scheduled.callback()
      return scheduled.delayMs
    },
    service,
    splitMenuCalls,
    splitRequests,
    timers,
  }
}

test('native hover-card service projects an ordinary tab without owning tab state', async () => {
  const harness = makeHarness()
  harness.service.start()
  harness.service.hover(hoverIntent(3))

  assert.deepEqual(harness.presenterCalls, ['start'])
  assert.equal(harness.presentations.length, 1)
  const presentation = harness.presentations[0]
  assert.deepEqual(presentation.anchorRect, { x: 20, y: 40, width: 180, height: 32 })
  assert.equal(presentation.payload.tabId, 3)
  assert.equal(presentation.payload.title, 'Solo')
  assert.equal(presentation.payload.url, 'https://example3.test/path')
  assert.equal(presentation.payload.favicon, 'https://example3.test/favicon.png')
  assert.equal(presentation.payload.placement, 'right')
  assert.equal(presentation.payload.pinned, false)
  assert.equal(presentation.payload.showChatAction, true)
  assert.equal(presentation.payload.showBookmarkAction, true)
  assert.deepEqual(presentation.payload.items, [{
    title: 'Solo',
    url: 'https://example3.test/path',
  }])
  assert.equal(await presentation.payload.resolveBookmarkFilled?.(), true)
})

test('native hover-card service preserves authoritative split leaf order', () => {
  const harness = makeHarness()
  harness.service.hover(hoverIntent(2))

  assert.deepEqual(
    harness.presentations[0].payload.items?.map((item) => item.title),
    ['Source', 'Partner'],
  )
  assert.equal(harness.presentations[0].payload.displayHost, undefined)
})

test('native hover-card service ignores stale leaves and owns lifecycle cleanup', () => {
  const harness = makeHarness()
  harness.service.start()
  harness.service.hover(hoverIntent(1))
  harness.service.hover(hoverIntent(3))
  harness.service.leave(leaveIntent(1))
  assert.deepEqual(harness.presenterCalls, ['start'])

  harness.service.leave(leaveIntent(3))
  assert.deepEqual(harness.presenterCalls, ['start', 'schedule-hide'])
  harness.service.hide()
  harness.service.dispose()
  assert.deepEqual(harness.presenterCalls, ['start', 'schedule-hide', 'hide', 'dispose'])
})

test('native hover-card comment action activates the tab before opening docked chat', async () => {
  const harness = makeHarness()
  harness.service.runAction(2, 'comment', { x: 4, y: 8, width: 20, height: 20 })
  await flushPromises()

  assert.deepEqual(harness.calls.active, [2])
  assert.deepEqual(harness.calls.docked, [[undefined, 2, {
    id: 'tab-slot:split-slot',
    slotId: 'split-slot',
    focusedBrowserTabId: 2,
    visibleBrowserTabIds: [1, 2],
  }]])
  assert.deepEqual(harness.reportedErrors, [])
})

test('native hover-card pin action toggles the latest projected pinned state', async () => {
  const harness = makeHarness()
  harness.service.hover(hoverIntent(3))
  harness.presentations[0].payload.onActionButton?.({
    action: 'click',
    anchorRect: { x: 1, y: 2, width: 3, height: 4 },
    anchorCoordinateSpace: 'view',
    buttonId: 'pin',
    splitMenuPlacement: 'left',
    tabId: 3,
  })
  await flushPromises()

  assert.deepEqual(harness.calls.pinned, [[3, true]])
})

test('native hover-card split hover opens the native menu after the canonical delay', () => {
  const harness = makeHarness()
  harness.service.hover(hoverIntent(3))
  harness.presentations[0].payload.onActionButton?.({
    action: 'hover-enter',
    anchorRect: { x: 300, y: 200, width: 28, height: 22 },
    anchorCoordinateSpace: 'screen',
    buttonId: 'split',
    splitMenuPlacement: 'left',
    tabId: 3,
  })

  assert.equal(harness.runOnlyTimer(), 650)
  assert.deepEqual(harness.splitRequests, [{
    anchorRect: { x: 300, y: 200, width: 28, height: 22 },
    coordinateSpace: 'screen',
    includeCommands: false,
    placement: 'left',
    tabId: 3,
  }])
})

test('native hover-card dismissal cancels a pending split-menu hover', () => {
  const harness = makeHarness()
  harness.service.hover(hoverIntent(3))
  harness.presentations[0].payload.onActionButton?.({
    action: 'hover-enter',
    anchorRect: { x: 300, y: 200, width: 28, height: 22 },
    anchorCoordinateSpace: 'screen',
    buttonId: 'split',
    splitMenuPlacement: 'left',
    tabId: 3,
  })
  assert.equal(harness.timers.size, 1)

  harness.service.hide()
  assert.equal(harness.timers.size, 0)
  assert.deepEqual(harness.presenterCalls, ['hide'])
  assert.deepEqual(harness.splitRequests, [])
})

test('native hover-card split click follows native slot activity', async () => {
  const harness = makeHarness()
  harness.service.runAction(1, 'split', { x: 0, y: 0, width: 20, height: 20 })
  await flushPromises()
  assert.deepEqual(harness.calls.active, [1])
  assert.deepEqual(harness.calls.splitNew, ['right'])
  assert.deepEqual(harness.splitMenuCalls, ['dispose'])

  harness.service.runAction(3, 'split', { x: 0, y: 0, width: 20, height: 20 })
  await flushPromises()
  assert.deepEqual(harness.calls.splitTab, [[3, 'right']])
})

test('native hover-card ignores actions for tabs absent from the authoritative snapshot', async () => {
  const harness = makeHarness()
  harness.service.runAction(999, 'comment', { x: 0, y: 0, width: 20, height: 20 })
  await flushPromises()

  assert.deepEqual(harness.calls.active, [])
  assert.deepEqual(harness.calls.docked, [])
  assert.deepEqual(harness.calls.pinned, [])
  assert.deepEqual(harness.calls.splitNew, [])
  assert.deepEqual(harness.calls.splitTab, [])
})
