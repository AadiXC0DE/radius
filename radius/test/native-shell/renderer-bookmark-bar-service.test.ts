import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererBookmarkBarService,
  type RendererBookmarkBarHost,
} from '../../src/renderer/features/bookmarks/services/renderer-bookmark-bar-service.ts'
import type { RendererBookmarkNamespace } from '../../src/renderer/features/bookmarks/services/renderer-bookmark-toolbar-service.ts'
import type { BookmarkNode } from '../../src/renderer/features/bookmarks/lib/bookmark-tree.ts'

function createSettings(initial: 'always' | 'newtab' | 'never' = 'newtab') {
  let visibility = initial
  const listeners = new Set<() => void>()
  return {
    source: {
      getSnapshot: () => ({ preferences: { bookmarkBarVisibility: visibility } }),
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    set(next: typeof visibility) {
      visibility = next
      for (const listener of listeners) listener()
    },
  }
}

function createNamespace(tree: BookmarkNode[]) {
  const listeners = new Map<string, Set<(event: Event) => void>>()
  const calls: string[] = []
  let nextId = 100
  const namespace: RendererBookmarkNamespace = {
    addEventListener: (type, listener) => {
      const bucket = listeners.get(type) ?? new Set()
      bucket.add(listener)
      listeners.set(type, bucket)
    },
    removeEventListener: (type, listener) => listeners.get(type)?.delete(listener),
    getTree: async () => tree,
    search: async () => [],
    create: async ({ parentId, title, url }) => {
      calls.push(`create:${parentId ?? ''}:${title}:${url ?? ''}`)
      return { id: String(nextId++), parentId, title, ...(url ? { url } : {}) }
    },
    update: async (id, changes) => {
      calls.push(`update:${id}:${changes.title ?? ''}:${changes.url ?? ''}`)
      return { id, title: changes.title ?? '', ...(changes.url ? { url: changes.url } : {}) }
    },
    move: async (id, destination) => {
      const parentId = typeof destination === 'string' ? destination : destination.parentId
      calls.push(`move:${id}:${parentId}`)
      return { id, parentId, title: id }
    },
    remove: async (id) => {
      calls.push(`remove:${id}`)
    },
  }
  return { calls, namespace }
}

function bookmarkTree(title: string, url: string): BookmarkNode[] {
  return [{
    id: '0',
    title: 'root',
    children: [{
      id: '1',
      title: 'Bookmarks Bar',
      children: [
        { id: 'bookmark-1', parentId: '1', title, url },
        {
          id: 'folder-1',
          parentId: '1',
          title: 'Folder',
          children: [
            {
              id: 'bookmark-2',
              parentId: 'folder-1',
              title: 'Nested',
              url: 'https://nested.example/',
            },
          ],
        },
      ],
    }],
  }]
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

test('bookmark bar service projects the authoritative tree and rejects stale target refreshes', async () => {
  const settings = createSettings('always')
  let resolveFirst: ((tree: BookmarkNode[]) => void) | null = null
  const first = createNamespace([])
  first.namespace.getTree = () => new Promise((resolve) => { resolveFirst = resolve })
  const second = createNamespace(bookmarkTree('Second', 'https://second.example/'))
  const service = new RendererBookmarkBarService(
    settings.source,
    {
      showAddressDialog: async () => ({ action: 'cancel' }),
      showNewFolderDialog: async () => ({ action: 'cancel' }),
      updateVisibility: async () => {},
    },
    {
      ensureForPage: async (url) => `data:image/png;base64,${url.includes('second') ? 'Ag==' : 'AQ=='}`,
      ensureForUrl: async () => null,
      readCached: () => undefined,
    },
  )
  const unsubscribe = service.subscribe(() => {})

  service.updateTargets([{ tabId: 1, webContents: { id: 1, bookmarks: first.namespace } }], 1)
  service.updateTargets([{ tabId: 2, webContents: { id: 2, bookmarks: second.namespace } }], 2)
  await settle()
  await settle()
  assert.equal(service.getSnapshot().visibility, 'always')
  assert.equal(service.getSnapshot().items[0]?.title, 'Second')
  assert.equal(service.getSnapshot().items[0]?.faviconUrl, 'data:image/png;base64,Ag==')
  assert.equal(service.getSnapshot().items[1]?.children[0]?.id, 'bookmark-2')

  resolveFirst?.(bookmarkTree('Stale', 'https://stale.example/'))
  await settle()
  assert.equal(service.getSnapshot().items[0]?.title, 'Second')
  unsubscribe()
})

test('bookmark bar service routes mutations through the exact WebContents namespace', async () => {
  const settings = createSettings()
  const model = createNamespace(bookmarkTree('Example', 'https://example.com/'))
  const visibilityCalls: string[] = []
  const host: RendererBookmarkBarHost = {
    showAddressDialog: async () => ({ action: 'save', url: 'https://edited.example/' }),
    showNewFolderDialog: async () => ({ action: 'create', title: 'Moved folder' }),
    updateVisibility: async (visibility) => { visibilityCalls.push(visibility) },
  }
  const service = new RendererBookmarkBarService(
    settings.source,
    host,
    {
      ensureForPage: async () => null,
      ensureForUrl: async () => null,
      readCached: () => undefined,
    },
  )
  const unsubscribe = service.subscribe(() => {})
  service.updateTargets([{
    tabId: 7,
    webContents: { id: 7, bookmarks: model.namespace },
  }], 7)
  await settle()

  assert.equal(service.bookmarkUrl('bookmark-2'), 'https://nested.example/')
  assert.equal(await service.execute(7, 'bookmark-1', 'rename', 'Renamed'), true)
  assert.equal(await service.execute(7, 'bookmark-1', 'edit-address'), true)
  assert.equal(await service.execute(7, 'bookmark-1', 'move-to-other-bookmarks'), true)
  assert.equal(await service.execute(7, 'bookmark-1', 'new-folder'), true)
  assert.equal(await service.execute(7, 'bookmark-1', 'delete'), true)
  assert.equal(await service.execute(7, null, 'new-folder'), true)
  assert.equal(await service.execute(7, null, 'set-visibility-always'), true)

  assert.deepEqual(model.calls, [
    'update:bookmark-1:Renamed:',
    'update:bookmark-1::https://edited.example/',
    'move:bookmark-1:2',
    'create:1:Moved folder:',
    'move:bookmark-1:100',
    'remove:bookmark-1',
    'create:1:Moved folder:',
  ])
  assert.deepEqual(visibilityCalls, ['always'])
  unsubscribe()
})

test('bookmark bar service follows the authoritative visibility preference', () => {
  const settings = createSettings('newtab')
  const service = new RendererBookmarkBarService(
    settings.source,
    {
      showAddressDialog: async () => ({ action: 'cancel' }),
      showNewFolderDialog: async () => ({ action: 'cancel' }),
      updateVisibility: async () => {},
    },
    {
      ensureForPage: async () => null,
      ensureForUrl: async () => null,
      readCached: () => undefined,
    },
  )
  const unsubscribe = service.subscribe(() => {})
  settings.set('never')
  assert.equal(service.getSnapshot().visibility, 'never')
  unsubscribe()
})
