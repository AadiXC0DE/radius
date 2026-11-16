import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  AGENT_TABS_COMMAND_CHANNEL,
  AGENT_TABS_ERROR_UNAVAILABLE,
  agentTabsReplyChannel,
} from '../../src/shared/tabs/agent-tabs.ts'
import { parseBrowserClaimTabInput } from '../../src/main/features/browser-harness/operations/browser-harness-inputs.ts'
import { prepareBrowserClaimTabArguments } from '../../src/main/lib/browser-use/prepare-arguments.ts'
import { AgentTabsRendererService } from '../../src/renderer/features/tabs/agent-tabs/agent-tabs-renderer-service.ts'
import { AgentTabsOwnershipStore } from '../../src/renderer/features/tabs/agent-tabs/agent-tabs-ownership-store.ts'
import { claimableTabSnapshots } from '../../src/renderer/features/tabs/agent-tabs/agent-tabs-snapshots.ts'
import {
  parseTabId,
  snapshotTab,
} from '../../src/renderer/features/tabs/agent-tabs/agent-tabs-snapshots.ts'
import type { BrowserTab } from '../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts'

const repoRoot = join(import.meta.dirname, '../../..')

async function source(path: string): Promise<string> {
  return readFile(join(repoRoot, path), 'utf8')
}

async function sourceOperationsAggregate(): Promise<string> {
  const root = join(repoRoot, 'radius/src/main/features/browser-harness/operations')
  const files = await readdir(root, { withFileTypes: true })
  const sources = await Promise.all(
    files
      .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
      .map((entry) => readFile(join(root, entry.name), 'utf8')),
  )
  return sources.join('\n')
}

test('agent tabs use a typed main-to-renderer command and reply contract', () => {
  assert.equal(AGENT_TABS_COMMAND_CHANNEL, 'browser-shell:agent-tabs:command')
  assert.equal(AGENT_TABS_ERROR_UNAVAILABLE, 'agent-tabs/unavailable')
  assert.equal(
    agentTabsReplyChannel('request-1'),
    'browser-shell:agent-tabs:reply:request-1',
  )
})

test('agent tab ids accept the public Radius CLI tab format', () => {
  assert.equal(parseTabId('tab_42'), 42)
  assert.equal(parseTabId('wc:42'), 42)
  assert.equal(parseTabId('42'), 42)
})

test('a tab snapshot publishes one id and no WebContents id of its own', () => {
  const tab = {
    tabId: 1289607531,
    browserTabId: 1289607531,
    browserWindowId: 1289607001,
    title: 'Linear',
    url: 'https://linear.app/acme',
    active: false,
  } as BrowserTab

  const snapshot = snapshotTab(tab, 'pinned-project', null)
  assert.deepEqual(snapshot.identity, {
    tabId: '1289607531',
    browserTabId: '1289607531',
    browserWindowId: '1289607001',
    targetId: null,
    targetWebContentsId: null,
  })
  assert.equal('webContentsId' in snapshot, false)
  assert.equal('rendererWebContentsId' in snapshot.identity, false)
})

test('restored X and Reddit tabs retain favicons', () => {
  const x = snapshotTab(fakeBrowserTab({
    tabId: 25,
    browserTabId: 25,
    title: 'Home / X',
    url: 'https://x.com/home',
    favicons: ['https://abs.twimg.com/favicons/twitter.3.ico'],
  }), null, null)
  const reddit = snapshotTab(fakeBrowserTab({
    tabId: 32,
    browserTabId: 32,
    title: 'programming - Reddit',
    url: 'https://www.reddit.com/r/programming/',
    favicons: ['https://www.redditstatic.com/shreddit/assets/favicon/64x64.png'],
  }), null, null)

  assert.deepEqual({
    tabId: x.tabId,
    browserTabId: x.browserTabId,
    favicon: x.favicon,
  }, {
    tabId: '25',
    browserTabId: '25',
    favicon: 'https://abs.twimg.com/favicons/twitter.3.ico',
  })
  assert.equal(reddit.favicon, 'https://www.redditstatic.com/shreddit/assets/favicon/64x64.png')
})

test('agent tabs unavailable detection prefers the typed error sentinel', async () => {
  const shared = await source('radius/src/main/features/browser-harness/operations/shared.ts')
  const controller = await source('radius/src/main/features/browser-harness/agent-tabs/agent-tabs-controller.ts')
  const contract = await source('radius/src/shared/tabs/agent-tabs.ts')

  assert.match(contract, /AGENT_TABS_ERROR_UNAVAILABLE = 'agent-tabs\/unavailable'/)
  assert.match(contract, /code\?: AgentTabsErrorCode/)
  assert.match(shared, /response\.code === AGENT_TABS_ERROR_UNAVAILABLE/)
  assert.match(controller, /AGENT_TABS_ERROR_UNAVAILABLE/)
})

test('claimed tab indicator ids include all agent-controlled tabs', () => {
  const store = new AgentTabsOwnershipStore()

  store.set(10, { ownership: 'owned' })
  store.set(20, { ownership: 'borrowed' })

  assert.deepEqual([...store.ownedTabIds()], [10])
  assert.deepEqual([...store.claimedTabIds()], [10, 20])
})

test('workspace closure prunes native-absent agent claims in one publication', () => {
  const store = new AgentTabsOwnershipStore()
  store.set(10, { ownership: 'owned' })
  store.set(20, { ownership: 'borrowed' })
  store.set(30, { ownership: 'owned' })
  let publications = 0
  const unsubscribe = store.subscribe(() => { publications += 1 })
  store.prune(new Set([30]))
  assert.deepEqual([...store.claimedTabIds()], [30])
  assert.equal(publications, 1)
  store.prune(new Set([30]))
  assert.equal(publications, 1)
  unsubscribe()
})

test('owner-scoped stale state cannot clear another active agent owner', () => {
  const store = new AgentTabsOwnershipStore()

  store.set(10, { ownership: 'owned' }, 'owner-a')
  store.set(10, { ownership: 'borrowed' }, 'owner-b')
  store.setOwnerControlState('owner-a', 'stale')

  assert.deepEqual([...store.claimedTabIds()], [10])
  assert.deepEqual([...store.ownedTabIds()], [10])
  assert.equal(store.get(10, 'owner-a')?.controlState, 'stale')
  assert.equal(store.get(10, 'owner-b')?.controlState, 'active')

  store.setOwnerControlState('owner-b', 'stale')
  assert.deepEqual([...store.claimedTabIds()], [])
  assert.deepEqual([...store.ownedTabIds()], [10])
})

test('owner release and popup inheritance preserve unrelated ownership records', () => {
  const store = new AgentTabsOwnershipStore()

  store.set(10, { ownership: 'owned' }, 'owner-a')
  store.set(10, { ownership: 'borrowed' }, 'owner-b')
  store.copyOwners(10, 20)
  store.deleteOwner('owner-a')

  assert.equal(store.get(10, 'owner-a'), undefined)
  assert.equal(store.get(20, 'owner-a'), undefined)
  assert.equal(store.get(10, 'owner-b')?.ownership, 'borrowed')
  assert.equal(store.get(20, 'owner-b')?.ownership, 'borrowed')
  assert.deepEqual([...store.claimedTabIds()], [10, 20])
})

test('turn registry cleanup leaves browser target lifetime to the session layer', async () => {
  const turnRegistry = await source('radius/src/main/features/browser-harness/rpc/browser-harness-turn-registry.ts')
  const sessionRegistry = await source('radius/src/main/features/browser-harness/session/session-registry.ts')
  const chatTurnService = await source('radius/src/main/lib/chat/chat-turn-service.ts')

  // The turn registry is authorization-only. Owned target lifetime stays on
  // the session registry, while claimed borrowed user tabs are released by
  // chat turn cleanup so their claimed-tab chrome cannot linger.
  assert.doesNotMatch(turnRegistry, /clearBrowserHarnessTargetCacheForTurn/)
  assert.match(sessionRegistry, /disposeByConversation/)
  assert.match(sessionRegistry, /SESSION_IDLE_TTL_MS/)
  assert.match(sessionRegistry, /sweepIdle/)
  assert.match(chatTurnService, /releaseAgentControlledTabsAtTurnEnd\(active\)/)
})

test('agent tabs controller routes through the browser harness turn registry', async () => {
  const controller = await source('radius/src/main/features/browser-harness/agent-tabs/agent-tabs-controller.ts')
  const factory = await source('radius/src/main/features/browser-harness/session/wiring.ts')
  const registry = await source('radius/src/main/features/browser-harness/rpc/browser-harness-turn-registry.ts')
  const operations = await sourceOperationsAggregate()
  const runtime = await source('radius/src/main/features/browser-harness/user-runtime/facades/browser.ts')

  assert.match(controller, /getBrowserHarnessTurn\(lease\)/)
  assert.match(controller, /AGENT_TABS_COMMAND_CHANNEL/)
  assert.match(controller, /agentTabsReplyChannel\(requestId\)/)
  assert.match(controller, /kind: 'resolve'/)
  assert.match(controller, /kind: 'commitClaim'/)
  assert.doesNotMatch(controller, /kind: 'focus'/)
  assert.doesNotMatch(runtime, /focus:\s*async/)
  // The controller is a UI transport only — target identity lives on the
  // session, and the WebContents is resolved from authoritative fork identity
  // in the session page factory, never inferred via registry diffing.
  assert.doesNotMatch(controller, /browserTabRegistry/)
  assert.doesNotMatch(controller, /rememberAgentSelectedTargetWebContents/)
  assert.match(controller, /sendTo\(webContents: WebContents/)
  assert.match(controller, /rendererHostsByOwner/)
  assert.match(controller, /controlStateByOwner/)
  assert.match(controller, /pendingMutationsByOwner/)
  assert.match(controller, /state === 'revoked'/)
  assert.match(controller, /sendTo\(webContents, \{ kind: 'setControlState', state, ownerId \}\)/)
  assert.match(controller, /sendTo\(webContents, \{ kind: 'releaseOwner', ownerId \}\)/)
  assert.match(controller, /openOwnedTab/)
  assert.match(factory, /\.getBrowserTab\?\.\(browserTabId\)/)
  assert.match(factory, /resolveOwnedPageWebContents/)
  assert.match(registry, /registerBrowserHarnessTurn/)
  assert.match(registry, /getBrowserHarnessTurn/)
  assert.match(operations, /agentTabsController\.claim/)
  assert.match(operations, /agentTabsController\.list/)
  assert.match(runtime, /open: async \(input: Omit<AgentTabsOpenCommand/)
  assert.match(runtime, /claim: async \(input: Omit<AgentTabsClaimCommand/)
  assert.match(runtime, /release: async \(input: Omit<AgentTabsReleaseCommand/)
})

test('browser_claim_tab may start from a chat context while claiming a browser tab', async () => {
  const claimTab = await source('radius/src/main/features/browser-harness/operations/claim-tab.ts')
  const sessionTabs = await source('radius/src/main/features/browser-harness/operations/session-tabs.ts')
  const controller = await source('radius/src/main/features/browser-harness/agent-tabs/agent-tabs-controller.ts')

  assert.match(claimTab, /agentTabsController\.claim\(context, \{ tabId, browserTabId, targetId, url \}\)/)
  assert.match(claimTab, /bindClaimedSnapshotToSession\(context, live\.tab\)/)
  // The renderer can commit the chat page itself when a renderer handle collides
  // with the chat tab's native id; the claim path must refuse it before binding.
  assert.match(claimTab, /isChatSurfaceUrl\(live\.tab\.url\)/)
  assert.match(claimTab, /cannot claim the chat page target/)
  assert.match(claimTab, /normalizeAgentTabSnapshot\(live\.tab\)/)
  assert.match(claimTab, /statePart\('browser_claim_tab observation', observe\(webContents, context\)\)/)
  // Claiming never asserts on the STARTING context (the chat page is a legal
  // starting point); the chat-surface guard applies to the claim TARGET, both
  // before renderer ownership is committed and after WebContents resolution.
  assert.doesNotMatch(claimTab, /assertBrowserHarnessTargetAllowed\(context\)/)
  assert.doesNotMatch(claimTab, /grouped the tab/)
  assert.match(controller, /isChatSurfaceUrl\(resolveResponse\.tab\.url\)/)
  assert.match(sessionTabs, /isChatSurfaceUrl\(wc\.getURL\(\)\)/)
  assert.match(claimTab, /isChatSurfaceUrl\(requested\.url\)/)
  assert.match(claimTab, /isChatSurfaceUrl\(resolved\.getURL\(\)\)/)
})

test('renderer agent tabs service resolves before marking borrowed tabs claimed', async () => {
  const bridge = await source('radius/src/renderer/features/tabs/agent-tabs/renderer-agent-tabs-bridge-service.ts')
  const service = await source('radius/src/renderer/features/tabs/agent-tabs/agent-tabs-renderer-service.ts')
  const snapshots = await source('radius/src/renderer/features/tabs/agent-tabs/agent-tabs-snapshots.ts')
  const store = await source('radius/src/renderer/features/tabs/agent-tabs/agent-tabs-ownership-store.ts')
  const groups = await source('radius/src/renderer/features/tabs/groups/tab-groups.ts')
  const runtime = await source('radius/src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const workspaceModel = await source('radius/src/renderer/features/tabs/workspace/tab-workspace-model.ts')
  const sidebarGroupDrag = await source('radius/src/renderer/features/tabs/hooks/use-sidebar-group-drag-controller.ts')
  const tabsBar = await source('radius/src/renderer/features/tabs/components/tabs-bar.tsx')
  const sidebar = await source('radius/src/renderer/features/tabs/components/tabs-sidebar.tsx')
  const sidebarGroupHeader = await source('radius/src/renderer/features/tabs/components/tabs-sidebar-group-header-row.tsx')
  const sidebarTab = await source('radius/src/renderer/features/tabs/components/tabs-sidebar-ungrouped-tab-row.tsx')
  const sidebarPinned = await source('radius/src/renderer/features/tabs/components/tabs-sidebar-pinned-section.tsx')
  const css = await source('radius/src/renderer/shared/styles/browser-shell.css')

  assert.match(bridge, /AgentTabsRendererService/)
  assert.match(bridge, /agentTabsOwnershipStore/)
  assert.match(bridge, /this\.commands\.subscribe/)
  assert.match(bridge, /runtime\.subscribePopupOpened/)
  assert.doesNotMatch(bridge, /React\./)
  assert.match(service, /case 'resolve'/)
  assert.match(service, /case 'claim'/)
  assert.match(service, /case 'commitClaim'/)
  assert.match(service, /current\.materializeTab\(tab\.tabId\)/)
  assert.match(service, /claim must be resolved and committed by the main-process Agent Tabs service/)
  assert.doesNotMatch(service, /case 'commitClaim':\s*case 'claim':/)
  assert.match(service, /rawBrowserTabId/)
  assert.match(service, /current\.createTab\(command\.url, activate\)/)
  assert.match(snapshots, /DEFAULT_AGENT_TASK_GROUP_NAME = 'Agent Task'/)
  assert.match(snapshots, /findAgentTaskGroup/)
  assert.match(snapshots, /targetId: null/)
  assert.match(store, /ownership: AgentTabOwnership/)
  assert.match(store, /groupTitle\?: string/)
  assert.match(store, /claimedTabIds\(\): Set<number>/)
  assert.match(service, /ownership: 'owned'/)
  assert.match(service, /ownership: 'borrowed'/)
  assert.doesNotMatch(service, /case 'focus'/)
  assert.match(service, /case 'open'[\s\S]*?ensureAgentTaskGroup\(tab, command\.groupTitle\)/)
  assert.doesNotMatch(service, /setTabGroupPinned/)
  assert.doesNotMatch(service, /pinned: true/)
  assert.match(service, /command\.closeOwned/)
  assert.match(bridge, /subscribePopupOpened/)
  assert.match(groups, /kind\?: 'user' \| 'project-chat' \| 'agent'/)
  assert.match(runtime, /const model = workspaceModelRef\.current[\s\S]*?model\.createGroup\(tabId, options\)/)
  assert.match(workspaceModel, /type:\s*'groupTabs'[\s\S]*tabs:\s*groupTabIds/)
  assert.match(workspaceModel, /collapsed: options\?\.collapsed/)
  assert.match(workspaceModel, /metadata: nativeMetadataForGroup/)
  assert.match(sidebarGroupDrag, /group\.kind !== 'agent'/)
  assert.match(sidebar, /agentClaimedGroupIds/)
  assert.match(sidebarGroupHeader, /state\.agentClaimedGroupIds\.has\(item\.group\.id\)/)
  assert.match(sidebarGroupHeader, /data-agent-claimed=/)
  assert.match(tabsBar, /agentClaimedGroupIds/)
  assert.match(tabsBar, /data-agent-claimed=/)
  assert.match(sidebarTab, /data-agent-claimed=/)
  assert.match(sidebarPinned, /data-agent-claimed=/)
  assert.doesNotMatch(css, /data-agent-claimed='true'/)
  assert.doesNotMatch(css, /agent-tab-claimed-glow-pulse/)
})

test('renderer agent tabs service keeps renderer tabId separate from native browserTabId', async () => {
  const tabs = [
    fakeBrowserTab({
      tabId: 1,
      webContentsId: 1,
      browserTabId: 2,
      title: 'New Tab',
      url: 'radius://newtab/',
      active: false,
    }),
    fakeBrowserTab({
      tabId: 2,
      webContentsId: 2,
      browserTabId: 3,
      title: 'Trending topics on Tumblr',
      url: 'https://www.tumblr.com/',
      active: true,
    }),
  ]
  const groupedTabIds: number[] = []
  const runtime = {
    browser: { tabs },
    tabGroups: [],
    createTab: async () => null,
    closeTab: async () => {},
    switchTab: async () => {},
    getWebContentsById: () => null,
    materializeTab: async (tabId: number) => ({
      id: tabId,
      url: tabs.find((tab) => tab.tabId === tabId)?.url ?? '',
      title: tabs.find((tab) => tab.tabId === tabId)?.title ?? '',
      browserTabId: tabs.find((tab) => tab.tabId === tabId)?.browserTabId ?? tabId,
      browserWindowId: 1,
      loading: false,
      canGoBack: false,
      canGoForward: false,
    }),
    createGroupWithTab: (tabId: number) => {
      groupedTabIds.push(tabId)
      return 'native-1'
    },
    addTabToGroup: (tabId: number) => {
      groupedTabIds.push(tabId)
    },
    setTabGroupPinned: () => {},
    setTabPinned: () => {},
    subscribePopupOpened: () => () => {},
  }
  const service = new AgentTabsRendererService(
    () => runtime as never,
    new AgentTabsOwnershipStore(),
  )

  const resolvedByTabId = await service.handleCommand({
    kind: 'resolve',
    requestId: 'resolve-tab-id',
    tabId: '2',
  } as never)
  const resolvedByBrowserTabId = await service.handleCommand({
    kind: 'resolve',
    requestId: 'resolve-browser-tab-id',
    browserTabId: '3',
  } as never)
  const committed = await service.handleCommand({
    kind: 'commitClaim',
    requestId: 'commit-claim',
    tabId: '2',
    browserTabId: '3',
    resolvedTargetId: 'wc:3',
    resolvedTargetWebContentsId: 3,
  } as never)

  assert.equal(resolvedByTabId.ok ? resolvedByTabId.tab?.tabId : null, '2')
  assert.equal(resolvedByTabId.ok ? resolvedByTabId.tab?.browserTabId : null, '3')
  assert.equal(resolvedByBrowserTabId.ok ? resolvedByBrowserTabId.tab?.tabId : null, '2')
  assert.equal(committed.ok ? committed.tab?.title : null, 'Trending topics on Tumblr')
  assert.equal(committed.ok ? committed.tab?.ownership : null, 'borrowed')
  assert.deepEqual(groupedTabIds, [])
})

test('renderer claim materializes a cold background tab without focusing it', async () => {
  const tabs = [
    fakeBrowserTab({
      tabId: 11,
      webContentsId: 11,
      browserTabId: 11,
      title: 'Linear',
      url: 'https://linear.app/',
      active: false,
      materialized: false,
      discarded: true,
    }),
  ]
  const materializedIds: number[] = []
  const frozenStates: boolean[] = []
  const focusedIds: number[] = []
  const runtime = {
    browser: { tabs },
    tabGroups: [],
    createTab: async () => null,
    closeTab: async () => {},
    switchTab: async (tabId: number) => { focusedIds.push(tabId) },
    getWebContentsById: () => null,
    materializeTab: async (tabId: number) => {
      materializedIds.push(tabId)
      return {
        id: 44,
        url: 'https://linear.app/',
        title: 'Linear',
        // Restored handles can expose stale properties until the fork-native
        // identity getter refreshes them.
        browserTabId: 44,
        browserWindowId: 9,
        getBrowserIdentity: () => ({ browserTabId: 11, browserWindowId: 1 }),
        frozen: true,
        setFrozen: (frozen: boolean) => {
          frozenStates.push(frozen)
          return true
        },
        loading: false,
        canGoBack: false,
        canGoForward: false,
      }
    },
    createGroupWithTab: () => null,
    addTabToGroup: () => {},
    setTabPinned: () => {},
    subscribePopupOpened: () => () => {},
  }
  const service = new AgentTabsRendererService(
    () => runtime as never,
    new AgentTabsOwnershipStore(),
  )

  const committed = await service.handleCommand({
    kind: 'commitClaim',
    requestId: 'commit-cold-background',
    tabId: '11',
  } as never)

  assert.equal(committed.ok, true)
  assert.equal(committed.ok ? committed.tab?.identity.tabId : null, '11')
  assert.equal(committed.ok ? committed.tab?.identity.browserTabId : null, '11')
  assert.equal(committed.ok ? committed.tab?.identity.browserWindowId : null, '1')
  assert.equal(committed.ok ? committed.tab?.active : null, false)
  assert.deepEqual(materializedIds, [11])
  assert.deepEqual(frozenStates, [false])
  assert.deepEqual(focusedIds, [])
})

test('renderer agent tabs open resolves createTab ids only in the renderer namespace', async () => {
  const groupedTabIds: number[] = []
  const createdGroupOptions: Array<{
    name?: string
    kind?: string
    managed?: boolean
    collapsed?: boolean
    pinned?: boolean
  }> = []
  const tabs = [
    fakeBrowserTab({
      tabId: 20,
      webContentsId: 20,
      browserTabId: 6,
      title: 'New Chat',
      url: 'radius://chat/?id=chat%3Afullscreen',
      active: true,
    }),
  ]
  const openedHandle = {
    id: 6,
    url: 'https://www.dmv.ca.gov/portal/appointments/',
    title: 'Schedule an Appointment - California DMV- California DMV',
    browserTabId: 7,
    browserWindowId: 1,
    loading: false,
    canGoBack: false,
    canGoForward: false,
  }
  let createActivate: boolean | null = null
  const runtime = {
    browser: { tabs },
    tabGroups: [],
    createTab: async (_url?: string, activate?: boolean) => {
      createActivate = activate ?? null
      return openedHandle.id
    },
    closeTab: async () => {},
    switchTab: async () => {},
    getWebContentsById: (tabId: number | null | undefined) => (
      tabId === openedHandle.id ? openedHandle : null
    ),
    createGroupWithTab: (tabId: number, options?: {
      name?: string
      kind?: string
      managed?: boolean
      collapsed?: boolean
      pinned?: boolean
    }) => {
      groupedTabIds.push(tabId)
      createdGroupOptions.push(options ?? {})
      return 'native-1'
    },
    addTabToGroup: (tabId: number) => {
      groupedTabIds.push(tabId)
    },
    setTabGroupPinned: () => {},
    setTabPinned: () => {},
    subscribePopupOpened: () => () => {},
  }
  const service = new AgentTabsRendererService(
    () => runtime as never,
    new AgentTabsOwnershipStore(),
  )

  const opened = await service.handleCommand({
    kind: 'open',
    requestId: 'open-background',
    url: 'https://www.dmv.ca.gov/portal/appointments/',
    background: true,
    groupTitle: 'DMV appointment booking',
  } as never)

  assert.equal(createActivate, false)
  assert.equal(opened.ok ? opened.tab?.title : null, 'Schedule an Appointment - California DMV- California DMV')
  assert.equal(opened.ok ? opened.tab?.tabId : null, '6')
  assert.equal(opened.ok ? opened.tab?.browserTabId : null, '7')
  assert.equal(opened.ok ? opened.tab?.active : null, false)
  assert.equal(opened.ok ? opened.tab?.ownership : null, 'owned')
  assert.deepEqual(groupedTabIds, [6])
  assert.deepEqual(createdGroupOptions, [{
    name: 'DMV appointment booking',
    kind: 'agent',
    managed: true,
    collapsed: true,
  }])
})

test('renderer agent tabs open creates non-pinned task groups instead of reusing Agent Tabs', async () => {
  const tabs = [
    fakeBrowserTab({
      tabId: 1,
      webContentsId: 1,
      browserTabId: 1,
      title: 'Existing Agent Tab',
      url: 'https://old-agent.example/',
      active: false,
    }),
  ]
  const openedHandle = {
    id: 8,
    url: 'https://example.com/research',
    title: 'Research',
    browserTabId: 9,
    browserWindowId: 1,
    loading: false,
    canGoBack: false,
    canGoForward: false,
  }
  let tabGroups: Array<{
    id: string
    name: string
    kind?: 'user' | 'project-chat' | 'agent'
    managed?: boolean
    pinned?: boolean
    tabIds: number[]
    collapsed: boolean
    createdAt: number
  }> = [{
    id: 'old-agent-tabs',
    name: 'Agent Tabs',
    kind: 'agent' as const,
    managed: true,
    pinned: true,
    tabIds: [1],
    collapsed: true,
    createdAt: 1,
  }]
  const calls: Array<{ kind: string; tabId: number; groupId?: string; options?: unknown }> = []
  const runtime = {
    browser: { tabs },
    get tabGroups() {
      return tabGroups
    },
    createTab: async () => openedHandle.id,
    closeTab: async () => {},
    switchTab: async () => {},
    getWebContentsById: (tabId: number | null | undefined) => (
      tabId === openedHandle.id ? openedHandle : null
    ),
    createGroupWithTab: (tabId: number, options?: {
      name?: string
      kind?: 'user' | 'project-chat' | 'agent'
      managed?: boolean
      collapsed?: boolean
      pinned?: boolean
    }) => {
      calls.push({ kind: 'createGroupWithTab', tabId, options })
      tabGroups = [
        ...tabGroups,
        {
          id: 'created-task',
          name: options?.name ?? 'Group',
          kind: options?.kind,
          managed: options?.managed,
          pinned: options?.pinned,
          tabIds: [tabId],
          collapsed: options?.collapsed ?? false,
          createdAt: 2,
        },
      ]
      return 'created-task'
    },
    addTabToGroup: (tabId: number, groupId: string) => {
      calls.push({ kind: 'addTabToGroup', tabId, groupId })
    },
    setTabPinned: () => {},
    subscribePopupOpened: () => () => {},
  }
  const service = new AgentTabsRendererService(
    () => runtime as never,
    new AgentTabsOwnershipStore(),
  )

  const opened = await service.handleCommand({
    kind: 'open',
    requestId: 'open-task',
    url: 'https://example.com/research',
    background: true,
    groupTitle: 'Example research',
  } as never)

  assert.equal(opened.ok ? opened.tab?.groupId : null, 'created-task')
  assert.deepEqual(calls, [{
    kind: 'createGroupWithTab',
    tabId: 8,
    options: {
      name: 'Example research',
      kind: 'agent',
      managed: true,
      collapsed: true,
    },
  }])
})

test('renderer agent tabs list omits chat conversation surfaces and a background newtab, and keeps web tabs', async () => {
  const tabs = [
    fakeBrowserTab({
      tabId: 1,
      webContentsId: 1,
      browserTabId: 1,
      title: 'New Chat',
      url: 'radius://chat/?id=chat%3Ae063a1be',
      active: true,
    }),
    fakeBrowserTab({
      tabId: 2,
      webContentsId: 2,
      browserTabId: 2,
      title: 'New Tab',
      url: 'radius://chat/',
      active: false,
    }),
    fakeBrowserTab({
      tabId: 3,
      webContentsId: 3,
      browserTabId: 3,
      title: 'Example Domain',
      url: 'https://example.com/',
      favicons: ['https://example.com/favicon.ico'],
      active: false,
    }),
  ]
  const runtime = {
    browser: { tabs },
    tabGroups: [],
    createTab: async () => null,
    closeTab: async () => {},
    switchTab: async () => {},
    getWebContentsById: () => null,
    createGroupWithTab: () => 'native-1',
    addTabToGroup: () => {},
    setTabGroupPinned: () => {},
    setTabPinned: () => {},
    subscribePopupOpened: () => () => {},
  }
  const service = new AgentTabsRendererService(
    () => runtime as never,
    new AgentTabsOwnershipStore(),
  )

  const listed = await service.handleCommand({ kind: 'list', requestId: 'list-1' } as never)

  assert.equal(listed.ok, true)
  const urls = listed.ok ? (listed.tabs ?? []).map((tab) => tab.url) : []
  assert.deepEqual(urls, ['https://example.com/'])
  const example = listed.ok ? listed.tabs?.find((tab) => tab.url === 'https://example.com/') : undefined
  assert.equal(example?.favicon, 'https://example.com/favicon.ico')

  // The newtab stays listed when it is the tab in front, or when the agent opened it.
  tabs[0] = fakeBrowserTab({ ...tabs[0], active: false })
  tabs[1] = fakeBrowserTab({ ...tabs[1], active: true })
  const inFront = await service.handleCommand({ kind: 'list', requestId: 'list-2' } as never)
  assert.deepEqual(inFront.ok ? (inFront.tabs ?? []).map((tab) => tab.url) : [], ['radius://chat/', 'https://example.com/'])
})

test('a background newtab the agent opened stays in the claimable list', () => {
  const tabs = [
    fakeBrowserTab({ tabId: 2, webContentsId: 2, browserTabId: 2, title: 'New Tab', url: 'radius://chat/', active: false }),
    fakeBrowserTab({ tabId: 3, webContentsId: 3, browserTabId: 3, title: 'New Tab', url: 'radius://chat/', active: false }),
  ]
  const listed = claimableTabSnapshots(
    tabs,
    [],
    (tabId) => (tabId === 3 ? { owner: 'agent' } as never : null),
    () => false,
    (url) => url === 'radius://chat/',
  )
  assert.deepEqual(listed.map((tab) => tab.tabId), ['3'])
})

type FakeRuntimeCall = { kind: string; tabId?: number; groupId?: string | null; options?: unknown }

/**
 * Group-accurate fake runtime: createGroupWithTab and addTabToGroup move the
 * tab between groups and prune emptied groups, matching the renderer model.
 */
function makeGroupTrackingRuntime(tabs: BrowserTab[], initialGroups: Array<{
  id: string
  name: string
  tabIds: number[]
  collapsed: boolean
  createdAt: number
  kind?: 'user' | 'project-chat' | 'agent'
  managed?: boolean
  pinned?: boolean
}>) {
  let tabGroups = initialGroups
  let createdCount = 0
  const calls: FakeRuntimeCall[] = []
  const withoutTab = (tabId: number) => tabGroups
    .map((group) => ({ ...group, tabIds: group.tabIds.filter((id) => id !== tabId) }))
    .filter((group) => group.tabIds.length > 0)
  const runtime = {
    browser: { tabs },
    get tabGroups() {
      return tabGroups
    },
    createTab: async () => null,
    closeTab: async () => {},
    switchTab: async () => {},
    getWebContentsById: () => null,
    materializeTab: async (tabId: number) => {
      const tab = tabs.find((candidate) => candidate.tabId === tabId)
      if (!tab) return null
      return {
        id: tab.webContentsId,
        url: tab.url,
        title: tab.title,
        browserTabId: tab.browserTabId,
        browserWindowId: tab.browserWindowId,
        loading: tab.loading,
        canGoBack: tab.canGoBack,
        canGoForward: tab.canGoForward,
      }
    },
    createGroupWithTab: (tabId: number, options?: {
      name?: string
      kind?: 'user' | 'project-chat' | 'agent'
      managed?: boolean
      collapsed?: boolean
      pinned?: boolean
    }) => {
      const id = `created-${++createdCount}`
      calls.push({ kind: 'createGroupWithTab', tabId, options })
      tabGroups = [
        ...withoutTab(tabId),
        {
          id,
          name: options?.name ?? 'Group',
          tabIds: [tabId],
          collapsed: options?.collapsed ?? false,
          createdAt: 1,
          kind: options?.kind,
          managed: options?.managed,
          pinned: options?.pinned,
        },
      ]
      return id
    },
    addTabToGroup: (tabId: number, groupId: string) => {
      calls.push({ kind: 'addTabToGroup', tabId, groupId })
      tabGroups = withoutTab(tabId).map((group) => (
        group.id === groupId ? { ...group, tabIds: [...group.tabIds, tabId] } : group
      ))
    },
    setTabGroupPinned: () => {},
    setTabPinned: () => {},
    subscribePopupOpened: () => () => {},
  }
  return { runtime, calls }
}

test('claiming a grouped user tab leaves native group membership intact', async () => {
  const claimed = fakeBrowserTab({ tabId: 4, webContentsId: 4, browserTabId: 9, title: 'Docs', url: 'https://docs.example/' })
  const sibling = fakeBrowserTab({ tabId: 5, webContentsId: 5, browserTabId: 10, title: 'More docs', url: 'https://docs.example/more' })
  const { runtime, calls } = makeGroupTrackingRuntime([claimed, sibling], [
    { id: 'user-group', name: 'User Group', tabIds: [4, 5], collapsed: false, createdAt: 1 },
  ])
  const service = new AgentTabsRendererService(() => runtime as never, new AgentTabsOwnershipStore())

  const committed = await service.handleCommand({ kind: 'commitClaim', requestId: 'claim-1', tabId: '4' } as never)
  const released = await service.handleCommand({ kind: 'release', requestId: 'release-1', tabId: '4' } as never)

  assert.equal(committed.ok, true)
  assert.equal(committed.ok ? committed.tab?.ownership : null, 'borrowed')
  assert.equal(committed.ok ? committed.tab?.groupId : null, 'user-group')
  assert.equal(released.ok, true)
  assert.equal(released.ok ? released.tab?.groupId : null, 'user-group')
  assert.deepEqual(runtime.tabGroups, [
    { id: 'user-group', name: 'User Group', tabIds: [4, 5], collapsed: false, createdAt: 1 },
  ])
  assert.deepEqual(calls, [])
})

test('popup tabs from borrowed claims stay in place with borrowed ownership', async () => {
  const claimed = fakeBrowserTab({ tabId: 4, webContentsId: 4, browserTabId: 9, title: 'Docs', url: 'https://docs.example/' })
  const popup = fakeBrowserTab({ tabId: 6, webContentsId: 6, browserTabId: 11, title: 'Popup', url: 'https://docs.example/popup' })
  const { runtime, calls } = makeGroupTrackingRuntime([claimed, popup], [])
  const service = new AgentTabsRendererService(() => runtime as never, new AgentTabsOwnershipStore())

  await service.handleCommand({ kind: 'commitClaim', requestId: 'claim-1', tabId: '4' } as never)
  service.handlePopupOpened({
    sourceTabId: 4,
    tabId: 6,
    url: 'https://docs.example/popup',
    disposition: 'new_foreground_tab',
  })
  const listed = await service.handleCommand({ kind: 'list', requestId: 'list-1' } as never)
  const popupSnapshot = listed.ok ? listed.tabs?.find((tab) => tab.tabId === '6') : undefined

  assert.equal(popupSnapshot?.ownership, 'borrowed')
  assert.equal(popupSnapshot?.groupId, null)
  assert.deepEqual(runtime.tabGroups, [])
  assert.deepEqual(calls, [])
})

test('claiming the only tab in a group does not prune or rebuild that group', async () => {
  const claimed = fakeBrowserTab({ tabId: 4, webContentsId: 4, browserTabId: 9, title: 'Docs', url: 'https://docs.example/' })
  const { runtime, calls } = makeGroupTrackingRuntime([claimed], [
    { id: 'user-group', name: 'PR181 User Group', tabIds: [4], collapsed: false, createdAt: 1 },
  ])
  const service = new AgentTabsRendererService(() => runtime as never, new AgentTabsOwnershipStore())

  const committed = await service.handleCommand({ kind: 'commitClaim', requestId: 'claim-1', tabId: '4' } as never)
  assert.equal(committed.ok ? committed.tab?.groupId : null, 'user-group')
  assert.equal(runtime.tabGroups.some((group) => group.id === 'user-group'), true)

  const released = await service.handleCommand({ kind: 'release', requestId: 'release-1', tabId: '4' } as never)

  assert.equal(released.ok, true)
  assert.equal(released.ok ? released.tab?.groupId : null, 'user-group')
  assert.deepEqual(runtime.tabGroups, [
    { id: 'user-group', name: 'PR181 User Group', tabIds: [4], collapsed: false, createdAt: 1 },
  ])
  assert.deepEqual(calls, [])
})

test('release of a claimed ungrouped tab only clears ownership', async () => {
  const claimed = fakeBrowserTab({ tabId: 4, webContentsId: 4, browserTabId: 9, title: 'Docs', url: 'https://docs.example/' })
  const { runtime, calls } = makeGroupTrackingRuntime([claimed], [])
  const service = new AgentTabsRendererService(() => runtime as never, new AgentTabsOwnershipStore())

  await service.handleCommand({ kind: 'commitClaim', requestId: 'claim-1', tabId: '4' } as never)
  const released = await service.handleCommand({ kind: 'release', requestId: 'release-1', tabId: '4' } as never)

  assert.equal(released.ok, true)
  assert.equal(released.ok ? released.tab?.groupId : null, null)
  assert.deepEqual(calls, [])
})

test('browser_claim_tab accepts browserTabId and numeric tab ids from tools', () => {
  assert.deepEqual(parseBrowserClaimTabInput({ tabId: 3 }), {
    tabId: '3',
    browserTabId: undefined,
    targetId: undefined,
    url: undefined,
  })
  assert.deepEqual(parseBrowserClaimTabInput({ browserTabId: 5 }), {
    tabId: undefined,
    browserTabId: '5',
    targetId: undefined,
    url: undefined,
  })
  assert.deepEqual(prepareBrowserClaimTabArguments({ browserTabId: 6, tabId: 3 }), {
    tabId: '3',
    browserTabId: '6',
  })
})

test('browser_claim_tab cannot report a grouped-tab target failure after mutating ownership', async () => {
  const controller = await source('radius/src/main/features/browser-harness/agent-tabs/agent-tabs-controller.ts')
  const claimTab = await source('radius/src/main/features/browser-harness/operations/claim-tab.ts')
  const resolveIndex = controller.indexOf("kind: 'resolve'")
  const guardIndex = controller.indexOf('isChatSurfaceUrl(resolveResponse.tab.url)')
  const commitIndex = controller.indexOf("kind: 'commitClaim'")

  // resolve → chat-surface guard → commitClaim: renderer ownership is only
  // mutated after the target is known to be claimable.
  assert.ok(resolveIndex >= 0)
  assert.ok(guardIndex > resolveIndex)
  assert.ok(commitIndex > guardIndex)
  assert.doesNotMatch(claimTab, /grouped the tab but could not resolve/)

  // WebContents resolution runs after commitClaim, so a binding failure must
  // roll the committed claim back (best-effort release) instead of leaving
  // durable claimed-tab chrome behind.
  const sessionTabs = await source('radius/src/main/features/browser-harness/operations/session-tabs.ts')
  assert.match(sessionTabs, /export async function bindClaimedSnapshotToSession/)
  assert.match(sessionTabs, /\.release\(context, \{ \.\.\.identity, closeOwned: false \}\)/)
  assert.match(claimTab, /bindClaimedSnapshotToSession\(context, live\.tab\)/)

  // bindSnapshotToSession captures the session BEFORE the async WebContents
  // resolution and re-checks disposal after it: a conversation disposed
  // mid-resolve must fail the bind (rolled back above), not mint a phantom
  // session that outlives its already-fired disposal IPC.
  const captureIndex = sessionTabs.indexOf('const session = browserSessions.for(context)')
  const resolveAwaitIndex = sessionTabs.indexOf('await resolveSnapshotWebContents')
  const disposedCheckIndex = sessionTabs.indexOf('session.isDisposed()')
  assert.ok(captureIndex >= 0)
  assert.ok(resolveAwaitIndex > captureIndex)
  assert.ok(disposedCheckIndex > resolveAwaitIndex)
})

function fakeBrowserTab(overrides: Partial<BrowserTab>) {
  return {
    tabId: 1,
    openerTabId: -1,
    webContentsId: 1,
    browserTabId: 1,
    browserOpenerTabId: -1,
    browserWindowId: 1,
    url: '',
    title: '',
    active: false,
    pinned: false,
    highlighted: false,
    groupId: -1,
    frozen: false,
    discarded: false,
    needsAttention: false,
    autoDiscardable: true,
    audible: false,
    muted: false,
    mediaCapture: {
      capturingAudio: false,
      capturingVideo: false,
      capturingTab: false,
      capturingWindow: false,
      capturingDisplay: false,
      beingMirrored: false,
      beingCaptured: false,
    },
    loading: false,
    loadProgress: 1,
    canGoBack: false,
    canGoForward: false,
    devToolsOpened: false,
    favicons: [],
    ...overrides,
  } as BrowserTab
}
