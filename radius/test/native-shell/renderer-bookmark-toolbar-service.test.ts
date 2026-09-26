import assert from 'node:assert/strict'
import test from 'node:test'

import type {
  BookmarkPopoverShowRequest,
  BookmarkPopoverShowResponse,
} from '../../src/shared/bookmarks/contracts.ts'
import {
  RendererBookmarkToolbarRegistry,
  RendererBookmarkToolbarService,
  type RendererBookmarkNamespace,
} from '../../src/renderer/features/bookmarks/services/renderer-bookmark-toolbar-service.ts'

function createBookmarkNamespace() {
  const listeners = new Map<string, Set<(event: Event) => void>>()
  const nodes = new Map<string, {
    id: string
    parentId?: string
    title: string
    url?: string
  }>()
  let nextId = 10
  const calls: string[] = []
  const emit = (type: string) => {
    for (const listener of listeners.get(type) ?? []) listener(new Event(type))
  }
  const namespace: RendererBookmarkNamespace = {
    addEventListener: (type, listener) => {
      const bucket = listeners.get(type) ?? new Set()
      bucket.add(listener)
      listeners.set(type, bucket)
    },
    removeEventListener: (type, listener) => listeners.get(type)?.delete(listener),
    getPageState: async (url) => {
      const bookmark = [...nodes.values()].find((node) => node.url === url)
      return { url, canBookmark: true, isBookmarked: Boolean(bookmark), bookmark }
    },
    bookmarkPage: async ({ parentId, title, url }) => {
      calls.push(`bookmark:${url}`)
      const existing = [...nodes.values()].find((node) => node.url === url)
      if (existing) return existing
      const node = { id: String(nextId++), parentId, title: title ?? url, url }
      nodes.set(node.id, node)
      emit('created')
      return node
    },
    search: async (query) => [...nodes.values()].filter((node) => node.url?.includes(query)),
    getTree: async () => [{
      id: '0',
      title: 'root',
      children: [
        { id: '1', title: 'Bookmarks Bar', children: [] },
        { id: '2', title: 'Other Bookmarks', children: [] },
      ],
    }],
    create: async ({ parentId, title, url }) => {
      const node = { id: String(nextId++), parentId, title, ...(url ? { url } : {}) }
      nodes.set(node.id, node)
      calls.push(url ? `create:${url}` : `folder:${title}`)
      emit('created')
      return node
    },
    update: async (id, changes) => {
      const current = nodes.get(id)
      if (!current) throw new Error('missing bookmark')
      const next = { ...current, ...changes }
      nodes.set(id, next)
      calls.push(`update:${id}:${changes.title ?? ''}`)
      emit('changed')
      return next
    },
    move: async (id, destinationOrParentId) => {
      const current = nodes.get(id)
      if (!current) throw new Error('missing bookmark')
      const parentId = typeof destinationOrParentId === 'string'
        ? destinationOrParentId
        : destinationOrParentId.parentId
      const next = { ...current, parentId }
      nodes.set(id, next)
      calls.push(`move:${id}:${parentId}`)
      emit('moved')
      return next
    },
    remove: async (id) => {
      nodes.delete(id)
      calls.push(`remove:${id}`)
      emit('removed')
    },
  }
  return { calls, emit, namespace, nodes }
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

test('bookmark toolbar service follows authoritative page state and ignores stale refreshes', async () => {
  const first = createBookmarkNamespace()
  const second = createBookmarkNamespace()
  let resolveFirst: ((value: {
    url: string
    canBookmark: boolean
    isBookmarked: boolean
  }) => void) | null = null
  first.namespace.getPageState = () => new Promise((resolve) => {
    resolveFirst = resolve
  })
  second.nodes.set('saved', {
    id: 'saved',
    parentId: '1',
    title: 'Second',
    url: 'https://second.example/',
  })
  const service = new RendererBookmarkToolbarService({
    show: async () => ({ action: 'cancel', name: '', folderId: null, newFolderName: null }),
  })

  service.updateTarget({
    tabId: 1,
    title: 'First',
    url: 'https://first.example/',
    webContents: { bookmarks: first.namespace },
  })
  service.updateTarget({
    tabId: 2,
    title: 'Second',
    url: 'https://second.example/',
    webContents: { bookmarks: second.namespace },
  })
  await settle()
  assert.deepEqual(service.getSnapshot(), {
    bookmarkable: true,
    isBookmarked: true,
    revision: 3,
    tabId: 2,
  })

  resolveFirst?.({ url: 'https://first.example/', canBookmark: true, isBookmarked: true })
  await settle()
  assert.equal(service.getSnapshot().tabId, 2)
  assert.equal(service.getSnapshot().isBookmarked, true)
})

test('bookmark toolbar service creates once and applies committed popover edits', async () => {
  const model = createBookmarkNamespace()
  let request: BookmarkPopoverShowRequest | null = null
  const service = new RendererBookmarkToolbarService({
    show: async (nextRequest) => {
      request = nextRequest
      return {
        action: 'done',
        name: 'Renamed page',
        folderId: '2',
        newFolderName: null,
      }
    },
  })
  service.updateTarget({
    tabId: 7,
    title: 'Example page',
    url: 'https://example.com/',
    webContents: { bookmarks: model.namespace },
  })
  await settle()

  assert.equal(await service.openPopover(
    7,
    { x: 700, y: 12, width: 24, height: 24 },
    'cell-7',
  ), true)
  assert.equal(request?.title, 'Bookmark added')
  assert.equal(request?.sourceTabId, 7)
  assert.equal(request?.sourceCellId, 'cell-7')
  assert.deepEqual(request?.anchorRect, { x: 700, y: 12, width: 24, height: 24 })
  assert.deepEqual(model.calls, [
    'bookmark:https://example.com/',
    'update:10:Renamed page',
    'move:10:2',
  ])
  await settle()
  assert.equal(service.getSnapshot().isBookmarked, true)

  assert.equal(await service.openPopover(7, { x: 700, y: 12, width: 24, height: 24 }), true)
  assert.equal(model.calls.filter((call) => call.startsWith('bookmark:')).length, 1)
  assert.equal(request?.title, 'Edit bookmark')
})

test('bookmark toolbar service preserves cancel and applies remove', async () => {
  const model = createBookmarkNamespace()
  model.nodes.set('saved', {
    id: 'saved',
    parentId: '1',
    title: 'Saved page',
    url: 'https://example.com/',
  })
  const responses: BookmarkPopoverShowResponse[] = [
    { action: 'cancel', name: '', folderId: null, newFolderName: null },
    { action: 'remove', name: '', folderId: null, newFolderName: null },
  ]
  const service = new RendererBookmarkToolbarService({
    show: async () => responses.shift() ?? responses[0],
  })
  service.updateTarget({
    tabId: 7,
    title: 'Example page',
    url: 'https://example.com/',
    webContents: { bookmarks: model.namespace },
  })
  await settle()

  assert.equal(await service.openPopover(7, { x: 0, y: 0, width: 24, height: 24 }), true)
  assert.equal(model.nodes.has('saved'), true)
  assert.equal(await service.openPopover(7, { x: 0, y: 0, width: 24, height: 24 }), true)
  assert.equal(model.nodes.has('saved'), false)
})

test('bookmark toolbar service rejects stale targets and duplicate opens', async () => {
  const model = createBookmarkNamespace()
  let resolvePopover: ((value: {
    action: 'cancel'
    name: string
    folderId: null
    newFolderName: null
  }) => void) | null = null
  const service = new RendererBookmarkToolbarService({
    show: async () => new Promise((resolve) => { resolvePopover = resolve }),
  })
  service.updateTarget({
    tabId: 7,
    title: 'Example page',
    url: 'https://example.com/',
    webContents: { bookmarks: model.namespace },
  })
  await settle()

  assert.equal(await service.openPopover(8, { x: 0, y: 0, width: 24, height: 24 }), false)
  const first = service.openPopover(7, { x: 0, y: 0, width: 24, height: 24 })
  await settle()
  assert.equal(await service.openPopover(7, { x: 0, y: 0, width: 24, height: 24 }), false)
  resolvePopover?.({ action: 'cancel', name: '', folderId: null, newFolderName: null })
  assert.equal(await first, true)
})

test('bookmark toolbar registry preserves independent split-pane projections', async () => {
  const left = createBookmarkNamespace()
  const right = createBookmarkNamespace()
  left.nodes.set('left-saved', {
    id: 'left-saved',
    parentId: '1',
    title: 'Left saved page',
    url: 'https://left.example/',
  })
  const registry = new RendererBookmarkToolbarRegistry(() => (
    new RendererBookmarkToolbarService({
      show: async () => ({ action: 'cancel', name: '', folderId: null, newFolderName: null }),
    })
  ))
  const targets = [
    {
      tabId: 11,
      title: 'Left',
      url: 'https://left.example/',
      webContents: { bookmarks: left.namespace },
    },
    {
      tabId: 12,
      title: 'Right',
      url: 'https://right.example/',
      webContents: { bookmarks: right.namespace },
    },
  ]

  registry.updateTargets(targets, 12)
  await settle()
  assert.equal(registry.getSnapshotForTab(11).isBookmarked, true)
  assert.equal(registry.getSnapshotForTab(12).isBookmarked, false)
  assert.equal(registry.getSnapshot().tabId, 12)

  registry.updateTargets(targets, 11)
  assert.equal(registry.getSnapshot().tabId, 11)
  assert.equal(registry.getSnapshot().isBookmarked, true)

  registry.updateTargets([targets[1]], 12)
  assert.equal(registry.getSnapshotForTab(11).tabId, null)
  assert.equal(registry.getSnapshot().tabId, 12)
  registry.release()
})
