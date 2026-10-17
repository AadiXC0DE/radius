import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeBrowserShellTabsSource,
  type NativeBrowserShellTabsSourceSnapshot,
} from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import {
  RendererInternalPageCommandSubscriptionService,
} from '../../src/renderer/features/tabs/runtime/renderer-internal-page-command-subscription-service.ts'
import type {
  TabManager,
  WebContentsHandle,
} from '../../src/renderer/features/tabs/runtime/tab-manager.ts'

function sourceSnapshot(
  activeTabId: number | null,
): NativeBrowserShellTabsSourceSnapshot {
  return {
    workspaceRevision: 1,
    nativeRevision: 1,
    nativeLayoutRevision: 1,
    tabs: [],
    tabGroups: [],
    tabGroupSections: [],
    tabSlots: [],
    splitLayout: { slots: [], activeSlotId: null, focusedCellId: null },
    activeTabId,
    ready: true,
  } as unknown as NativeBrowserShellTabsSourceSnapshot
}

function handle(id: number, url = 'radius://newtab/'): WebContentsHandle {
  return {
    id,
    highlighted: false,
    isDestroyed: false,
    url,
  } as unknown as WebContentsHandle
}

function managerHarness(initialHandles: readonly WebContentsHandle[]) {
  const handles = [...initialHandles]
  let added: ((handle: WebContentsHandle) => void) | null = null
  let removed: ((handle: WebContentsHandle) => void) | null = null
  const manager = {
    has: (candidate: WebContentsHandle) => handles.includes(candidate),
    list: () => handles,
    onTabAdded: (listener: (candidate: WebContentsHandle) => void) => {
      added = listener
      return () => {
        added = null
      }
    },
    onTabRemoved: (listener: (candidate: WebContentsHandle) => void) => {
      removed = listener
      return () => {
        removed = null
      }
    },
  } as Pick<TabManager, 'has' | 'list' | 'onTabAdded' | 'onTabRemoved'>

  return {
    manager,
    add(candidate: WebContentsHandle) {
      handles.push(candidate)
      added?.(candidate)
    },
    remove(candidate: WebContentsHandle) {
      const index = handles.indexOf(candidate)
      if (index >= 0) handles.splice(index, 1)
      removed?.(candidate)
    },
  }
}

async function flushTimers(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 5))
  await new Promise<void>((resolve) => setImmediate(resolve))
}

test('internal-page command subscriptions follow authoritative activation outside React', async () => {
  const first = handle(1)
  const second = handle(2, 'radius://chat/')
  const harness = managerHarness([first, second])
  const source = new NativeBrowserShellTabsSource(sourceSnapshot(1))
  const subscribed: number[] = []
  const cleaned: number[] = []
  const service = new RendererInternalPageCommandSubscriptionService({
    activeSubscribeDelayMs: 0,
    retryDelayMs: 0,
  })
  const owner = {}

  service.bind(owner, {
    buildHandlers: (webContents) => ({
      subscribe: async () => {
        subscribed.push(webContents.id)
        return () => cleaned.push(webContents.id)
      },
    }),
    manager: harness.manager,
    source,
  })
  await flushTimers()
  assert.deepEqual(subscribed, [1])

  source.publish(sourceSnapshot(2))
  await flushTimers()
  assert.deepEqual(subscribed, [1, 2])

  harness.remove(first)
  assert.deepEqual(cleaned, [1])
  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.deepEqual(cleaned, [1, 2])
})

test('internal-page command subscriptions dispose a late async attachment', async () => {
  const active = handle(7)
  const harness = managerHarness([active])
  const source = new NativeBrowserShellTabsSource(sourceSnapshot(7))
  let resolveSubscription: ((cleanup: () => void) => void) | null = null
  let cleanupCount = 0
  const service = new RendererInternalPageCommandSubscriptionService({
    activeSubscribeDelayMs: 0,
  })
  const owner = {}
  service.bind(owner, {
    buildHandlers: () => ({
      subscribe: () => new Promise((resolve) => {
        resolveSubscription = resolve
      }),
    }),
    manager: harness.manager,
    source,
  })
  await flushTimers()
  assert.ok(resolveSubscription)

  assert.equal(service.release(owner), true)
  resolveSubscription?.(() => {
    cleanupCount += 1
  })
  await flushTimers()
  assert.equal(cleanupCount, 1)
})

test('command ingress attaches immediately and survives repeated handler factory updates', async () => {
  const active = handle(7, 'radius://chat/')
  const harness = managerHarness([active])
  const source = new NativeBrowserShellTabsSource(sourceSnapshot(7))
  let attached = 0
  let cleaned = 0
  const service = new RendererInternalPageCommandSubscriptionService()
  const owner = {}
  const bind = () => service.bind(owner, {
    manager: harness.manager,
    source,
    buildHandlers: () => ({ subscribe: async () => {
      attached += 1
      return () => { cleaned += 1 }
    } }),
  })
  bind()
  assert.equal(attached, 1, 'there must be no initial input delivery timer')
  for (let i = 0; i < 1_000; i += 1) bind()
  await Promise.resolve()
  for (let i = 0; i < 1_000; i += 1) bind()
  assert.equal(attached, 1)
  assert.equal(cleaned, 0)
  source.publish(sourceSnapshot(null))
  source.publish(sourceSnapshot(7))
  assert.equal(attached, 1, 'visibility changes preserve the live bridge')
  service.release(owner)
  assert.equal(cleaned, 1)
})

test('a retired attachment cannot clear the replacement lifetime pending slot', async () => {
  const active = handle(7, 'radius://chat/')
  const harness = managerHarness([active])
  const source = new NativeBrowserShellTabsSource(sourceSnapshot(7))
  const service = new RendererInternalPageCommandSubscriptionService()
  const replies: Array<(cleanup: () => void) => void> = []
  const binding = { manager: harness.manager, source, buildHandlers: () => ({
    subscribe: () => new Promise<() => void>(resolve => replies.push(resolve)),
  }) }
  service.bind({}, binding)
  const owner = {}
  service.bind(owner, binding)
  let cleaned = 0
  replies[0](() => { cleaned += 1 })
  await Promise.resolve()
  service.bind(owner, binding)
  assert.equal(replies.length, 2, 'the replacement is still attaching')
  replies[1](() => { cleaned += 1 })
  await Promise.resolve()
  service.release(owner)
  assert.equal(cleaned, 2)
})
