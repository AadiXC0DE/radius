import assert from 'node:assert/strict'
import test from 'node:test'

import type { RendererAgentAuthStatusSnapshot } from '../../src/renderer/features/chat/host/renderer-agent-auth-status-store.ts'
import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import type { SettingsPreferencesSnapshot } from '../../src/renderer/features/settings/state/settings-preferences-store.ts'
import type { SkillsStoreSnapshot } from '../../src/renderer/features/skills/state/skills-store.ts'
import type { NewtabHostWebContents } from '../../src/renderer/features/tabs/internal-pages/newtab-host-bridge-helpers.ts'
import type { RecentProject, ArchivedProject } from '../../src/renderer/features/tabs/state/recent-projects-store.ts'
import type { BrowserShellTabExtrasState } from '../../src/renderer/features/tabs/state/tab-extras-store.ts'
import type { NewtabGlobalSnapshot, NewtabTabSnapshot } from '../../src/shared/internal-pages/contracts/chat.ts'
import {
  RendererNewtabSnapshotService,
  buildNewtabGlobalSnapshot,
  buildNewtabTabSnapshot,
  type RendererNewtabSnapshotDependencies,
} from '../../src/renderer/features/tabs/runtime/renderer-newtab-snapshot-service.ts'

function stateSource<T>(initial: T) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    publish(next: T) {
      snapshot = next
      for (const listener of listeners) listener()
    },
    listenerCount: () => listeners.size,
  }
}

function webContents(id: number): NewtabHostWebContents {
  return { id, isDestroyed: false } as NewtabHostWebContents
}

function settings(): SettingsPreferencesSnapshot {
  return {
    preferences: {},
    piRuntimeModelOverrides: { inspector: { model: 'test-model' } },
    agentHarnessRuntimeCatalogs: {},
    agentHarnessModelCatalogs: {},
    declaredChatDefaults: {
      model: 'test-model',
      permissions: 'manual',
    },
    enterDuringTurn: 'queue',
    revision: 1,
    hydrated: true,
  }
}

function runtimeSelection(): NewtabGlobalSnapshot['defaultRuntimeSelection'] {
  return {
    provider: 'inspector',
    model: 'test-model',
    revision: 1,
  } as NewtabGlobalSnapshot['defaultRuntimeSelection']
}

test('first snapshot uses native workspace metadata before local projection hydration', () => {
  const tab = webContents(7)
  const source = stateSource({
    activeTabId: 7,
    tabs: [{ tabId: 7, metadata: { radius: { tabExtras: {
      projectPath: '/worktree', projectLabel: 'Worktree', workspaceKind: 'worktree', workspaceId: 'wt',
    } } } }],
    tabGroups: [],
    getWebContentsById: () => tab,
  } as unknown as NativeBrowserShellTabsSourceSnapshot)
  const tabExtras = stateSource<BrowserShellTabExtrasState>({})
  const posts: NewtabTabSnapshot[] = []
  const service = new RendererNewtabSnapshotService({
    agentAuth: stateSource({ statuses: null, hydrated: false, revision: 0 }),
    archivedProjects: stateSource<readonly ArchivedProject[]>([]),
    available: () => true,
    encodeGroupId: value => value,
    postGlobal: () => {},
    postTab: (_target, snapshot) => posts.push(snapshot),
    recentProjects: stateSource<readonly RecentProject[]>([]),
    resolveInitialRuntimeSelection: runtimeSelection,
    settings: stateSource(settings()),
    skills: stateSource<SkillsStoreSnapshot>({ status: 'ready', skills: [] }),
    subscribeReady: () => () => {},
    tabExtras,
    timers: { setTimeout: () => 0, clearTimeout: () => {} },
  })
  const owner = {}
  service.bind(owner, source)
  assert.equal(posts[0]?.projectAttachment.projectLabel, 'Worktree')
  assert.equal(posts[0]?.projectAttachment.workspaceId, 'wt')
  tabExtras.publish({ 7: {} })
  assert.equal(posts.at(-1)?.projectAttachment.projectPath, null, 'explicit detach must win over old native metadata')
  service.release(owner)
})

test('newtab snapshot builders preserve global defaults and per-tab native identity', () => {
  const global = buildNewtabGlobalSnapshot(
    { resolveInitialRuntimeSelection: runtimeSelection },
    {
      agentAuthStatuses: { inspector: { connected: true } },
      archivedProjects: [{
        path: '/repo/old',
        name: 'Old',
        lastOpened: 1,
        archivedAt: 2,
      }],
      recentProjects: [{ path: '/repo/current', name: 'Current', lastOpened: 3 }],
      settings: settings(),
      skills: [{ name: 'native-tabs', description: 'Tabs' }],
    } as unknown as Parameters<typeof buildNewtabGlobalSnapshot>[1],
  )
  assert.equal(global.defaultRuntimeSelection.model, 'test-model')
  assert.equal(global.permissions, 'manual')
  assert.equal(global.enterDuringTurn, 'queue')
  assert.equal(global.recentProjects[0]?.path, '/repo/current')
  assert.equal(global.archivedProjects[0]?.archivedAt, 2)
  assert.equal(global.agentAuthStatuses?.inspector?.connected, true)

  const tab = buildNewtabTabSnapshot(
    7,
    { projectPath: '/repo/current', projectLabel: 'Current', workspaceKind: 'project' },
    'native-group-id',
    (groupId) => `encoded:${groupId}`,
  )
  assert.deepEqual(tab, {
    browserTabId: 7,
    automationGroupId: 'encoded:native-group-id',
    projectAttachment: {
      projectPath: '/repo/current',
      projectLabel: 'Current',
      workspaceKind: 'project',
      workspaceId: null,
      sourceProjectPath: null,
      worktreeStatus: null,
      worktreeError: null,
      worktreeRetrying: false,
    },
  })
})

test('newtab snapshot service drives the active surface without React', () => {
  const activeWebContents = webContents(1)
  const handles = new Map<number, NewtabHostWebContents>([[1, activeWebContents]])
  const sourceSnapshot = {
    activeTabId: 1,
    tabs: [
      { tabId: 1, active: true },
      { tabId: 2, active: false },
    ],
    tabGroups: [
      { id: 'group-one', tabIds: [1] },
      { id: 'group-two', tabIds: [2] },
    ],
    getWebContentsById: (tabId: number) => handles.get(tabId) ?? null,
  } as unknown as NativeBrowserShellTabsSourceSnapshot
  const source = stateSource(sourceSnapshot)
  const skills = stateSource<SkillsStoreSnapshot>({ status: 'ready', skills: [] })
  const recentProjects = stateSource<readonly RecentProject[]>([])
  const archivedProjects = stateSource<readonly ArchivedProject[]>([])
  const settingsSource = stateSource(settings())
  const agentAuth = stateSource<RendererAgentAuthStatusSnapshot>({
    statuses: null,
    hydrated: false,
    revision: 0,
  })
  const tabExtras = stateSource<BrowserShellTabExtrasState>({
    1: { projectPath: '/repo/one', projectLabel: 'One' },
    2: { projectPath: '/repo/two', projectLabel: 'Two' },
  })
  let readyListener: ((request: { browserTabId: number }) => void) | null = null
  let nextTimerId = 0
  const timers = new Map<number, () => void>()
  const globalPosts: Array<{ id: number; snapshot: NewtabGlobalSnapshot }> = []
  const tabPosts: Array<{ id: number; snapshot: NewtabTabSnapshot }> = []
  const dependencies: RendererNewtabSnapshotDependencies = {
    agentAuth,
    archivedProjects,
    available: () => true,
    encodeGroupId: (groupId) => `encoded:${groupId}`,
    postGlobal: (target, snapshot) => globalPosts.push({ id: target.id, snapshot }),
    postTab: (target, snapshot) => tabPosts.push({ id: target.id, snapshot }),
    recentProjects,
    resolveInitialRuntimeSelection: runtimeSelection,
    settings: settingsSource,
    skills,
    subscribeReady: (listener) => {
      readyListener = listener
      return () => { readyListener = null }
    },
    tabExtras,
    timers: {
      clearTimeout: (handle) => { timers.delete(handle as number) },
      setTimeout: (callback) => {
        const id = ++nextTimerId
        timers.set(id, callback)
        return id
      },
    },
  }
  const service = new RendererNewtabSnapshotService(dependencies)
  const owner = {}
  service.bind(owner, source)

  assert.deepEqual(globalPosts.map((entry) => entry.id), [1])
  assert.deepEqual(tabPosts.map((entry) => [entry.id, entry.snapshot.browserTabId]), [
    [1, 1],
  ])
  assert.equal(tabPosts[0]?.snapshot.automationGroupId, 'encoded:group-one')

  for (const callback of [...timers.values()]) callback()
  timers.clear()
  assert.equal(globalPosts.length, 4)
  assert.equal(tabPosts.length, 4)

  globalPosts.length = 0
  tabPosts.length = 0
  source.publish(sourceSnapshot)
  assert.equal(globalPosts.length, 0)
  assert.equal(tabPosts.length, 0)

  tabExtras.publish({
    ...tabExtras.getSnapshot(),
    2: { projectPath: '/repo/two-next', projectLabel: 'Two Next' },
  })
  assert.deepEqual(tabPosts, [], 'inactive tab metadata does not post to a detached surface')
  assert.equal(globalPosts.length, 0)

  tabPosts.length = 0
  skills.publish({ status: 'ready', skills: [{ name: 'swift-shell', description: 'Native shell' }] })
  assert.deepEqual(globalPosts.map((entry) => entry.id), [1])
  assert.equal(tabPosts.length, 0)

  globalPosts.length = 0
  readyListener?.({ browserTabId: 99 })
  assert.deepEqual(globalPosts, [])
  readyListener?.({ browserTabId: 1 })
  assert.deepEqual(globalPosts.map((entry) => entry.id), [1])
  assert.deepEqual(tabPosts.map((entry) => entry.id), [1])

  globalPosts.length = 0
  settingsSource.publish({ ...settingsSource.getSnapshot(), enterDuringTurn: 'steer' })
  assert.deepEqual(globalPosts.map((entry) => [entry.id, entry.snapshot.enterDuringTurn]), [[1, 'steer']],
    'changing only the Enter preference updates the open chat page')
  globalPosts.length = 0
  settingsSource.publish({ ...settingsSource.getSnapshot(), enterDuringTurn: 'queue' })
  assert.deepEqual(globalPosts.map((entry) => [entry.id, entry.snapshot.enterDuringTurn]), [[1, 'queue']])

  tabPosts.length = 0
  const chatPageContext = { chatId: 'new-chat', page: {
    kind: 'browser-tab' as const, path: 'browser-tab', id: 'tab:2', tabId: 'tab:2',
    label: 'Source page', url: 'https://example.test',
  } }
  tabExtras.publish({ ...tabExtras.getSnapshot(), 1: { ...tabExtras.getSnapshot()[1], chatPageContext } })
  assert.equal(tabPosts.length, 1, 'Late context attachment is pushed even when the active tab did not change')
  assert.deepEqual(tabPosts[0]?.snapshot.chatPageContext, chatPageContext)

  for (const worktree of [
    { worktreeStatus: 'creating' as const, worktreeError: null, worktreeRetrying: true },
    { worktreeStatus: 'failed' as const, worktreeError: 'setup failed', worktreeRetrying: false },
    { worktreeStatus: 'ready' as const, worktreeError: null, worktreeRetrying: false },
  ]) {
    tabPosts.length = 0
    tabExtras.publish({ ...tabExtras.getSnapshot(), 1: { ...tabExtras.getSnapshot()[1], ...worktree } })
    assert.equal(tabPosts.length, 1, 'lifecycle-only changes invalidate the tab snapshot')
    const attachment = tabPosts[0].snapshot.projectAttachment
    assert.equal(attachment.worktreeStatus, worktree.worktreeStatus)
    assert.equal(attachment.worktreeError, worktree.worktreeError)
    assert.equal(attachment.worktreeRetrying, worktree.worktreeRetrying)
  }

  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(source.listenerCount(), 0)
  assert.equal(timers.size, 0)
  assert.equal(readyListener, null)

})

test('newtab snapshot service cancels retries owned by a replaced active WebContents', () => {
  const first = webContents(1)
  const second = webContents(2)
  let activeTabId = 1
  const source = stateSource({
    activeTabId,
    tabs: [{ tabId: 1, active: true }],
    tabGroups: [],
    getWebContentsById: (tabId: number) => tabId === 1 ? first : tabId === 2 ? second : null,
  } as unknown as NativeBrowserShellTabsSourceSnapshot)
  const emptySkills = stateSource<SkillsStoreSnapshot>({ status: 'ready', skills: [] })
  const emptyRecent = stateSource<readonly RecentProject[]>([])
  const emptyArchived = stateSource<readonly ArchivedProject[]>([])
  const emptyExtras = stateSource<BrowserShellTabExtrasState>({})
  const settingsSource = stateSource(settings())
  const auth = stateSource<RendererAgentAuthStatusSnapshot>({ statuses: null, hydrated: true, revision: 1 })
  let nextTimerId = 0
  const timers = new Map<number, () => void>()
  const postedIds: number[] = []
  const service = new RendererNewtabSnapshotService({
    agentAuth: auth,
    archivedProjects: emptyArchived,
    available: () => true,
    encodeGroupId: (value) => value,
    postGlobal: (target) => { postedIds.push(target.id) },
    postTab: () => {},
    recentProjects: emptyRecent,
    resolveInitialRuntimeSelection: runtimeSelection,
    settings: settingsSource,
    skills: emptySkills,
    subscribeReady: () => () => {},
    tabExtras: emptyExtras,
    timers: {
      clearTimeout: (handle) => { timers.delete(handle as number) },
      setTimeout: (callback) => {
        const id = ++nextTimerId
        timers.set(id, callback)
        return id
      },
    },
  })
  const owner = {}
  service.bind(owner, source)
  activeTabId = 2
  source.publish({
    ...source.getSnapshot(),
    activeTabId,
    tabs: [{ tabId: 2, active: true }],
  })
  for (const callback of [...timers.values()]) callback()

  assert.equal(postedIds.filter((id) => id === 1).length, 1)
  assert.equal(postedIds.filter((id) => id === 2).length, 4)
  assert.equal(service.release(owner), true)
})
