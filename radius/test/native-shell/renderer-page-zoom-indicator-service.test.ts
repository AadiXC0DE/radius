import assert from 'node:assert/strict'
import test from 'node:test'

import { RendererPageZoomIndicatorService } from '../../src/renderer/features/navigation/services/renderer-page-zoom-indicator-service.ts'
import { PAGE_ZOOM_INDICATOR_EVENT } from '../../src/shared/page-zoom.ts'

class FakeEventHost {
  readonly listeners = new Set<EventListener>()

  addEventListener(type: string, listener: EventListener): void {
    if (type === PAGE_ZOOM_INDICATOR_EVENT) this.listeners.add(listener)
  }

  removeEventListener(type: string, listener: EventListener): void {
    if (type === PAGE_ZOOM_INDICATOR_EVENT) this.listeners.delete(listener)
  }

  dispatch(detail: unknown): void {
    const event = { detail } as unknown as Event
    for (const listener of this.listeners) listener(event)
  }
}

test('page zoom indicators are window-scoped, validated, and deduplicated', () => {
  const host = new FakeEventHost()
  const service = new RendererPageZoomIndicatorService(host)
  let notifications = 0
  const unsubscribe = service.subscribe(() => { notifications += 1 })

  assert.equal(host.listeners.size, 1)
  assert.equal(service.getIndicator(7), null)

  host.dispatch({
    tabId: 7,
    sequence: 1,
    command: 'in',
    zoomPercent: 125.4,
    occurredAtMs: 1_788_552_000_000,
  })
  assert.deepEqual(service.getIndicator(7), {
    sequence: 1,
    command: 'in',
    zoomPercent: 125,
    occurredAtMs: 1_788_552_000_000,
  })
  assert.equal(service.getSnapshot(), 1)
  assert.equal(notifications, 1)

  host.dispatch({
    tabId: 7,
    sequence: 1,
    command: 'in',
    zoomPercent: 125.4,
    occurredAtMs: 1_788_552_000_000,
  })
  host.dispatch({
    tabId: -1,
    sequence: 2,
    command: 'out',
    zoomPercent: 90,
    occurredAtMs: 1_788_552_000_001,
  })
  host.dispatch({
    tabId: 7,
    sequence: 2,
    command: 'out',
    zoomPercent: 90,
    occurredAtMs: Number.NaN,
  })
  assert.equal(service.getSnapshot(), 1)
  assert.equal(notifications, 1)

  unsubscribe()
  assert.equal(host.listeners.size, 0)
})
