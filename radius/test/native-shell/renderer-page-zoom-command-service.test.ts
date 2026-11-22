import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererPageZoomCommandService,
  type RendererPageZoomCommandHost,
} from '../../src/renderer/features/navigation/services/renderer-page-zoom-command-service.ts'
import type { PageZoomIndicatorEventDetail } from '../../src/shared/page-zoom.ts'

function createFixture() {
  const published: PageZoomIndicatorEventDetail[] = []
  const logs: Array<{ stage: string; detail: Record<string, unknown> }> = []
  let now = 1_788_552_000_000
  const host: RendererPageZoomCommandHost = {
    now: () => now,
    publish: (detail) => published.push(detail),
    log: (stage, detail) => logs.push({ stage, detail }),
  }
  return {
    host,
    logs,
    published,
    service: new RendererPageZoomCommandService(host),
    setNow: (value: number) => { now = value },
  }
}

test('page zoom command service commits through the exact WebContents and publishes events', () => {
  const fixture = createFixture()
  let factor = 1
  const target = {
    id: 7,
    url: 'https://example.com',
    getZoomFactor: () => factor,
    setZoomFactor: (value: number) => { factor = value },
  }

  assert.equal(fixture.service.execute(target, 'in'), true)
  assert.equal(factor, 1.1)
  assert.deepEqual(fixture.published, [{
    sequence: 1,
    tabId: 7,
    command: 'in',
    zoomPercent: 110,
    occurredAtMs: 1_788_552_000_000,
  }])

  fixture.setNow(1_788_552_000_010)
  assert.equal(fixture.service.execute(target, 'reset'), true)
  assert.equal(factor, 1)
  assert.deepEqual(fixture.published[1], {
    sequence: 2,
    tabId: 7,
    command: 'reset',
    zoomPercent: 100,
    occurredAtMs: 1_788_552_000_010,
  })
})

test('page zoom command service reports a missing target without publishing', () => {
  const fixture = createFixture()

  assert.equal(fixture.service.execute(null, 'out'), false)
  assert.deepEqual(fixture.published, [])
  assert.equal(fixture.logs.at(-1)?.detail.error, 'missing-active-web-contents')
})

test('reset clears visual magnification even when layout zoom is already 100%', () => {
  const fixture = createFixture()
  let magnification = 2
  const target = {
    id: 7,
    getZoomLevel: () => 0,
    resetZoom: () => { magnification = 1 },
  }
  assert.equal(fixture.service.execute(target, 'reset'), true)
  assert.equal(magnification, 1)
  assert.equal(fixture.published[0]?.zoomPercent, 100)
})

test('page zoom command service supports level-only Electron targets', () => {
  const fixture = createFixture()
  let level = 0
  const target = {
    id: 9,
    getZoomLevel: () => level,
    setZoomLevel: (value: number) => { level = value },
  }

  assert.equal(fixture.service.execute(target, 'out'), true)
  assert.ok(level < 0)
  assert.equal(fixture.published[0]?.zoomPercent, 90)
})
