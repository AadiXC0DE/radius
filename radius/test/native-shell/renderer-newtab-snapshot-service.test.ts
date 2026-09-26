import assert from 'node:assert/strict'
import test from 'node:test'

import type { RendererAgentAuthStatusSnapshot } from '../../src/renderer/features/chat/host/renderer-agent-auth-status-store.ts'
import type { ChatInternalPageBridgeAuxiliarySurface } from '../../src/renderer/features/tabs/runtime/renderer-chat-internal-page-bridge-service.ts'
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
    },
  })
})

test('newtab snapshot service drives active and detached sidechat surfaces without React', () => {
  const activeWebContents = webContents(1)
  const sidechatWebContents = webContents(99)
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
  const auxiliarySurface = stateSource<ChatInternalPageBridgeAuxiliarySurface | null>({
    webContents: sidechatWebContents,
    binding: {
      surfaceId: 'sidechat:two',
      surfaceKind: 'sidechat',
      conversationId: 'conversation-two',
      browserTabId: 2,
      browserViewContext: null,
    },
  })
  let readyListener: ((request: { browserTabId: number }) => void) | null = null
  let nextTimerId = 0
  const timers = new Map<number, () => void>()
  const globalPosts: Array<{ id: number; snapshot: NewtabGlobalSnapshot }> = []
  const tabPosts: Array<{ id: number; snapshot: NewtabTabSnapshot }> = []
  const dependencies: RendererNewtabSnapshotDependencies = {
    agentAuth,
    archivedProjects,
    auxiliarySurface,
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

  assert.deepEqual(globalPosts.map((entry) => entry.id), [1, 99])
  assert.deepEqual(tabPosts.map((entry) => [entry.id, entry.snapshot.browserTabId]), [
    [1, 1],
    [99, 2],
  ])
  assert.equal(tabPosts[0]?.snapshot.automationGroupId, 'encoded:group-one')
  assert.equal(tabPosts[1]?.snapshot.automationGroupId, 'encoded:group-two')

  for (const callback of [...timers.values()]) callback()
  timers.clear()
  assert.equal(globalPosts.length, 8)
  assert.equal(tabPosts.length, 8)

  globalPosts.length = 0
  tabPosts.length = 0
  source.publish(sourceSnapshot)
  assert.equal(globalPosts.length, 0)
  assert.equal(tabPosts.length, 0)

  tabExtras.publish({
    ...tabExtras.getSnapshot(),
    2: { projectPath: '/repo/two-next', projectLabel: 'Two Next' },
  })
  assert.deepEqual(tabPosts.map((entry) => entry.id), [99])
  assert.equal(tabPosts[0]?.snapshot.projectAttachment.projectPath, '/repo/two-next')
  assert.equal(globalPosts.length, 0)

  tabPosts.length = 0
  skills.publish({ status: 'ready', skills: [{ name: 'swift-shell', description: 'Native shell' }] })
  assert.deepEqual(globalPosts.map((entry) => entry.id), [1, 99])
  assert.equal(tabPosts.length, 0)

  globalPosts.length = 0
  readyListener?.({ browserTabId: 99 })
  assert.deepEqual(globalPosts.map((entry) => entry.id), [99])
  assert.deepEqual(tabPosts.map((entry) => entry.id), [99])

  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(source.listenerCount(), 0)
  assert.equal(auxiliarySurface.listenerCount(), 0)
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
  const emptyAuxiliary = stateSource<ChatInternalPageBridgeAuxiliarySurface | null>(null)
  const emptyExtras = stateSource<BrowserShellTabExtrasState>({})
  const settingsSource = stateSource(settings())
  const auth = stateSource<RendererAgentAuthStatusSnapshot>({ statuses: null, hydrated: true, revision: 1 })
  let nextTimerId = 0
  const timers = new Map<number, () => void>()
  const postedIds: number[] = []
  const service = new RendererNewtabSnapshotService({
    agentAuth: auth,
    archivedProjects: emptyArchived,
    auxiliarySurface: emptyAuxiliary,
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
