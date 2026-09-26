import assert from 'node:assert/strict'
import test from 'node:test'

import type { BrowserShellBrowserViewContext } from '../../src/shared/chat/contracts.ts'
import type { WebContentsHandle } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'
import {
  RendererNativeSidechatSurfaceService,
  type RendererNativeSidechatSurfaceHost,
} from '../../src/renderer/features/chat/host/renderer-native-sidechat-surface-service.ts'
import type { RendererChatShellSnapshot } from '../../src/renderer/features/chat/host/renderer-chat-shell-service.ts'

class FakeWebContentsHandle {
  readonly id: number
  url: string
  isDestroyed = false
  readonly loadedUrls: string[] = []
  private readonly listeners = new Map<string, Set<() => void>>()

  constructor(id: number, url: string) {
    this.id = id
    this.url = url
  }

  addEventListener(type: string, listener: () => void): void {
    const listeners = this.listeners.get(type) ?? new Set<() => void>()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener)
  }

  async loadURL(url: string): Promise<void> {
    this.url = url
    this.loadedUrls.push(url)
  }

  destroy(): void {
    if (this.isDestroyed) return
    this.isDestroyed = true
    this.emit('destroyed')
  }

  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener()
  }
}

const VIEW_CONTEXT: BrowserShellBrowserViewContext = {
  id: 'tab-slot:slot-1',
  slotId: 'slot-1',
  focusedBrowserTabId: 41,
  visibleBrowserTabIds: [41],
}

function openInput(conversationId = 'conversation-1') {
  return {
    enabled: true,
    mode: 'docked' as const,
    conversationId,
    browserTabId: 41,
    browserViewContext: VIEW_CONTEXT,
  }
}

function createHarness(options: { attach?: () => Promise<boolean> } = {}) {
  const handles: FakeWebContentsHandle[] = []
  const attachedIds: number[] = []
  const detachedIds: number[] = []
  const testSurfaces: Array<number | null> = []
  const host: RendererNativeSidechatSurfaceHost = {
    attach: async (request) => {
      attachedIds.push(request.webContentsHandleId)
      return options.attach?.() ?? true
    },
    create: (createOptions) => {
      const handle = new FakeWebContentsHandle(handles.length + 1, String(createOptions.url))
      handles.push(handle)
      return handle as unknown as WebContentsHandle
    },
    detach: async (request) => {
      detachedIds.push(request.webContentsHandleId)
      return true
    },
    getContentPreloadPath: () => '/tmp/content-preload.js',
    getShellId: () => 'native-shell:test',
    setTestSurface: (surface) => testSurfaces.push(surface?.id ?? null),
    wait: async () => {},
  }
  return {
    attachedIds,
    detachedIds,
    handles,
    host,
    service: new RendererNativeSidechatSurfaceService(host, null, null),
    testSurfaces,
  }
}

function observableSource<T>(initial: T) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => snapshot,
    set(next: T) {
      snapshot = next
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

async function flushPromises(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

test('native sidechat surface stays outside tab state and survives panel close', async () => {
  const harness = createHarness()
  harness.service.update(openInput())
  await flushPromises()

  const opened = harness.service.getSnapshot()
  assert.equal(harness.handles.length, 1)
  assert.equal(opened?.webContents.id, 1)
  assert.equal(opened?.binding.surfaceId, 'sidechat:tab-slot:slot-1')
  assert.equal(opened?.binding.conversationId, 'conversation-1')
  assert.deepEqual(harness.attachedIds, [1])

  harness.service.update({ ...openInput(), mode: 'closed' })
  assert.equal(harness.service.getSnapshot()?.webContents.id, 1)
  assert.equal(harness.handles[0]?.isDestroyed, false)

  harness.service.update({ ...openInput(), enabled: false })
  await flushPromises()
  assert.equal(harness.service.getSnapshot(), null)
  assert.equal(harness.handles[0]?.isDestroyed, true)
  assert.deepEqual(harness.detachedIds, [1])
})

test('native sidechat surface navigates in place for a new binding', async () => {
  const harness = createHarness()
  harness.service.update(openInput())
  await flushPromises()
  harness.service.update(openInput('conversation-2'))
  await flushPromises()

  assert.equal(harness.handles.length, 1)
  assert.equal(harness.service.getSnapshot()?.binding.conversationId, 'conversation-2')
  assert.match(harness.handles[0]?.loadedUrls[0] ?? '', /id=conversation-2/)
  assert.match(harness.handles[0]?.loadedUrls[0] ?? '', /surfaceId=sidechat%3Atab-slot%3Aslot-1/)
})

test('native sidechat surface recreates after a renderer crash', async () => {
  const harness = createHarness()
  harness.service.update(openInput())
  await flushPromises()

  harness.handles[0]?.emit('render-process-gone')
  await flushPromises()

  assert.equal(harness.handles.length, 2)
  assert.equal(harness.handles[0]?.isDestroyed, true)
  assert.equal(harness.service.getSnapshot()?.webContents.id, 2)
  assert.equal(harness.service.getSnapshot()?.binding.conversationId, 'conversation-1')
  assert.deepEqual(harness.detachedIds, [1])
  assert.deepEqual(harness.attachedIds, [1, 2])
})

test('late successful attachment is detached after ownership is released', async () => {
  let resolveAttach: ((attached: boolean) => void) | null = null
  const attach = () => new Promise<boolean>((resolve) => {
    resolveAttach = resolve
  })
  const harness = createHarness({ attach })
  harness.service.update(openInput())
  harness.service.update({ ...openInput(), enabled: false })
  resolveAttach?.(true)
  await flushPromises()

  assert.equal(harness.service.getSnapshot(), null)
  assert.equal(harness.handles[0]?.isDestroyed, true)
  assert.deepEqual(harness.detachedIds, [1])
})

test('native mode and chat stores drive holder lifetime without a React update', async () => {
  const harness = createHarness()
  harness.service.dispose()
  const mode = observableSource({ mode: 'native' })
  const binding = observableSource({
    mode: 'docked',
    activeBrowserTabId: 41,
    activeBrowserViewId: VIEW_CONTEXT.id,
    activeBrowserViewContext: VIEW_CONTEXT,
    activeConversationId: 'conversation-1',
    surfaceId: `sidechat:${VIEW_CONTEXT.id}`,
    preserveActiveStreamingChat: false,
    projectsById: {},
    revision: 1,
  } satisfies RendererChatShellSnapshot)
  const service = new RendererNativeSidechatSurfaceService(harness.host, mode, binding)
  await flushPromises()

  assert.equal(service.getSnapshot()?.webContents.id, 1)
  mode.set({ mode: 'fallback' })
  await flushPromises()
  assert.equal(service.getSnapshot(), null)
  assert.equal(harness.handles[0]?.isDestroyed, true)
})
