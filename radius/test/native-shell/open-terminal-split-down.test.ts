import assert from 'node:assert/strict'
import test from 'node:test'
import { createProjectRecord } from '../../src/renderer/features/chat/lib/chat-project-domain'
import { openTerminalSplitDown } from '../../src/renderer/features/terminal/open-terminal-split-down'
import { parseTerminalPopoutPageUrl } from '../../src/shared/internal-pages/urls'
import type { BrowserShellTabExtras } from '../../src/renderer/features/tabs/state/tab-extras-store'

test('terminal split shortcut uses the project group folder, not missing or stale source-tab metadata', async () => {
  for (const kind of ['project', 'worktree'] as const) {
    for (const hasOldProject of [false, true]) {
      const project = createProjectRecord('/repos/Group folder', 'Group folder', 1, undefined, {
        kind, workspaceId: 'workspace', ...(kind === 'worktree' ? { sourceProjectPath: '/repos/source' } : {}),
      })
      const calls: number[] = []
      const attached: number[] = []
      const result = await openTerminalSplitDown({
        activeTabId: 7, tabs: [{ tabId: 7 }],
        tabGroups: [{ id: 'group', kind: 'project-chat', projectId: project.id, tabIds: [7] }],
        splitTabWithUrl: async (url, direction, options) => {
          assert.equal(direction, 'down')
          assert.equal(options?.anchorTabId, 7)
          const terminal = parseTerminalPopoutPageUrl(url)
          assert.equal(terminal?.projectPath, project.rootPath)
          assert.equal(terminal?.projectLabel, project.label)
          assert.equal(terminal?.allowHomeDirectory, false)
          assert.equal(terminal?.scopeId, 'shortcut:fresh')
          assert.equal(terminal?.ownerBrowserTabId, undefined)
          assert.equal(options?.tabExtras?.projectPath, project.rootPath)
          assert.equal(options?.tabExtras?.persistenceRootPath, project.rootPath)
          assert.equal(options?.tabExtras?.profileId, 'profile')
          assert.equal(options?.tabExtras?.workspaceKind, kind)
          assert.equal(options?.tabExtras?.workspaceId, 'workspace')
          assert.equal(options?.tabExtras?.sourceProjectPath, kind === 'worktree' ? '/repos/source' : undefined)
          assert.equal(options?.tabExtras?.activeConversationId, undefined)
          assert.deepEqual(attached, [], 'binding happens only after native creation succeeds')
          calls.push(9)
          options?.onTabCreated?.(9)
          return 9
        },
      }, {
        readTabExtras: () => ({ profileId: 'profile', ...(hasOldProject ? {
          projectPath: '/repos/old', workspaceKind: 'project', activeConversationId: 'old-chat',
        } : {}) }),
        readProject: id => id === project.id ? project : undefined,
        attachProject: (tabId, scope) => {
          assert.equal(scope.projectPath, project.rootPath)
          attached.push(tabId)
        },
      }, () => 'fresh')
      assert.equal(result, 9)
      assert.deepEqual(calls, [9])
      assert.deepEqual(attached, [9])
    }
  }
})

test('terminal split shortcut resolves a restored group without the chat-project cache or matching tab extras', async () => {
  const project = createProjectRecord('/repos/group', 'Group', 1)
  for (const projectPath of [undefined, '/repos/old', '/repos/group']) {
    const created: string[] = []
    const operation = openTerminalSplitDown({
      activeTabId: 7, tabs: [{ tabId: 7 }],
      tabGroups: [{ id: 'group', kind: 'project-chat', projectId: project.id, tabIds: [7] }],
      splitTabWithUrl: async url => { created.push(url); return 9 },
    }, {
      readProject: () => undefined,
      readTabExtras: () => ({ projectPath }),
      attachProject: () => {},
    })
    assert.equal(await operation, 9)
    assert.equal(parseTerminalPopoutPageUrl(created[0])?.projectPath, project.rootPath)
    assert.equal(parseTerminalPopoutPageUrl(created[0])?.allowHomeDirectory, false)
  }
})

test('terminal split refuses invalid group project identities before making any native mutation', async () => {
  for (const projectId of ['missing-project', 'project:', 'project:%ZZ', 'project:relative', 'project:%00', 'project:%2Frepos%00bad']) {
    await assert.rejects(openTerminalSplitDown({
      activeTabId: 7, tabs: [{ tabId: 7 }],
      tabGroups: [{ id: 'group', kind: 'project-chat', projectId, tabIds: [7] }],
      splitTabWithUrl: async () => assert.fail('must not create a tab'),
    }, { readProject: () => undefined, readTabExtras: () => undefined,
      attachProject: () => assert.fail('must not bind a project') }), /original group project/)
  }
})

test('terminal shortcut stays in Home outside a workspace group, even when the source tab has a project', async () => {
  for (const grouped of [false, true]) {
    const extras: BrowserShellTabExtras | undefined = grouped ? undefined : { projectPath: '/repos/other' }
    await openTerminalSplitDown({
      activeTabId: 7, tabs: [{ tabId: 7 }],
      tabGroups: grouped ? [{ id: 'group', tabIds: [7] }] : [],
      splitTabWithUrl: async (url, _direction, options) => {
        assert.equal(parseTerminalPopoutPageUrl(url)?.allowHomeDirectory, true)
        assert.deepEqual(options, { anchorTabId: 7 })
        return 9
      },
    }, { readTabExtras: () => extras, readProject: () => undefined,
      attachProject: () => assert.fail('must not attach a project') })
  }
})
