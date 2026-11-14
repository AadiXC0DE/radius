import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import { RendererPendingOpenUrlService } from '../../src/renderer/features/tabs/runtime/renderer-pending-open-url-service.ts'
import { createPendingOpenUrlQueue } from '../../src/preload/lib/pending-open-url-queue.ts'

test('a cold-launch link survives renderer ownership rebinding until native tabs are ready', async () => {
  const queue = createPendingOpenUrlQueue()
  queue.receive({ url: 'https://example.test/first-click' })
  const opened: string[] = []
  let ready = false
  let changed = () => {}
  const source = {
    getSnapshot: () => ({ ready, addTab: async (url: string) => { opened.push(url); return 1 } }) as NativeBrowserShellTabsSourceSnapshot,
    subscribe: (listener: () => void) => { changed = listener; return () => {} },
  }
  const service = new RendererPendingOpenUrlService({ available: () => true, subscribe: queue.subscribe })
  const firstOwner = {}
  service.bind(firstOwner, source)
  assert.deepEqual(opened, [])
  service.release(firstOwner)
  service.bind({}, source)
  ready = true
  changed()
  await Promise.resolve()
  assert.deepEqual(opened, ['https://example.test/first-click'])
})

test('older pending links stay ahead of preload links received during a rebind and are delivered once', () => {
  const queue = createPendingOpenUrlQueue()
  const opened: string[] = []
  let ready = false
  let changed = () => {}
  const source = {
    getSnapshot: () => ({ ready, addTab: async (url: string) => { opened.push(url); return 1 } }) as NativeBrowserShellTabsSourceSnapshot,
    subscribe: (listener: () => void) => { changed = listener; return () => {} },
  }
  const service = new RendererPendingOpenUrlService({ available: () => true, subscribe: queue.subscribe })
  const first = {}, second = {}
  service.bind(first, source)
  queue.receive({ url: 'https://example.test/first' })
  service.release(first)
  queue.receive({ url: 'https://example.test/second' })
  ready = true
  service.bind(second, source)
  changed()
  assert.equal(service.release(first), false)
  service.bind(second, source)
  assert.deepEqual(opened, ['https://example.test/first', 'https://example.test/second'])
})

test('pending open-url requests flush through the authoritative source when ready', async () => {
  const opened: Array<{ active: boolean | undefined; url: string | undefined }> = []
  let ready = false
  let sourceListener: (() => void) | null = null
  let hostListener: ((request: { active?: boolean; url: string }) => void) | null = null
  let sourceReleases = 0
  let hostReleases = 0
  const snapshot = () => ({
    ready,
    addTab: async (url?: string, active?: boolean) => {
      opened.push({ active, url })
      return 1
    },
  } as NativeBrowserShellTabsSourceSnapshot)
  const service = new RendererPendingOpenUrlService({
    available: () => true,
    subscribe: (listener) => {
      hostListener = listener
      return () => { hostReleases += 1 }
    },
  })
  const owner = {}
  service.bind(owner, {
    getSnapshot: snapshot,
    subscribe: (listener) => {
      sourceListener = listener
      return () => { sourceReleases += 1 }
    },
  })

  hostListener?.({ url: 'https://background.example', active: false })
  hostListener?.({ url: 'https://active.example' })
  assert.deepEqual(opened, [])

  ready = true
  sourceListener?.()
  await Promise.resolve()
  assert.deepEqual(opened, [
    { url: 'https://background.example', active: false },
    { url: 'https://active.example', active: true },
  ])

  hostListener?.({ url: 'https://immediate.example', active: false })
  await Promise.resolve()
  assert.deepEqual(opened.at(-1), { url: 'https://immediate.example', active: false })

  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(sourceReleases, 1)
  assert.equal(hostReleases, 1)
})
