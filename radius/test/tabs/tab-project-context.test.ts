import assert from 'node:assert/strict'
import test from 'node:test'
import { tabGroupProjectContext } from '../../src/renderer/features/tabs/lib/tab-project-context'
import { createProjectRecord, projectIdForRootPath } from '../../src/renderer/features/chat/lib/chat-project-domain'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups'

function group(rootPath: string, workspaceKind: 'project' | 'worktree' = 'project'): TabGroup {
  return { id: 'native-fixture', kind: 'project-chat', name: 'Saved Folder', tabIds: [7],
    projectId: projectIdForRootPath(rootPath), workspaceKind, collapsed: false, createdAt: 1 }
}

test('saved group identity resolves absolute cwd and kind independently of chat cache hydration', () => {
  for (const rootPath of ['/repos/Folder with spaces/日本語 %25', '/', 'C:/Users/Test/repo', '//server/share/repo']) {
    for (const kind of ['project', 'worktree'] as const) {
      const saved = group(rootPath, kind)
      const result = tabGroupProjectContext(saved, { projectPath: '/other', projectLabel: 'Wrong',
        profileId: 'profile', workspaceId: 'wrong-workspace', sourceProjectPath: '/wrong-source',
        persistenceRootPath: '/wrong-persistence', activeConversationId: 'old-chat' }, () => undefined)
      assert.deepEqual(result, { groupProjectId: saved.projectId, groupProject: {
        projectPath: rootPath, projectLabel: 'Saved Folder', profileId: 'profile',
        persistenceRootPath: rootPath, workspaceKind: kind,
      } })
    }
  }
})

test('live project record remains authoritative and matching restored extras retain workspace identity', () => {
  const saved = group('/repos/worktree', 'worktree')
  const extras = { projectPath: '/repos/worktree', workspaceKind: 'worktree' as const,
    workspaceId: 'workspace', sourceProjectPath: '/repos/source', projectLabel: 'Old Name' }
  const restored = tabGroupProjectContext(saved, extras, () => undefined).groupProject
  assert.equal(restored?.workspaceId, 'workspace')
  assert.equal(restored?.sourceProjectPath, '/repos/source')
  const record = createProjectRecord('/repos/worktree', 'Renamed Folder', 1, undefined, {
    kind: 'worktree', workspaceId: 'updated-workspace', sourceProjectPath: '/repos/source',
  })
  const live = tabGroupProjectContext(saved, extras, () => record).groupProject
  assert.equal(live?.projectLabel, 'Renamed Folder')
  assert.equal(live?.workspaceId, 'updated-workspace')
})

test('invalid or noncanonical identities never resolve from names or unrelated tab metadata', () => {
  for (const projectId of ['project:', 'opaque', 'project:%ZZ', 'project:relative', 'project:%2Frepo%00bad',
    'project:%2Frepo%2F', 'project:%2Frepo%252Fother%2F']) {
    const result = tabGroupProjectContext({ ...group('/valid'), projectId, name: '/do/not/use' },
      { projectPath: '/different-project' }, () => undefined)
    assert.equal(result.groupProjectId, projectId)
    assert.equal(result.groupProject, undefined)
  }
})
