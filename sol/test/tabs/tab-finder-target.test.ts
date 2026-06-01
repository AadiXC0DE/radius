import assert from 'node:assert/strict'
import test from 'node:test'

import {
  resolveFinderTargetForGroup,
  resolveFinderTargetForTab,
  type TabFinderTargetState,
} from '../../src/renderer/features/tabs/lib/tab-finder-target.ts'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'

function baseState(): TabFinderTargetState {
  return {
    conversationsByScopeId: {},
    conversationHistoryByScopeId: {},
    projectsById: {
      'project:%2Ffresh': {
        id: 'project:%2Ffresh',
        rootPath: '/fresh',
        label: 'fresh',
        createdAt: 1,
        lastUsedAt: 1,
      },
    },
    tabExtrasById: {},
  }
}

test('project chat groups resolve through ProjectRecord.rootPath only', () => {
  const projectGroup: TabGroup = {
    id: 'project-chat:project:%2Ffresh',
    name: 'fresh',
    tabIds: [1],
    collapsed: false,
    createdAt: 1,
    pinned: true,
    kind: 'project-chat',
    managed: true,
    projectId: 'project:%2Ffresh',
  }
  const userGroup: TabGroup = {
    id: 'user-group',
    name: 'User Group',
    tabIds: [1],
    collapsed: false,
    createdAt: 1,
  }

  assert.equal(resolveFinderTargetForGroup(projectGroup, baseState()), '/fresh')
  assert.equal(resolveFinderTargetForGroup(userGroup, baseState()), null)
})

test('chat tabs prefer the conversation project record over stale tab extras', () => {
  const state = baseState()
  state.conversationsByScopeId['scope:project:/fresh'] = [
    {
      id: 'chat-1',
      label: 'Chat',
      createdAt: 1,
      lastUsedAt: 1,
      projectId: 'project:%2Ffresh',
      workspace: {
        kind: 'project',
        cwdPath: '/old-workspace-copy',
        projectId: 'project:%2Ffresh',
      },
    },
  ]
  state.tabExtrasById[10] = {
    projectPath: '/stale-extra',
    activeConversationId: 'chat-1',
  }

  assert.equal(
    resolveFinderTargetForTab(
      { tabId: 10, url: 'browser-shell://chat/?id=chat-1' },
      state,
    ),
    '/fresh',
  )
})

test('scratch chat tabs do not fall back to tab extras', () => {
  const state = baseState()
  state.conversationsByScopeId['no-project:profile:12'] = [
    {
      id: 'chat-2',
      label: 'Scratch',
      createdAt: 1,
      lastUsedAt: 1,
      workspace: {
        kind: 'scratch',
        scratchId: 'scratch:chat-2',
      },
    },
  ]
  state.tabExtrasById[12] = {
    projectPath: '/stale-extra',
    activeConversationId: 'chat-2',
  }

  assert.equal(
    resolveFinderTargetForTab(
      { tabId: 12, url: 'browser-shell://chat/?id=chat-2' },
      state,
    ),
    null,
  )
})

test('tabs without a resolved conversation can use tab extras as a fallback', () => {
  const state = baseState()
  state.tabExtrasById[20] = { projectPath: '/attached-project' }

  assert.equal(
    resolveFinderTargetForTab(
      { tabId: 20, url: 'browser-shell://newtab/' },
      state,
    ),
    '/attached-project',
  )
})
