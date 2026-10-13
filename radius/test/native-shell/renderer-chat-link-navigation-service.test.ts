import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import {
  RendererChatLinkNavigationService,
} from '../../src/renderer/features/tabs/runtime/renderer-chat-link-navigation-service.ts'

test('chat-link service reads fresh Electron-owned tabs and keeps companion ownership transient', async () => {
  const calls: string[] = []
  const handles = new Map<number, {
    id: number
    isDestroyed: boolean
    url: string
    loadURL: (url: string) => void
  }>()
  const sourceHandle = {
    id: 101,
    isDestroyed: false,
    url: 'radius://chat/?id=chat-1',
    loadURL: () => {},
  }
  handles.set(sourceHandle.id, sourceHandle)
  let grouped = true
  let split = false

  const getSnapshot = () => ({
    tabs: [
      { tabId: 101 },
      ...(split ? [{ tabId: 202 }] : []),
    ],
    tabGroups: grouped ? [{ id: 'group-1', tabIds: [101] }] : [],
    splitLayout: {
      slots: [{
        root: split
          ? {
              kind: 'split',
              id: 'split-1',
              axis: 'horizontal',
              children: [
                { kind: 'leaf', id: 'cell-101', tabId: 101 },
                { kind: 'leaf', id: 'cell-202', tabId: 202 },
              ],
            }
          : { kind: 'leaf', id: 'cell-101', tabId: 101 },
      }],
    },
    getWebContentsById: (tabId: number) => handles.get(tabId) ?? null,
    addTabToGroupRight: async (groupId: string, url?: string) => {
      calls.push(`group:${groupId}:${url}`)
      return 301
    },
    setActiveTab: async (tabId: number, options?: { focusedCellId?: string | null }) => {
      calls.push(`activate:${tabId}:${options?.focusedCellId ?? ''}`)
    },
    splitTabWithUrl: async (url: string) => {
      calls.push(`split:${url}`)
      const companion = {
        id: 202,
        isDestroyed: false,
        url,
        loadURL: (nextUrl: string) => {
          companion.url = nextUrl
          calls.push(`load:${nextUrl}`)
        },
      }
      handles.set(companion.id, companion)
      split = true
      return companion.id
    },
  }) as unknown as NativeBrowserShellTabsSourceSnapshot

  const service = new RendererChatLinkNavigationService()
  const owner = {}
  assert.equal(await service.openChatLink({
    sourceTabId: 101,
    target: { kind: 'external-tab', url: 'https://before.example' },
  }), null)

  service.bind(owner, {
    source: { getSnapshot },
    createTabAfter: async (url, handle) => {
      calls.push(`after:${handle.id}:${url}`)
      return 302
    },
  })

  assert.equal(await service.openChatLink({
    sourceTabId: 101,
    target: { kind: 'external-tab', url: 'https://grouped.example' },
  }), 301)

  grouped = false
  assert.equal(await service.openChatLink({
    sourceTabId: 101,
    target: { kind: 'external-tab', url: 'https://ungrouped.example' },
  }), 302)

  assert.equal(await service.openChatLink({
    sourceTabId: 101,
    target: { kind: 'internal-split', url: 'radius://diffs/' },
  }), 202)
  assert.equal(await service.openChatLink({
    sourceTabId: 101,
    target: { kind: 'internal-split', url: 'radius://files/?path=%2Frepo%2Fapp.ts' },
  }), 202)

  assert.deepEqual(calls, [
    'group:group-1:https://grouped.example',
    'after:101:https://ungrouped.example',
    'split:radius://diffs/',
    'activate:202:cell-202',
    'load:radius://files/?path=%2Frepo%2Fapp.ts',
  ])
  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(await service.openChatLink({
    sourceTabId: 101,
    target: { kind: 'external-tab', url: 'https://released.example' },
  }), null)
})
