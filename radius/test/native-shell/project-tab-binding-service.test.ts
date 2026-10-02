import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererProjectTabBindingService,
  type ProjectTabBindingEvent,
} from '../../src/renderer/features/tabs/runtime/project-tab-binding-service.ts'
import { browserShellTabExtrasStore } from '../../src/renderer/features/tabs/state/tab-extras-store.ts'

test('project tab binding publishes the previous extras after updating the shared projection', () => {
  browserShellTabExtrasStore.clear()
  browserShellTabExtrasStore.updateExtras(7, {
    profileId: 'profile-1',
    browsingSessionId: 'session-1',
  })
  const events: ProjectTabBindingEvent[] = []
  const service = new RendererProjectTabBindingService()
  const unsubscribe = service.subscribe((event) => events.push(event))

  service.attach(7, {
    rootPath: '/repo/',
    label: 'Repo',
    kind: 'project',
  })
  unsubscribe()

  assert.deepEqual(browserShellTabExtrasStore.getExtras(7), {
    profileId: 'profile-1',
    browsingSessionId: 'session-1',
    projectPath: '/repo',
    projectLabel: 'Repo',
    persistenceRootPath: '/repo',
    workspaceKind: 'project',
    workspaceId: undefined,
    sourceProjectPath: undefined,
    worktreeStatus: undefined,
    worktreeError: undefined,
    worktreeRetrying: undefined,
  })
  assert.deepEqual(events, [{
    kind: 'attached',
    previousExtrasByTabId: {
      7: {
        profileId: 'profile-1',
        browsingSessionId: 'session-1',
      },
    },
    tabIds: [7],
    workspace: {
      id: undefined,
      kind: 'project',
      label: 'Repo',
      rootPath: '/repo',
      sourceProjectPath: undefined,
    },
  }])

  browserShellTabExtrasStore.clear()
})

test('project tab binding publishes a rename as one deduplicated batch', () => {
  browserShellTabExtrasStore.clear()
  browserShellTabExtrasStore.updateExtras(7, { projectPath: '/repo', projectLabel: 'Old' })
  browserShellTabExtrasStore.updateExtras(8, { projectPath: '/repo', projectLabel: 'Old' })
  const events: ProjectTabBindingEvent[] = []
  const service = new RendererProjectTabBindingService()
  const unsubscribe = service.subscribe((event) => events.push(event))

  service.rename([7, 7, 8], {
    id: 'workspace-1',
    kind: 'worktree',
    label: 'Renamed',
    rootPath: '/repo/',
    sourceProjectPath: '/source',
  })
  unsubscribe()

  assert.equal(browserShellTabExtrasStore.getExtras(7)?.projectLabel, 'Renamed')
  assert.equal(browserShellTabExtrasStore.getExtras(8)?.projectLabel, 'Renamed')
  assert.deepEqual(events[0]?.tabIds, [7, 8])
  assert.equal(events[0]?.workspace.rootPath, '/repo')

  browserShellTabExtrasStore.clear()
})
