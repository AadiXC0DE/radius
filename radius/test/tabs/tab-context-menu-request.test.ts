import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildTabContextMenuShowRequest,
} from '../../src/renderer/features/tabs/lib/tab-context-menu-request.ts'
import type { TabFinderTargetState } from '../../src/renderer/features/tabs/lib/tab-finder-target.ts'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'

const emptyFinderTargetState: TabFinderTargetState = {
  conversationHistoryByScopeId: {},
  conversationsByScopeId: {},
  projectsById: {},
  tabExtrasById: {},
}

const finderTargetStateWithConversation: TabFinderTargetState = {
  ...emptyFinderTargetState,
  conversationsByScopeId: {
    'scope:default': [
      {
        id: 'chat-1',
        label: 'Existing chat',
        createdAt: 0,
        lastUsedAt: 0,
      },
    ],
  },
}

function group(options: Partial<TabGroup> & { id: string; tabIds: number[] }): TabGroup {
  return {
    collapsed: false,
    createdAt: 0,
    name: options.id,
    ...options,
  }
}

test('tab context menu treats editable pinned-group tabs as effectively pinned', () => {
  const request = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: group({ id: 'group', pinned: true, tabIds: [1] }),
    screenX: 10,
    screenY: 20,
    tab: { tabId: 1, url: 'https://example.com' },
    tabId: 1,
  })

  assert.equal(request.tabPinned, true)
  assert.equal(request.canPinTab, true)
})

test('tab context menu offers rename for chat tabs backed by a known conversation', () => {
  const request = buildTabContextMenuShowRequest({
    finderTargetState: finderTargetStateWithConversation,
    group: null,
    screenX: 10,
    screenY: 20,
    tab: { tabId: 1, url: 'radius://chat/?id=chat-1' },
    tabId: 1,
  })

  assert.equal(request.canRenameTab, true)
})

test('tab context menu offers rename before a chat conversation hydrates', () => {
  const request = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: null,
    screenX: 10,
    screenY: 20,
    tab: { tabId: 1, url: 'radius://chat/?id=chat-1' },
    tabId: 1,
  })

  assert.equal(request.canRenameTab, true)
})

test('tab context menu offers rename for web and id-less chat tabs', () => {
  const websiteRequest = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: null,
    screenX: 10,
    screenY: 20,
    tab: { tabId: 1, url: 'https://example.com' },
    tabId: 1,
  })
  assert.equal(websiteRequest.canRenameTab, true)

  const newChatRequest = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: null,
    screenX: 10,
    screenY: 20,
    tab: { tabId: 1, url: 'radius://chat/' },
    tabId: 1,
  })
  assert.equal(newChatRequest.canRenameTab, true)
})

test('tab context menu includes available groups and bookmark folders', () => {
  const request = buildTabContextMenuShowRequest({
    bookmarkFolders: [{ id: '1', name: 'Bookmarks Bar' }],
    finderTargetState: emptyFinderTargetState,
    group: group({ id: 'current', tabIds: [1] }),
    groups: [
      group({ id: 'current', tabIds: [1] }),
      group({ id: 'destination', color: 'blue', name: 'Design', tabIds: [2] }),
    ],
    screenX: 10,
    screenY: 20,
    tab: { tabId: 1, url: 'https://example.com' },
    tabId: 1,
  })

  assert.deepEqual(request.groups, [
    { id: 'current', name: 'current' },
    { id: 'destination', name: 'Design', color: 'blue' },
  ])
  assert.deepEqual(request.bookmarkFolders, [{ id: '1', name: 'Bookmarks Bar' }])
  assert.equal(request.tabBookmarkable, true)
})

test('tab context menu disables tab pin action for managed pinned-group tabs', () => {
  const request = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: group({ id: 'managed', managed: true, pinned: true, tabIds: [1] }),
    screenX: 10,
    screenY: 20,
    tab: { tabId: 1, url: 'https://example.com' },
    tabId: 1,
  })

  assert.equal(request.tabPinned, true)
  assert.equal(request.canPinTab, false)
})
