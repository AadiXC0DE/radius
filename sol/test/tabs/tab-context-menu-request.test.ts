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

test('tab context menu offers rename for chat tabs backed by a conversation id', () => {
  const request = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: null,
    screenX: 10,
    screenY: 20,
    tab: { tabId: 1, url: 'browser-shell://chat/?id=chat-1' },
    tabId: 1,
  })

  assert.equal(request.canRenameTab, true)
})

test('tab context menu hides rename for non-chat and id-less chat tabs', () => {
  const websiteRequest = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: null,
    screenX: 10,
    screenY: 20,
    tab: { tabId: 1, url: 'https://example.com' },
    tabId: 1,
  })
  assert.equal(websiteRequest.canRenameTab, false)

  const newChatRequest = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: null,
    screenX: 10,
    screenY: 20,
    tab: { tabId: 1, url: 'browser-shell://chat/' },
    tabId: 1,
  })
  assert.equal(newChatRequest.canRenameTab, false)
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
