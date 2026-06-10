import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { WebContents } from 'electron'

import {
  AGENT_TABS_COMMAND_CHANNEL,
  AGENT_TABS_ERROR_UNAVAILABLE,
  agentTabsReplyChannel,
  type AgentTabSnapshot,
  type AgentTabsResponse,
} from '../../src/shared/tabs/agent-tabs.ts'
import {
  attachAgentTabsListControlTargets,
  attachAgentTabsControlTarget,
  resolveAgentTabsControlTarget,
  snapshotAgentTabsTargets,
} from '../../src/main/features/browser-harness/agent-tabs/agent-tabs-targets.ts'
import {
  BrowserTabRegistry,
  browserTabRegistry,
} from '../../src/main/features/browser-harness/agent-tabs/browser-tab-registry.ts'
import { parseBrowserClaimTabInput } from '../../src/main/features/browser-harness/operations/browser-harness-inputs.ts'
import { prepareBrowserClaimTabArguments } from '../../src/main/lib/pi/runtime-extension/tools/prepare-arguments.ts'
import { AgentTabsRendererService } from '../../src/renderer/features/tabs/agent-tabs/agent-tabs-renderer-service.ts'
import { AgentTabsOwnershipStore } from '../../src/renderer/features/tabs/agent-tabs/agent-tabs-ownership-store.ts'
import type { BrowserTab } from '../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts'

const repoRoot = join(import.meta.dirname, '../../..')

async function source(path: string): Promise<string> {
  return readFile(join(repoRoot, path), 'utf8')
}

async function sourceOperationsAggregate(): Promise<string> {
  const root = join(repoRoot, 'sol/src/main/features/browser-harness/operations')
  const files = await readdir(root, { withFileTypes: true })
  const sources = await Promise.all(
    files
      .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
      .map((entry) => readFile(join(root, entry.name), 'utf8')),
  )
  return sources.join('\n')
}

function fakeAgentTabSnapshot(
  snapshot: Omit<AgentTabSnapshot, 'identity' | 'control'>,
): AgentTabSnapshot {
  const targetWebContentsId = snapshot.targetWebContentsId ?? null
  const browserWindowId = snapshot.browserWindowId ?? null
  return {
    ...snapshot,
    browserWindowId,
    targetWebContentsId,
    identity: {
      tabId: snapshot.tabId,
      browserTabId: snapshot.browserTabId,
      browserWindowId,
      rendererWebContentsId: snapshot.webContentsId,
      targetId: snapshot.targetId,
      targetWebContentsId,
    },
    control: snapshot.targetId && targetWebContentsId !== null
      ? {
          status: 'ready',
          targetId: snapshot.targetId,
          targetWebContentsId,
        }
      : {
          status: 'unresolved',
          reason: 'pending',
        },
  }
}

test('agent tabs use a typed main-to-renderer command and reply contract', () => {
  assert.equal(AGENT_TABS_COMMAND_CHANNEL, 'browser-shell:agent-tabs:command')
  assert.equal(AGENT_TABS_ERROR_UNAVAILABLE, 'agent-tabs/unavailable')
  assert.equal(
    agentTabsReplyChannel('request-1'),
    'browser-shell:agent-tabs:reply:request-1',
  )
})

test('agent tabs unavailable detection prefers the typed error sentinel', async () => {
  const shared = await source('sol/src/main/features/browser-harness/operations/shared.ts')
  const controller = await source('sol/src/main/features/browser-harness/agent-tabs/agent-tabs-controller.ts')
  const contract = await source('sol/src/shared/tabs/agent-tabs.ts')

  assert.match(contract, /AGENT_TABS_ERROR_UNAVAILABLE = 'agent-tabs\/unavailable'/)
  assert.match(contract, /code\?: AgentTabsErrorCode/)
  assert.match(shared, /response\.code === AGENT_TABS_ERROR_UNAVAILABLE/)
  assert.match(controller, /AGENT_TABS_ERROR_UNAVAILABLE/)
})

test('browser harness target caches are pruned when a turn ends', async () => {
  const targets = await source('sol/src/main/features/browser-harness/targets/browser-harness-targets.ts')
  const turnRegistry = await source('sol/src/main/features/browser-harness/rpc/browser-harness-turn-registry.ts')

  assert.match(targets, /function cacheKeyMatchesTurn/)
  assert.match(targets, /export function clearBrowserHarnessTargetCacheForTurn/)
  assert.match(targets, /resolvedTargetByContext\.delete\(key\)/)
  assert.match(targets, /agentSelectedTargetByContext\.delete\(key\)/)
  assert.match(turnRegistry, /clearBrowserHarnessTargetCacheForTurn\(lease\.turnId\)/)
})

test('agent tabs controller routes through the browser harness turn registry', async () => {
  const controller = await source('sol/src/main/features/browser-harness/agent-tabs/agent-tabs-controller.ts')
  const factory = await source('sol/src/main/features/browser-harness/session/index.ts')
  const registry = await source('sol/src/main/features/browser-harness/rpc/browser-harness-turn-registry.ts')
  const operations = await sourceOperationsAggregate()
  const runtime = await source('sol/src/main/features/browser-harness/user-runtime/facades/browser.ts')

  assert.match(controller, /getBrowserHarnessTurn\(lease\)/)
  assert.match(controller, /AGENT_TABS_COMMAND_CHANNEL/)
  assert.match(controller, /agentTabsReplyChannel\(requestId\)/)
  assert.match(controller, /kind: 'resolve'/)
  assert.match(controller, /kind: 'commitClaim'/)
  // The controller is a UI transport only — target identity lives on the
  // session, and the WebContents is resolved from authoritative fork identity
  // in the session page factory, never inferred via registry diffing.
  assert.doesNotMatch(controller, /browserTabRegistry/)
  assert.doesNotMatch(controller, /rememberAgentSelectedTargetWebContents/)
  assert.match(controller, /sendTo\(webContents: WebContents/)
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
  const claimTab = await source('sol/src/main/features/browser-harness/operations/claim-tab.ts')
  const sessionTabs = await source('sol/src/main/features/browser-harness/operations/session-tabs.ts')
  const controller = await source('sol/src/main/features/browser-harness/agent-tabs/agent-tabs-controller.ts')

  assert.match(claimTab, /agentTabsController\.claim\(context, \{ tabId, browserTabId, targetId, url \}\)/)
  assert.match(claimTab, /bindSnapshotToSession\(context, live\.tab\)/)
  assert.match(claimTab, /normalizeAgentTabSnapshot\(live\.tab\)/)
  // Claiming never asserts on the STARTING context (the chat page is a legal
  // starting point); the chat-surface guard applies to the claim TARGET, both
  // before the renderer group move and after WebContents resolution.
  assert.doesNotMatch(claimTab, /assertBrowserHarnessTargetAllowed\(context\)/)
  assert.doesNotMatch(claimTab, /grouped the tab/)
  assert.match(controller, /isChatSurfaceUrl\(resolveResponse\.tab\.url\)/)
  assert.match(sessionTabs, /isChatSurfaceUrl\(wc\.getURL\(\)\)/)
  assert.match(claimTab, /isChatSurfaceUrl\(requested\.url\)/)
  assert.match(claimTab, /isChatSurfaceUrl\(resolved\.getURL\(\)\)/)
})

test('renderer agent tabs service resolves before committing borrowed tabs', async () => {
  const bridge = await source('sol/src/renderer/features/tabs/agent-tabs/use-agent-tabs-bridge.ts')
  const service = await source('sol/src/renderer/features/tabs/agent-tabs/agent-tabs-renderer-service.ts')
  const snapshots = await source('sol/src/renderer/features/tabs/agent-tabs/agent-tabs-snapshots.ts')
  const store = await source('sol/src/renderer/features/tabs/agent-tabs/agent-tabs-ownership-store.ts')
  const runtime = await source('sol/src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const groups = await source('sol/src/renderer/features/tabs/groups/tab-groups.ts')

  assert.match(bridge, /AgentTabsRendererService/)
  assert.match(bridge, /AgentTabsOwnershipStore/)
  assert.match(bridge, /const subscribePopupOpened = runtime\.subscribePopupOpened/)
  assert.match(bridge, /\}, \[subscribePopupOpened\]\)/)
  assert.doesNotMatch(bridge, /\}, \[runtime\]\)/)
  assert.match(service, /case 'resolve'/)
  assert.match(service, /case 'claim'/)
  assert.match(service, /case 'commitClaim'/)
  assert.match(service, /claim must be resolved and committed by the main-process Agent Tabs service/)
  assert.doesNotMatch(service, /case 'commitClaim':\s*case 'claim':/)
  assert.match(service, /rawBrowserTabId/)
  assert.match(service, /current\.createTab\(command\.url, activate\)/)
  assert.match(snapshots, /AGENT_TABS_GROUP_NAME = 'Agent Tabs'/)
  assert.match(snapshots, /targetId: null/)
  assert.match(store, /ownership: AgentTabOwnership/)
  assert.match(service, /ownership: 'owned'/)
  assert.match(service, /ownership: 'borrowed'/)
  assert.match(service, /previousMembership: currentMembership/)
  assert.match(service, /previousPinned: tab\.pinned/)
  assert.match(service, /current\.setTabGroupPinned\(existing\.id, true\)/)
  assert.match(service, /current\.setTabPinned\(tab\.tabId, false\)/)
  assert.match(service, /pinned: true/)
  assert.match(service, /current\.restoreTabGroupMembership/)
  assert.match(service, /command\.closeOwned/)
  assert.match(runtime, /subscribePopupOpened/)
  assert.match(groups, /kind\?: 'user' \| 'project-chat' \| 'agent'/)
})

test('renderer agent tabs service keeps renderer tabId separate from native browserTabId', async () => {
  const tabs = [
    fakeBrowserTab({
      tabId: 1,
      webContentsId: 1,
      browserTabId: 2,
      title: 'New Tab',
      url: 'browser-shell://newtab/',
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
    createGroupWithTab: (tabId: number) => {
      groupedTabIds.push(tabId)
      return 'native-1'
    },
    addTabToGroup: (tabId: number) => {
      groupedTabIds.push(tabId)
    },
    restoreTabGroupMembership: () => {},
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
  assert.deepEqual(groupedTabIds, [2])
})

test('renderer agent tabs open resolves createTab ids only in the renderer namespace', async () => {
  const groupedTabIds: number[] = []
  const tabs = [
    fakeBrowserTab({
      tabId: 20,
      webContentsId: 20,
      browserTabId: 6,
      title: 'New Chat',
      url: 'browser-shell://chat/?id=chat%3Afullscreen',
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
    createGroupWithTab: (tabId: number) => {
      groupedTabIds.push(tabId)
      return 'native-1'
    },
    addTabToGroup: (tabId: number) => {
      groupedTabIds.push(tabId)
    },
    restoreTabGroupMembership: () => {},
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
  } as never)

  assert.equal(createActivate, false)
  assert.equal(opened.ok ? opened.tab?.title : null, 'Schedule an Appointment - California DMV- California DMV')
  assert.equal(opened.ok ? opened.tab?.tabId : null, '6')
  assert.equal(opened.ok ? opened.tab?.browserTabId : null, '7')
  assert.equal(opened.ok ? opened.tab?.active : null, false)
  assert.equal(opened.ok ? opened.tab?.ownership : null, 'owned')
  assert.deepEqual(groupedTabIds, [6])
})

test('renderer agent tabs list omits chat conversation surfaces but keeps newtab and web tabs', async () => {
  const tabs = [
    fakeBrowserTab({
      tabId: 1,
      webContentsId: 1,
      browserTabId: 1,
      title: 'New Chat',
      url: 'browser-shell://chat/?id=chat%3Ae063a1be',
      active: true,
    }),
    fakeBrowserTab({
      tabId: 2,
      webContentsId: 2,
      browserTabId: 2,
      title: 'New Tab',
      url: 'browser-shell://chat/',
      active: false,
    }),
    fakeBrowserTab({
      tabId: 3,
      webContentsId: 3,
      browserTabId: 3,
      title: 'Example Domain',
      url: 'https://example.com/',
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
    restoreTabGroupMembership: () => {},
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
  assert.deepEqual(urls, ['browser-shell://chat/', 'https://example.com/'])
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
  const controller = await source('sol/src/main/features/browser-harness/agent-tabs/agent-tabs-controller.ts')
  const claimTab = await source('sol/src/main/features/browser-harness/operations/claim-tab.ts')
  const resolveIndex = controller.indexOf("kind: 'resolve'")
  const guardIndex = controller.indexOf('isChatSurfaceUrl(resolveResponse.tab.url)')
  const commitIndex = controller.indexOf("kind: 'commitClaim'")

  // resolve → chat-surface guard → commitClaim: the renderer's ownership and
  // group state are only mutated after the target is known to be claimable.
  assert.ok(resolveIndex >= 0)
  assert.ok(guardIndex > resolveIndex)
  assert.ok(commitIndex > guardIndex)
  assert.doesNotMatch(claimTab, /grouped the tab but could not resolve/)
})

test('agent tabs target resolver separates renderer tab ids from harness targets', () => {
  const beforeCandidate = fakeTarget(10, 'browser-shell://chat/?id=chat%3Aabc')
  const openedTarget = fakeTarget(11, '')
  const before = snapshotAgentTabsTargets([beforeCandidate])
  const response: AgentTabsResponse = {
    ok: true,
    requestId: 'request-1',
    tab: fakeAgentTabSnapshot({
      tabId: '10',
      browserTabId: '10',
      webContentsId: 10,
      targetId: null,
      targetWebContentsId: null,
      title: 'good brunch spots in SF - Google Search',
      url: 'https://www.google.com/search?q=good%20brunch%20spots%20in%20SF',
      active: false,
      agentSelected: false,
      ownership: 'owned',
      groupId: 'group-1',
    }),
  }

  const resolved = resolveAgentTabsControlTarget({
    payload: {
      kind: 'open',
      url: 'https://www.google.com/search?q=good%20brunch%20spots%20in%20SF',
      background: true,
    },
    response,
    before,
    after: [beforeCandidate, openedTarget],
  })
  assert.equal(resolved?.id, 11)

  const enriched = attachAgentTabsControlTarget(response, resolved, { agentSelected: true })
  assert.equal(enriched.ok, true)
  assert.equal(enriched.ok ? enriched.tab?.targetId : null, 'wc:11')
  assert.equal(enriched.ok ? enriched.tab?.targetWebContentsId : null, 11)
  assert.equal(enriched.ok ? enriched.tab?.webContentsId : null, 10)
  assert.equal(enriched.ok ? enriched.tab?.agentSelected : null, true)
})

test('agent tabs target resolver refuses renderer id matches when the URL points at chat', () => {
  const chatTarget = fakeTarget(10, 'browser-shell://chat/?id=chat%3Aabc')
  const googleTarget = fakeTarget(11, 'https://www.google.com/search?q=good%20brunch%20spots%20in%20SF')
  const before = snapshotAgentTabsTargets([chatTarget, googleTarget])
  const response: AgentTabsResponse = {
    ok: true,
    requestId: 'request-2',
    tab: fakeAgentTabSnapshot({
      tabId: '10',
      browserTabId: '10',
      webContentsId: 10,
      targetId: null,
      targetWebContentsId: null,
      title: 'good brunch spots in SF - Google Search',
      url: 'https://www.google.com/search?q=good%20brunch%20spots%20in%20SF',
      active: false,
      agentSelected: false,
      ownership: 'owned',
      groupId: 'group-1',
    }),
  }

  const resolved = resolveAgentTabsControlTarget({
    payload: { kind: 'claim', tabId: '10' },
    response,
    before,
    after: [chatTarget, googleTarget],
  })
  assert.equal(resolved?.id, 11)
})

test('agent tabs list annotates resolved targets and the selected agent tab', () => {
  const chatTarget = fakeTarget(10, 'browser-shell://chat/?id=chat%3Aabc')
  const googleTarget = fakeTarget(11, 'https://www.google.com/search?q=good%20brunch%20spots%20in%20SF')
  const docsTarget = fakeTarget(12, 'https://docs.example.test/')
  const response: AgentTabsResponse = {
    ok: true,
    requestId: 'request-3',
    tabs: [
      fakeAgentTabSnapshot({
        tabId: '10',
        browserTabId: '10',
        webContentsId: 10,
        targetId: null,
        targetWebContentsId: null,
        title: 'Chat',
        url: 'browser-shell://chat/?id=chat%3Aabc',
        active: true,
        agentSelected: false,
        ownership: null,
        groupId: null,
      }),
      fakeAgentTabSnapshot({
        tabId: '11',
        browserTabId: '11',
        webContentsId: 11,
        targetId: null,
        targetWebContentsId: null,
        title: 'Search',
        url: 'https://www.google.com/search?q=good%20brunch%20spots%20in%20SF',
        active: false,
        agentSelected: false,
        ownership: 'owned',
        groupId: 'group-1',
      }),
      fakeAgentTabSnapshot({
        tabId: '12',
        browserTabId: '12',
        webContentsId: 12,
        targetId: null,
        targetWebContentsId: null,
        title: 'Docs',
        url: 'https://docs.example.test/',
        active: false,
        agentSelected: false,
        ownership: null,
        groupId: null,
      }),
    ],
  }

  const enriched = attachAgentTabsListControlTargets(
    response,
    [chatTarget, googleTarget, docsTarget],
    11,
  )

  assert.equal(enriched.ok, true)
  assert.equal(enriched.ok ? enriched.tabs?.[0]?.targetId : null, null)
  assert.equal(enriched.ok ? enriched.tabs?.[0]?.agentSelected : null, false)
  assert.equal(enriched.ok ? enriched.tabs?.[1]?.targetId : null, 'wc:11')
  assert.equal(enriched.ok ? enriched.tabs?.[1]?.targetWebContentsId : null, 11)
  assert.equal(enriched.ok ? enriched.tabs?.[1]?.agentSelected : null, true)
  assert.equal(enriched.ok ? enriched.tabs?.[2]?.targetId : null, 'wc:12')
  assert.equal(enriched.ok ? enriched.tabs?.[2]?.agentSelected : null, false)
})

test('agent tabs annotateResponse preserves tabs list control metadata without empty-candidate resolution', () => {
  const registry = new BrowserTabRegistry(() => null)
  const response: AgentTabsResponse = {
    ok: true,
    requestId: 'request-tabs',
    tabs: [
      fakeAgentTabSnapshot({
        tabId: '11',
        browserTabId: '11',
        webContentsId: 11,
        targetId: 'wc:11',
        targetWebContentsId: 11,
        title: 'Search',
        url: 'https://www.google.com/search?q=good%20brunch%20spots%20in%20SF',
        active: false,
        agentSelected: true,
        ownership: 'owned',
        groupId: 'group-1',
      }),
    ],
  }

  const enriched = registry.annotateResponse(response, {
    status: 'unresolved',
    reason: 'No candidates should be used for tabs lists.',
  })

  assert.equal(enriched.ok ? enriched.tabs?.[0]?.targetId : null, 'wc:11')
  assert.equal(enriched.ok ? enriched.tabs?.[0]?.targetWebContentsId : null, 11)
  assert.equal(enriched.ok ? enriched.tabs?.[0]?.control.status : null, 'ready')
  assert.equal(enriched.ok ? enriched.tabs?.[0]?.agentSelected : null, true)
})

test('agent tabs registry resolves duplicate URLs by native browserTabId before URL fallback', () => {
  const tab = {
    tabId: 'renderer-7',
    browserTabId: '202',
    webContentsId: 7,
    targetId: null,
    targetWebContentsId: null,
    title: 'Example Domain',
    url: 'https://example.com/',
    active: false,
    agentSelected: false,
    ownership: 'borrowed',
    groupId: 'group-1',
    identity: {
      tabId: 'renderer-7',
      browserTabId: '202',
      browserWindowId: '1',
      rendererWebContentsId: 7,
      targetId: null,
      targetWebContentsId: null,
    },
    control: {
      status: 'unresolved',
      reason: 'pending',
    },
  } as const

  const resolution = browserTabRegistry.resolve({
    payload: { kind: 'claim', tabId: 'renderer-7' },
    tab,
    candidates: [
      fakeTarget(101, 'https://example.com/', 101),
      fakeTarget(202, 'https://example.com/', 202),
    ],
  })

  assert.equal(resolution.status, 'ready')
  assert.equal(resolution.status === 'ready' ? resolution.target.id : null, 202)
})

test('agent tabs registry resolves native BrowserWindow tab handles before URL fallback', () => {
  const nativeTarget = fakeTarget(404, 'https://example.net/')
  const registry = new BrowserTabRegistry((browserTabId, browserWindowId) => {
    assert.equal(browserTabId, 3)
    assert.equal(browserWindowId, null)
    return nativeTarget
  })
  const tab = {
    tabId: '3',
    browserTabId: '3',
    webContentsId: 3,
    targetId: null,
    targetWebContentsId: null,
    title: 'Example Domain',
    url: 'https://example.net/',
    active: true,
    agentSelected: false,
    ownership: null,
    groupId: null,
    identity: {
      tabId: '3',
      browserTabId: '3',
      browserWindowId: null,
      rendererWebContentsId: 3,
      targetId: null,
      targetWebContentsId: null,
    },
    control: {
      status: 'unresolved',
      reason: 'pending',
    },
  } as const

  const resolution = registry.resolve({
    payload: { kind: 'claim', browserTabId: '3' },
    tab,
    candidates: [
      fakeTarget(101, 'https://example.net/'),
      fakeTarget(202, 'https://example.net/'),
    ],
  })

  assert.equal(resolution.status, 'ready')
  assert.equal(resolution.status === 'ready' ? resolution.target.id : null, 404)
})

test('agent tabs registry returns unresolved control for ambiguous URL fallback', () => {
  const tab = {
    tabId: 'renderer-7',
    browserTabId: '999',
    webContentsId: 7,
    targetId: null,
    targetWebContentsId: null,
    title: 'Example Domain',
    url: 'https://example.com/',
    active: false,
    agentSelected: false,
    ownership: 'borrowed',
    groupId: 'group-1',
    identity: {
      tabId: 'renderer-7',
      browserTabId: '999',
      browserWindowId: '1',
      rendererWebContentsId: 7,
      targetId: null,
      targetWebContentsId: null,
    },
    control: {
      status: 'unresolved',
      reason: 'pending',
    },
  } as const

  const resolution = browserTabRegistry.resolve({
    payload: { kind: 'claim', tabId: 'renderer-7' },
    tab,
    candidates: [
      fakeTarget(101, 'https://example.com/', 101),
      fakeTarget(202, 'https://example.com/', 202),
    ],
  })

  assert.equal(resolution.status, 'unresolved')
  assert.match(resolution.status === 'unresolved' ? resolution.reason : '', /URL fallback matched 2/)
})

function fakeTarget(id: number, url: string, browserTabId?: number) {
  return {
    id,
    browserTabId,
    getURL: () => url,
    getTitle: () => '',
    isDestroyed: () => false,
  } as unknown as WebContents & { browserTabId?: number }
}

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
