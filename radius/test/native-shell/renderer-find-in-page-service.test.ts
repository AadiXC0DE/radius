import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererFindInPageService,
  type FindableWebContentsHandle,
  type RendererFindInPageHost,
} from '../../src/renderer/features/find-in-page/renderer-find-in-page-service.ts'
import { FIND_COMMAND_EVENT } from '../../src/renderer/features/shell/lib/find-in-page-result.ts'
import type {
  FindInPageNativeEvent,
  FindInPageShowRequest,
  FindInPageUpdateRequest,
} from '../../src/shared/find-in-page/contracts.ts'

function eventWithDetail(type: string, detail: unknown): Event {
  const event = new Event(type)
  Object.defineProperty(event, 'detail', { value: detail })
  return event
}

function findableWebContents(
  id: number,
  calls: Array<{ kind: string; value?: string; forward?: boolean; action?: string }>,
): FindableWebContentsHandle {
  const target = new EventTarget() as FindableWebContentsHandle
  Object.assign(target, {
    id,
    find: {
      start: (value: string, options?: { forward?: boolean }) => {
        calls.push({ kind: 'start', value, forward: options?.forward })
        return id * 10
      },
      next: (value: string, options?: { forward?: boolean }) => {
        calls.push({ kind: 'next', value, forward: options?.forward })
        return id * 10 + 1
      },
      stop: (action: string) => calls.push({ kind: 'stop', action }),
    },
  })
  return target
}

test('Find reopens the remembered query and next does not recreate the panel', async () => {
  const calls: Array<{ kind: string; value?: string; forward?: boolean; action?: string }> = []
  let nativeEvent: (event: FindInPageNativeEvent) => void = () => {}
  let shows = 0
  const updates: FindInPageUpdateRequest[] = []
  const target = findableWebContents(9, calls)
  const service = new RendererFindInPageService({
    addWindowEventListener() {}, removeWindowEventListener() {},
    show: () => { shows++; return true },
    update: request => { updates.push(request); return true },
    hide: () => true,
    onNativeEvent: listener => { nativeEvent = listener; return () => {} },
  })
  service.updateTarget({ webContents: target, contentViewElement: null,
    targetWebContentsId: 9, url: 'file:///sample.pdf',
    getViewportRect: () => ({ x: 0, y: 0, width: 800, height: 600 }) })
  service.start()
  service.runCommand('open', 'page')
  await Promise.resolve()
  service.runCommand('next')
  service.runCommand('previous')
  assert.equal(shows, 1)
  assert.deepEqual(calls.slice(-2), [
    { kind: 'next', value: 'page', forward: true },
    { kind: 'next', value: 'page', forward: false },
  ])
  nativeEvent({ sessionId: 'browser-shell-find', action: 'close' })
  const count = updates.length
  target.dispatchEvent(eventWithDetail('found-in-page', {
    requestId: 90, matches: 99, activeMatchOrdinal: 99, finalUpdate: true,
  }))
  assert.equal(updates.length, count, 'closed sessions ignore late PDF results')
  service.runCommand('open')
  assert.deepEqual(calls.at(-1), { kind: 'start', value: 'page', forward: true })
  assert.equal(shows, 2)
  service.stop()
})

test('native find session targets WebContents identity and follows result lifecycle', async () => {
  const windowEvents = new EventTarget()
  const shows: FindInPageShowRequest[] = []
  const updates: FindInPageUpdateRequest[] = []
  const hides: string[] = []
  let nativeEventListener: ((event: FindInPageNativeEvent) => void) | null = null
  const host: RendererFindInPageHost = {
    addWindowEventListener: (type, listener) => windowEvents.addEventListener(type, listener),
    removeWindowEventListener: (type, listener) => windowEvents.removeEventListener(type, listener),
    show: (request) => {
      shows.push(request)
      return true
    },
    update: (request) => {
      updates.push(request)
      return true
    },
    hide: (sessionId) => {
      hides.push(sessionId)
      return true
    },
    onNativeEvent: (listener) => {
      nativeEventListener = listener
      return () => { nativeEventListener = null }
    },
  }
  const calls: Array<{
    kind: string
    value?: string
    forward?: boolean
    action?: string
  }> = []
  const first = findableWebContents(44, calls)
  const second = findableWebContents(45, calls)
  const service = new RendererFindInPageService(host)

  service.updateTarget({
    webContents: first,
    contentViewElement: null,
    getViewportRect: () => ({ x: 4, y: 5, width: 600, height: 400 }),
    targetWebContentsId: 44,
    url: 'https://example.test/',
  })
  service.start()
  service.runCommand('open', 'radius')
  await Promise.resolve()

  assert.equal(shows.length, 1)
  assert.equal(shows[0]?.targetWebContentsId, 44)
  assert.deepEqual(shows[0]?.viewportRect, { x: 4, y: 5, width: 600, height: 400 })
  assert.deepEqual(calls.slice(0, 2), [
    { kind: 'stop', action: 'clearSelection' },
    { kind: 'start', value: 'radius', forward: true },
  ])

  const found = new Event('found-in-page')
  Object.defineProperty(found, 'result', {
    value: { requestId: 440, matches: 3, activeMatchOrdinal: 2, finalUpdate: true },
  })
  first.dispatchEvent(found)
  assert.equal(updates.at(-1)?.targetWebContentsId, 44)
  assert.equal(updates.at(-1)?.matchCount, 3)
  assert.equal(updates.at(-1)?.activeMatchOrdinal, 2)

  service.updateTarget({
    webContents: second,
    contentViewElement: null,
    getViewportRect: () => ({ x: 610, y: 5, width: 600, height: 400 }),
    targetWebContentsId: 45,
    url: 'https://example.test/',
  })
  assert.deepEqual(hides, ['browser-shell-find'])
  assert.equal(calls.at(-1)?.action, 'clearSelection')

  windowEvents.dispatchEvent(eventWithDetail(FIND_COMMAND_EVENT, { command: 'open' }))
  assert.equal(shows.at(-1)?.targetWebContentsId, 45)
  nativeEventListener?.({ sessionId: 'browser-shell-find', action: 'close' })
  assert.equal(calls.at(-1)?.action, 'keepSelection')
  assert.deepEqual(hides, ['browser-shell-find', 'browser-shell-find'])

  service.stop()
  windowEvents.dispatchEvent(eventWithDetail(FIND_COMMAND_EVENT, { command: 'open' }))
  assert.equal(shows.length, 2)
})
