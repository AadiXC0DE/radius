import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererContentFullscreenController,
  type RendererContentFullscreenHost,
} from '../../src/renderer/features/contentview/runtime/renderer-content-fullscreen-controller.ts'
import type { NativeBrowserShellTabsSource } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'

class FakeSource {
  private readonly listeners = new Set<() => void>()
  visibleTabIds: number[]

  constructor(visibleTabIds: number[]) {
    this.visibleTabIds = visibleTabIds
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = () => ({
    activeTabId: this.visibleTabIds[0] ?? null,
    getWebContentsById: (tabId: number) => (
      this.visibleTabIds.includes(tabId)
        ? { id: tabId, isDestroyed: false }
        : null
    ),
    tabSlots: this.visibleTabIds.length > 0
      ? [{
          active: true,
          leaves: this.visibleTabIds.map((tabId, index) => ({
            id: `cell-${index}`,
            kind: 'leaf' as const,
            tabId,
          })),
          root: {
            id: 'cell-0',
            kind: 'leaf' as const,
            tabId: this.visibleTabIds[0],
          },
          slotId: 'slot-1',
          split: this.visibleTabIds.length > 1,
        }]
      : [],
  })

  publish(visibleTabIds: number[]): void {
    this.visibleTabIds = visibleTabIds
    for (const listener of this.listeners) listener()
  }
}

class FakeBridge {
  private readonly listeners = new Set<() => void>()
  source: FakeSource | null

  constructor(source: FakeSource | null) {
    this.source = source
  }

  readonly getSnapshot = () => (
    this.source
      ? { source: this.source as unknown as NativeBrowserShellTabsSource }
      : null
  )

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  publish(source: FakeSource | null): void {
    this.source = source
    for (const listener of this.listeners) listener()
  }
}

function createHost() {
  let listener: ((detail: {
    webContentsId: number
    fullscreen: boolean
    source?: string
  }) => void) | null = null
  const presentations: Array<number | null> = []
  let unsubscribed = false
  const host: RendererContentFullscreenHost = {
    applyCompatibilityPresentation: (webContentsId) => {
      presentations.push(webContentsId)
    },
    onChange: (nextListener) => {
      listener = nextListener
      return () => {
        unsubscribed = true
        listener = null
      }
    },
  }
  return {
    emit: (webContentsId: number, fullscreen: boolean) => {
      listener?.({ webContentsId, fullscreen, source: 'test' })
    },
    host,
    presentations,
    wasUnsubscribed: () => unsubscribed,
  }
}

test('content fullscreen controller owns exact visible identity and rejects stale events', () => {
  const source = new FakeSource([11, 12])
  const bridge = new FakeBridge(source)
  const windowHost = createHost()
  const semanticUpdates: boolean[] = []
  let semanticReleases = 0
  const controller = new RendererContentFullscreenController(
    bridge,
    {
      release: () => {
        semanticReleases += 1
        return true
      },
      update: (_owner, fullscreen) => {
        semanticUpdates.push(fullscreen)
        return true
      },
    },
    windowHost.host,
  )
  let notifications = 0
  controller.subscribe(() => { notifications += 1 })

  windowHost.emit(11, true)
  assert.equal(controller.getSnapshot(), 11)
  assert.deepEqual(windowHost.presentations, [11])
  assert.deepEqual(semanticUpdates, [true])

  windowHost.emit(12, false)
  assert.equal(controller.getSnapshot(), 11)
  assert.equal(notifications, 1)

  windowHost.emit(99, true)
  assert.equal(controller.getSnapshot(), 11)

  source.publish([12])
  assert.equal(controller.getSnapshot(), null)
  assert.deepEqual(windowHost.presentations, [11, null])
  assert.deepEqual(semanticUpdates, [true, false])
  assert.equal(notifications, 2)

  controller.dispose()
  assert.equal(windowHost.wasUnsubscribed(), true)
  assert.equal(semanticReleases, 1)
})

test('content fullscreen controller rebinds source identity and ignores the released source', () => {
  const firstSource = new FakeSource([21])
  const secondSource = new FakeSource([22])
  const bridge = new FakeBridge(firstSource)
  const windowHost = createHost()
  const controller = new RendererContentFullscreenController(
    bridge,
    { release: () => true, update: () => true },
    windowHost.host,
  )

  windowHost.emit(21, true)
  bridge.publish(secondSource)
  assert.equal(controller.getSnapshot(), null)

  windowHost.emit(22, true)
  firstSource.publish([])
  assert.equal(controller.getSnapshot(), 22)
  secondSource.publish([])
  assert.equal(controller.getSnapshot(), null)

  controller.dispose()
})
