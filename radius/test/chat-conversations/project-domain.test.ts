import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createProjectRecord,
  deriveProjectChatTabGroupInputs,
  migrateChatProjectsState,
  normalizeProjectRootPath,
  projectIdForRootPath,
  scratchPersistenceRootForConversation,
  withScratchWorkspace,
} from '../../src/renderer/features/chat/lib/chat-project-domain.ts'
import type { ChatConversationsState } from '../../src/renderer/features/chat/context/chat-conversations-state.ts'

function emptyState(): ChatConversationsState {
  return {
    projectsById: {},
    conversationsByScopeId: {},
    conversationHistoryByScopeId: {},
    activeConversationIdByBrowserTabId: {},
    tabExtrasById: {},
    runtimeByConversationId: {},
    runtimeStatusByConversationId: {},
    dismissedCurrentTabByConversationId: {},
    displayedCurrentTabByConversationId: {},
  }
}

test('project paths normalize to stable project ids', () => {
  assert.equal(normalizeProjectRootPath('/Users/me/project///'), '/Users/me/project')
  assert.equal(
    projectIdForRootPath('/Users/me/project///'),
    projectIdForRootPath('/Users/me/project'),
  )
})

test('migration turns legacy project scopes into project conversations', () => {
  const state = emptyState()
  state.conversationsByScopeId = {
    'scope:project:/Users/me/project': [
      {
        id: 'chat:project',
        label: 'Project chat',
        createdAt: 1,
        lastUsedAt: 2,
      },
    ],
    'no-project:default:7': [
      {
        id: 'chat:scratch',
        label: 'Scratch chat',
        createdAt: 3,
        lastUsedAt: 4,
      },
    ],
  }

  const migrated = migrateChatProjectsState(state, 10)
  const projectId = projectIdForRootPath('/Users/me/project')

  assert.equal(migrated.projectsById[projectId]?.rootPath, '/Users/me/project')
  assert.equal(migrated.conversationsByScopeId['scope:project:/Users/me/project']?.[0]?.projectId, projectId)
  assert.deepEqual(migrated.conversationsByScopeId['scope:project:/Users/me/project']?.[0]?.workspace, {
    kind: 'project',
    cwdPath: '/Users/me/project',
    projectId,
  })
  assert.equal(migrated.conversationsByScopeId['no-project:default:7']?.[0]?.projectId, undefined)
  assert.equal(migrated.conversationsByScopeId['no-project:default:7']?.[0]?.workspace?.kind, 'scratch')
})

test('scratch workspaces can carry a durable persistence root', () => {
  const root = scratchPersistenceRootForConversation('chat:scratch', {
    profileId: 'default',
    browsingSessionId: 'session-1',
  })
  const conversation = withScratchWorkspace({
    id: 'chat:scratch',
    label: 'Scratch chat',
    createdAt: 1,
    lastUsedAt: 2,
  }, {
    persistenceRootPath: root,
  })

  assert.equal(root, 'browser-shell:scratch:default:session-1:chat:scratch')
  assert.deepEqual(conversation.workspace, {
    kind: 'scratch',
    scratchId: 'scratch:chat:scratch',
    persistenceRootPath: root,
  })
})

test('horizontal project tab inputs include only open project chat tabs', () => {
  const project = createProjectRecord('/Users/me/project', 'Project', 10)
  const state = emptyState()
  state.projectsById = { [project.id]: project }
  state.conversationsByScopeId = {
    'scope:project:/Users/me/project': [
      {
        id: 'chat:project',
        label: 'Project chat',
        createdAt: 1,
        lastUsedAt: 9,
        projectId: project.id,
        workspace: { kind: 'project', cwdPath: project.rootPath, projectId: project.id },
      },
    ],
    'no-project:default:2': [
      {
        id: 'chat:scratch',
        label: 'Scratch chat',
        createdAt: 1,
        lastUsedAt: 9,
        workspace: { kind: 'scratch', scratchId: 'scratch:chat:scratch' },
      },
    ],
  }

  assert.deepEqual(
    deriveProjectChatTabGroupInputs(
      [
        { tabId: 1, url: 'radius://chat/?id=chat%3Aproject' },
        { tabId: 2, url: 'radius://chat/?id=chat%3Ascratch' },
      ],
      state,
    ),
    [{ name: 'Project', projectId: project.id, tabIds: [1] }],
  )
})

test('project tab inputs derive concrete chat tabs from the conversation before tab extras', () => {
  const mainProject = createProjectRecord('/Users/me/inspector', 'Main repo', 10)
  const worktree = createProjectRecord(
    '/Users/me/.radius/worktrees/abcd/inspector',
    'Worktree 2',
    10,
    undefined,
    {
      kind: 'worktree',
      workspaceId: 'worktree:%2FUsers%2Fme%2F.radius%2Fworktrees%2Fabcd%2Finspector',
      sourceProjectPath: mainProject.rootPath,
    },
  )
  const state = emptyState()
  state.projectsById = { [mainProject.id]: mainProject, [worktree.id]: worktree }
  state.conversationsByScopeId = {
    'scope:project:/Users/me/inspector': [
      {
        id: 'chat:main',
        label: 'Main chat',
        createdAt: 1,
        lastUsedAt: 9,
        projectId: mainProject.id,
        workspace: { kind: 'project', cwdPath: mainProject.rootPath, projectId: mainProject.id },
      },
    ],
  }
  state.tabExtrasById = {
    1: {
      activeConversationId: 'chat:main',
      projectPath: worktree.rootPath,
      projectLabel: worktree.label,
      workspaceKind: 'worktree',
      workspaceId: worktree.workspaceId,
      sourceProjectPath: mainProject.rootPath,
    },
  }

  assert.deepEqual(
    deriveProjectChatTabGroupInputs(
      [{ tabId: 1, url: 'radius://chat/?id=chat%3Amain' }],
      state,
    ),
    [{ name: 'Main repo', projectId: mainProject.id, tabIds: [1] }],
  )
})

test('project tab inputs ignore stale tab extras for blank chat tabs', () => {
  const worktree = createProjectRecord(
    '/Users/me/.radius/worktrees/abcd/inspector',
    'Worktree 2',
    10,
    undefined,
    { kind: 'worktree', workspaceId: 'worktree:abcd' },
  )
  const state = emptyState()
  state.projectsById = { [worktree.id]: worktree }
  state.tabExtrasById = {
    1: {
      projectPath: worktree.rootPath,
      projectLabel: worktree.label,
      workspaceKind: 'worktree',
      workspaceId: worktree.workspaceId,
    },
  }

  assert.deepEqual(
    deriveProjectChatTabGroupInputs(
      [{ tabId: 1, url: 'radius://chat/' }],
      state,
    ),
    [],
  )
})

test('project tab inputs use tab extras for explicitly attached newtab project tabs', () => {
  const worktree = createProjectRecord(
    '/Users/me/.radius/worktrees/abcd/inspector',
    'Worktree 2',
    10,
    undefined,
    { kind: 'worktree', workspaceId: 'worktree:abcd' },
  )
  const state = emptyState()
  state.projectsById = { [worktree.id]: worktree }
  state.tabExtrasById = {
    1: {
      projectPath: worktree.rootPath,
      projectLabel: worktree.label,
      workspaceKind: 'worktree',
      workspaceId: worktree.workspaceId,
    },
  }

  assert.deepEqual(
    deriveProjectChatTabGroupInputs(
      [{ tabId: 1, url: 'radius://chat/?projectAttached=1&projectLabel=Worktree+2' }],
      state,
    ),
    [{ name: 'Worktree 2', projectId: worktree.id, tabIds: [1], workspaceKind: 'worktree' }],
  )
})

test('project tab inputs do not group unknown concrete chat tabs from stale extras', () => {
  const worktree = createProjectRecord(
    '/Users/me/.radius/worktrees/abcd/inspector',
    'Worktree 2',
    10,
    undefined,
    { kind: 'worktree', workspaceId: 'worktree:abcd' },
  )
  const state = emptyState()
  state.projectsById = { [worktree.id]: worktree }
  state.tabExtrasById = {
    1: {
      activeConversationId: 'chat:previous',
      projectPath: worktree.rootPath,
      projectLabel: worktree.label,
      workspaceKind: 'worktree',
      workspaceId: worktree.workspaceId,
    },
  }

  assert.deepEqual(
    deriveProjectChatTabGroupInputs(
      [{ tabId: 1, url: 'radius://chat/?id=chat%3Amissing' }],
      state,
    ),
    [],
  )
})
