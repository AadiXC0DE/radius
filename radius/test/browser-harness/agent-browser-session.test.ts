import test from 'node:test'
import assert from 'node:assert/strict'
import type { WebContents } from 'electron'

import {
  AgentBrowserSession,
  type AgentBrowserSessionDeps,
  type CreateOwnedPageOptions,
} from '../../src/main/features/browser-harness/session/agent-browser-session.ts'
import { AgentPage } from '../../src/main/features/browser-harness/session/agent-page.ts'
import { FakeCdp, FakeWebContents, makeHarnessContext } from './helpers/session-fakes.ts'

const CHAT_SURFACE_URL = 'radius://chat/?id=chat%3Aabc'

type Harness = {
  session: AgentBrowserSession
  deps: AgentBrowserSessionDeps
  tracked: Map<number, FakeWebContents>
  borrowedCdps: Map<number, FakeCdp>
  createdPages: AgentPage[]
  createdPageOptions: CreateOwnedPageOptions[]
  releases: Array<{ wcId: number; closeOwned: boolean }>
  noteShellContexts: Array<unknown>
  addTracked: (wc: FakeWebContents) => void
  mapBrowserTab: (browserTabId: number, wc: FakeWebContents) => void
  setBeforeCreateReturns: (fn: () => Promise<void>) => void
}

function makeHarness(): Harness {
  const tracked = new Map<number, FakeWebContents>()
  const borrowedCdps = new Map<number, FakeCdp>()
  const browserTabs = new Map<number, FakeWebContents>()
  const createdPages: AgentPage[] = []
  const createdPageOptions: CreateOwnedPageOptions[] = []
  const releases: Array<{ wcId: number; closeOwned: boolean }> = []
  const noteShellContexts: Array<unknown> = []
  let beforeCreateReturns: (() => Promise<void>) | null = null
  let nextOwnedId = 100

  const deps: AgentBrowserSessionDeps = {
    noteShell: (context) => {
      noteShellContexts.push(context)
    },
    createOwnedPage: async (options) => {
      createdPageOptions.push(options)
      const wc = new FakeWebContents(nextOwnedId++, options.url ?? 'about:blank')
      tracked.set(wc.id, wc)
      const page = new AgentPage({
        wc: wc.asWebContents(),
        kind: 'owned',
        presentation: options.presentation ?? 'projected',
        cdp: new FakeCdp(),
        rendererManaged: true,
      })
      page.markReady()
      createdPages.push(page)
      if (beforeCreateReturns) await beforeCreateReturns()
      return page
    },
    wrapBorrowedPage: (wc: WebContents) => {
      const cdp = new FakeCdp()
      cdp.evaluatePageFunctionImpl = async () => wc.getURL()
      borrowedCdps.set(wc.id, cdp)
      const page = new AgentPage({
        wc,
        kind: 'borrowed',
        presentation: 'projected',
        cdp,
      })
      page.markReady()
      return page
    },
    findWebContentsById: (id) => {
      const wc = tracked.get(id)
      return wc && !wc.isDestroyed() ? wc.asWebContents() : null
    },
    findWebContentsByBrowserTabId: (id) => {
      const wc = browserTabs.get(id)
      return wc && !wc.isDestroyed() ? wc.asWebContents() : null
    },
    candidates: () => [...tracked.values()].filter((wc) => !wc.isDestroyed()).map((wc) => wc.asWebContents()),
    releaseRendererPage: async (page, options) => {
      releases.push({ wcId: page.wc.id, closeOwned: options.closeOwned })
    },
  }

  return {
    session: new AgentBrowserSession('scope-1::conv-1', deps),
    deps,
    tracked,
    borrowedCdps,
    createdPages,
    createdPageOptions,
    releases,
    noteShellContexts,
    addTracked: (wc) => tracked.set(wc.id, wc),
    mapBrowserTab: (browserTabId, wc) => browserTabs.set(browserTabId, wc),
    setBeforeCreateReturns: (fn) => {
      beforeCreateReturns = fn
    },
  }
}

test('side chat seeds the hosting tab as a borrowed active page', async () => {
  const harness = makeHarness()
  const host = new FakeWebContents(7, 'https://example.com/')
  harness.addTracked(host)
  harness.mapBrowserTab(7, host)

  const context = makeHarnessContext({
    currentBrowserTab: { tabId: '7', browserTabId: '7', title: 'Example', url: 'https://example.com/' },
  })
  const { page, created } = await harness.session.ensureActivePageWithInfo(context)

  assert.equal(created, false)
  assert.equal(page.kind, 'borrowed')
  assert.equal(page.wc.id, 7)
  assert.equal(harness.session.activePage, page)
  assert.equal(harness.createdPages.length, 0)
})

test('group titles do not move existing context tabs into agent groups', async () => {
  const harness = makeHarness()
  const host = new FakeWebContents(7, 'https://example.com/')
  harness.addTracked(host)
  harness.mapBrowserTab(7, host)

  const context = makeHarnessContext({
    currentBrowserTab: { tabId: '7', browserTabId: '7', title: 'Example', url: 'https://example.com/' },
  })
  const { page, created } = await harness.session.ensureActivePageWithInfo(context, {
    groupTitle: 'Research task',
  })

  assert.equal(created, false)
  assert.equal(page.kind, 'borrowed')
  assert.equal(page.wc.id, 7)
  assert.equal(harness.createdPages.length, 0)
  assert.deepEqual(harness.createdPageOptions, [])
})

test('fullscreen chat refuses the chat surface and creates an owned page', async () => {
  const harness = makeHarness()
  const chatHost = new FakeWebContents(5, CHAT_SURFACE_URL)
  harness.addTracked(chatHost)

  const context = makeHarnessContext({
    browserTabId: 5,
    currentBrowserTab: { tabId: '5', title: 'New Chat', url: CHAT_SURFACE_URL },
  })
  const { page, created } = await harness.session.ensureActivePageWithInfo(context)

  assert.equal(created, true)
  assert.equal(page.kind, 'owned')
  assert.notEqual(page.wc.id, 5)
  assert.equal(harness.session.activePage, page)
})

test('fullscreen chat can require an explicit CLI-opened and claimed target', async () => {
  const harness = makeHarness()
  const context = makeHarnessContext({
    browserTabId: 5,
    currentBrowserTab: { tabId: '5', title: 'New Chat', url: CHAT_SURFACE_URL },
  })

  await assert.rejects(
    harness.session.ensureActivePageWithInfo(context, { allowCreate: false }),
    /Radius CLI policy.*browser_claim_tab/,
  )
  assert.equal(harness.createdPages.length, 0)
  assert.equal(harness.session.activePage, null)
})

test('created owned pages carry the requested agent task group title', async () => {
  const harness = makeHarness()

  const { page, created } = await harness.session.ensureActivePageWithInfo(
    makeHarnessContext({
      currentBrowserTab: { tabId: '5', title: 'New Chat', url: CHAT_SURFACE_URL },
    }),
    { groupTitle: 'DMV appointment research' },
  )

  assert.equal(created, true)
  assert.equal(page.kind, 'owned')
  assert.deepEqual(harness.createdPageOptions, [{ groupTitle: 'DMV appointment research' }])
})

test('owned active page identity survives turn end and context drift', async () => {
  const harness = makeHarness()
  const first = await harness.session.createPage(
    {},
    makeHarnessContext({
      browserTabId: 5,
      currentBrowserTab: { tabId: '5', title: 'New Chat', url: CHAT_SURFACE_URL },
      turnId: 'turn-1',
    }),
  )
  // Owned agent pages are not cleared between turns: a later turn with a
  // different lease and no usable currentBrowserTab reuses the same page.
  const second = await harness.session.ensureActivePage(
    makeHarnessContext({
      browserTabId: 5,
      currentBrowserTab: { tabId: '5', title: 'New Chat', url: CHAT_SURFACE_URL },
      turnId: 'turn-2',
    }),
  )
  assert.equal(second, first)
  assert.equal(harness.createdPages.length, 1)
})

test('destroyed active page refuses a silent replacement and demands explicit re-acquisition', async () => {
  const harness = makeHarness()
  const context = makeHarnessContext({
    browserTabId: 5,
    currentBrowserTab: { tabId: '5', title: 'New Chat', url: CHAT_SURFACE_URL },
  })
  const first = await harness.session.createPage({}, context)
  const firstWc = harness.tracked.get(first.wc.id)
  assert.ok(firstWc)
  firstWc.destroy()
  assert.equal(harness.session.activePage, null)
  assert.equal(harness.session.lostActivePage?.targetId, first.targetId)

  // A bare ensure (browser_run with no navigation intent) must not invent a
  // replacement tab — the old fallback adopted the chat-shaped newtab page and
  // assertions were graded against it.
  await assert.rejects(harness.session.ensureActivePage(context), /is gone|closed or its renderer crashed/)
  // Still refused on retry: the loss persists until an explicit acquisition.
  await assert.rejects(harness.session.ensureActivePage(context), /No replacement tab was created/)

  // The internal explicit-create path may replace a lost target; ordinary
  // browser operations all go through ensureActivePage and remain fail-closed.
  const { page: second } = await harness.session.ensureActivePageWithInfo(context, {
    allowCreate: true,
    allowCreateOnLostTarget: true,
  })
  assert.notEqual(second, first)
  assert.equal(second.isLive(), true)
  assert.equal(harness.session.lostActivePage, null)
  assert.equal(harness.session.pages.size, 1)
})

test('explicit claim after a lost target clears the loss and binds the new tab', async () => {
  const harness = makeHarness()
  const context = makeHarnessContext({
    browserTabId: 5,
    currentBrowserTab: { tabId: '5', title: 'New Chat', url: CHAT_SURFACE_URL },
  })
  const first = await harness.session.createPage({}, context)
  harness.tracked.get(first.wc.id)?.destroy()
  await assert.rejects(harness.session.ensureActivePage(context))

  const userTab = new FakeWebContents(41, 'https://docs.example/')
  harness.addTracked(userTab)
  const bound = harness.session.bindWebContents(userTab.asWebContents())
  assert.equal(harness.session.lostActivePage, null)
  assert.equal(harness.session.activePage, bound)
})

test('deliberate release does not mark the target as lost or trigger implicit recreation', async () => {
  const harness = makeHarness()
  const context = makeHarnessContext({
    browserTabId: 5,
    currentBrowserTab: { tabId: '5', title: 'New Chat', url: CHAT_SURFACE_URL },
  })
  const first = await harness.session.createPage({}, context)
  await harness.session.releasePage(first, { closeOwned: false }, context)
  assert.equal(harness.session.lostActivePage, null)

  await assert.rejects(
    harness.session.ensureActivePage(context),
    /Radius CLI policy.*browser_claim_tab/,
  )
  assert.equal(harness.createdPages.length, 1)
})

test('bindWebContents reuses an existing live page for the same WebContents', async () => {
  const harness = makeHarness()
  const userTab = new FakeWebContents(21, 'https://docs.example/')
  harness.addTracked(userTab)
  const context = makeHarnessContext({})

  const first = harness.session.bindWebContents(userTab.asWebContents())
  const second = harness.session.bindWebContents(userTab.asWebContents(), {
    rendererManaged: true,
    context,
  })
  assert.equal(second, first)
  assert.equal(first.rendererManaged, true)
  assert.equal(
    first.rendererOwnerId,
    `${context.controlLease?.requestId}:${context.controlLease?.turnId}:${context.controlLease?.token}`,
  )
  assert.equal(harness.session.activePage, first)
})

test('claim binding prepares a restored background tab before adopting it', async () => {
  const harness = makeHarness()
  const userTab = new FakeWebContents(24, 'https://x.com/home')
  harness.addTracked(userTab)

  const page = await harness.session.bindWebContentsForControl(userTab.asWebContents(), {
    rendererManaged: true,
    expectedUrl: 'https://x.com/',
    emulateBackground: true,
  })

  assert.equal(harness.session.activePage, page)
  assert.equal(harness.session.pages.get(24), page)
  assert.equal(page.rendererManaged, true)
  assert.equal(page.hasBackgroundEmulation(), true)
  assert.equal(userTab.backgroundThrottling, false)
  assert.deepEqual(harness.borrowedCdps.get(24)?.sent.map((entry) => entry.method), [
    'Emulation.setDeviceMetricsOverride',
    'Emulation.setFocusEmulationEnabled',
  ])
})

test('failed preparation of an existing page preserves its prior renderer ownership', async () => {
  const harness = makeHarness()
  const claimTarget = new FakeWebContents(24, 'https://x.com/home')
  const currentTarget = new FakeWebContents(25, 'https://example.com/current')
  harness.addTracked(claimTarget)
  harness.addTracked(currentTarget)

  const existing = harness.session.bindWebContents(claimTarget.asWebContents())
  const current = harness.session.bindWebContents(currentTarget.asWebContents())
  existing.prepareForControl = async () => {
    throw new Error('restored document did not become ready')
  }

  await assert.rejects(
    harness.session.bindWebContentsForControl(claimTarget.asWebContents(), {
      rendererManaged: true,
      expectedUrl: 'https://x.com/home',
    }),
    /restored document did not become ready/,
  )

  assert.equal(existing.rendererManaged, false)
  assert.equal(harness.session.activePage, current)
  assert.equal(await harness.session.releaseAgentControlledTabsAtTurnEnd(), 0)
  assert.deepEqual(harness.releases, [])
})

test('disposal during existing-page preparation cannot rebind the released page', async () => {
  const harness = makeHarness()
  const claimTarget = new FakeWebContents(24, 'https://x.com/home')
  harness.addTracked(claimTarget)

  const existing = harness.session.bindWebContents(claimTarget.asWebContents(), {
    rendererManaged: true,
  })
  let finishPreparation: (() => void) | null = null
  existing.prepareForControl = () => new Promise<void>((resolve) => {
    finishPreparation = resolve
  })

  const binding = harness.session.bindWebContentsForControl(claimTarget.asWebContents(), {
    rendererManaged: true,
    expectedUrl: 'https://x.com/home',
  })
  await Promise.resolve()
  assert.ok(finishPreparation)

  await harness.session.dispose('conversation-closed')
  finishPreparation()

  await assert.rejects(binding, /disposed while preparing/)
  assert.equal(harness.session.activePage, null)
  assert.equal(harness.session.pages.size, 0)
  assert.deepEqual(harness.releases, [{ wcId: 24, closeOwned: false }])
  assert.equal(harness.borrowedCdps.get(24)?.detached, 1)
})

test('releasePage unbinds and releases renderer-managed tab UI without closing borrowed tabs', async () => {
  const harness = makeHarness()
  const userTab = new FakeWebContents(22, 'https://docs.example/')
  harness.addTracked(userTab)
  const page = harness.session.bindWebContents(userTab.asWebContents(), { rendererManaged: true })

  await harness.session.releasePage(page, { closeOwned: true })
  assert.equal(harness.session.activePage, null)
  assert.equal(harness.session.pages.size, 0)
  // closeOwned is ignored for borrowed pages — we never close user tabs.
  assert.deepEqual(harness.releases, [{ wcId: 22, closeOwned: false }])
})

test('turn-end release clears borrowed and owned tab indicators without closing owned tabs', async () => {
  const harness = makeHarness()
  const userTab = new FakeWebContents(23, 'https://docs.example/')
  harness.addTracked(userTab)
  harness.session.bindWebContents(userTab.asWebContents(), { rendererManaged: true })
  const owned = await harness.session.createPage({}, makeHarnessContext({}))

  const released = await harness.session.releaseAgentControlledTabsAtTurnEnd(makeHarnessContext({}))

  assert.equal(released, 2)
  assert.deepEqual(harness.releases, [
    { wcId: 23, closeOwned: false },
    { wcId: owned.wc.id, closeOwned: false },
  ])
  assert.equal(harness.session.activePage, owned)
  assert.equal(harness.session.pages.has(owned.wc.id), true)
  assert.equal(owned.rendererManaged, false)
})

test('dispose on conversation-deleted closes owned pages; closed hands them to the user', async () => {
  for (const [reason, closeOwned] of [
    ['conversation-deleted', true],
    ['conversation-closed', false],
    ['idle', false],
  ] as const) {
    const harness = makeHarness()
    await harness.session.createPage(
      {},
      makeHarnessContext({
        browserTabId: 5,
        currentBrowserTab: { tabId: '5', title: 'New Chat', url: CHAT_SURFACE_URL },
      }),
    )
    await harness.session.dispose(reason)
    assert.deepEqual(
      harness.releases.map((entry) => entry.closeOwned),
      [closeOwned],
      `reason ${reason}`,
    )
    assert.equal(harness.session.activePage, null)
    assert.equal(harness.session.isDisposed(), true)
  }
})

test('dispose on quit detaches CDP without touching renderer tab UI', async () => {
  const harness = makeHarness()
  const page = await harness.session.createPage(
    {},
    makeHarnessContext({
      browserTabId: 5,
      currentBrowserTab: { tabId: '5', title: 'New Chat', url: CHAT_SURFACE_URL },
    }),
  )
  await harness.session.dispose('quit')
  assert.deepEqual(harness.releases, [])
  assert.equal((page.cdp as FakeCdp).detached, 1)
})

test('a disposed session refuses further browsing without bumping lastUsedAt', async () => {
  const harness = makeHarness()
  await harness.session.dispose('conversation-closed')
  const stamp = harness.session.lastUsedAt
  await assert.rejects(
    harness.session.ensureActivePage(makeHarnessContext({})),
    /disposed/,
  )
  await assert.rejects(
    harness.session.createPage({}, makeHarnessContext({})),
    /disposed/,
  )
  // A disposed session is not "active": rejected calls must not refresh it.
  assert.equal(harness.session.lastUsedAt, stamp)
})

test('seeding refuses a context tab whose live URL disagrees with the context', async () => {
  const harness = makeHarness()
  // Stale context: browser tab 2 claims to be tumblr, but the live tab 2 is
  // actually the newtab page (the incident the old URL-match guard caught).
  const stale = new FakeWebContents(2, 'radius://chat/')
  harness.addTracked(stale)
  harness.mapBrowserTab(2, stale)

  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    currentBrowserTab: { tabId: '2', browserTabId: '2', title: 'Trending topics on Tumblr', url: 'https://www.tumblr.com/' },
  }))

  // The mismatched tab is never bound; the session creates an owned page.
  assert.equal(created, true)
  assert.equal(page.kind, 'owned')
  assert.notEqual(page.wc.id, 2)
})

test('seeding resolves the explicit browserTabId through the browser-tab lookup only', async () => {
  const harness = makeHarness()
  // Browser tab 7 is hosted by WebContents 50 while some unrelated page has
  // WebContents id 7. The browser tab id must only ever be resolved through
  // the browser-tab lookup; a WebContents-id lookup with the same number would
  // find the wrong page.
  const host = new FakeWebContents(50, 'https://example.com/?sidechat=seed')
  harness.addTracked(host)
  harness.mapBrowserTab(7, host)
  harness.addTracked(new FakeWebContents(7, 'https://unrelated.example/'))

  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    currentBrowserTab: { tabId: '7', browserTabId: '7', title: 'Example', url: 'https://example.com/?sidechat=seed' },
  }))

  assert.equal(created, false)
  assert.equal(page.kind, 'borrowed')
  assert.equal(page.wc.id, 50)
})

test('seeding prefers the explicit fork-native browserTabId over the renderer tab handle', async () => {
  const harness = makeHarness()
  // Live incident (Mind2Web eval, Sep 2026): the docked chat's context named
  // renderer tab handle 2 while the fork-native id was 3. Browser tab 2 is
  // the chat page and WebContents 2 is the host window, so the handle-only
  // lookup found nothing usable and every first browser_run failed with
  // "No browser target is selected".
  const site = new FakeWebContents(60, 'https://www.tumblr.com/')
  harness.addTracked(site)
  harness.mapBrowserTab(3, site)
  harness.mapBrowserTab(2, new FakeWebContents(61, CHAT_SURFACE_URL))
  harness.addTracked(new FakeWebContents(2, 'http://localhost:5180/'))

  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    browserTabId: 2,
    currentBrowserTab: { tabId: '2', browserTabId: '3', title: 'Tumblr', url: 'https://www.tumblr.com/' },
  }), { allowCreate: false })

  assert.equal(created, false)
  assert.equal(page.kind, 'borrowed')
  assert.equal(page.wc.id, 60)
})

test('seeding borrows the native id from visibleBrowserTabs when the current tab only has the renderer handle', async () => {
  const harness = makeHarness()
  // Live diagnostic (verify-a-20260920T042532): currentBrowserTab={tabId:'2'}
  // with no browserTabId, visibleBrowserTabs=[{tabId:'2', browserTabId:'3'}].
  const site = new FakeWebContents(80, 'https://www.tumblr.com/')
  harness.addTracked(site)
  harness.mapBrowserTab(3, site)
  harness.mapBrowserTab(2, new FakeWebContents(81, CHAT_SURFACE_URL))

  const context = makeHarnessContext({
    browserTabId: 2,
    currentBrowserTab: { tabId: '2', title: 'Tumblr', url: 'https://www.tumblr.com/' },
  })
  context.visibleBrowserTabs = [{ tabId: '2', browserTabId: '3', title: 'Tumblr', url: 'https://www.tumblr.com/' }]

  const { page, created } = await harness.session.ensureActivePageWithInfo(context, { allowCreate: false })

  assert.equal(created, false)
  assert.equal(page.wc.id, 80)
})

test('the no-target error lists claimable tabs when the wiring can describe them', async () => {
  const harness = makeHarness()
  harness.session = new AgentBrowserSession('scope-1::conv-2', {
    ...harness.deps,
    describeClaimableTabs: async () => 'Claimable tabs right now (pass one browserTabId to browser_claim_tab): browserTabId=3 (current) "Tumblr" https://www.tumblr.com/.',
  })

  await assert.rejects(
    harness.session.ensureActivePageWithInfo(makeHarnessContext({ browserTabId: 2 }), { allowCreate: false }),
    (error: Error) => (
      error.message.startsWith('No browser target is selected.') &&
      error.message.includes('browserTabId=3 (current)')
    ),
  )
})

test('seeding retries briefly when the renderer reports a tab the fork lookup cannot resolve yet', async () => {
  const harness = makeHarness()
  // Scripted repro (Sep 2026): right after `radius tab open`, the chat host
  // snapshot already lists the tab (native id 5) but getBrowserTab(5) has no
  // WebContents for a few hundred ms; the agent's first browser_run failed.
  const site = new FakeWebContents(90, 'http://127.0.0.1:4000/nav')
  harness.addTracked(site)
  setTimeout(() => harness.mapBrowserTab(5, site), 400)

  const started = Date.now()
  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    browserTabId: 4,
    currentBrowserTab: { tabId: '4', browserTabId: '5', title: 'Nav', url: 'http://127.0.0.1:4000/nav' },
  }), { allowCreate: false })

  assert.equal(created, false)
  assert.equal(page.wc.id, 90)
  assert.ok(Date.now() - started >= 300)
})

test('seeding tolerates hash-only differences between context and live URL', async () => {
  const harness = makeHarness()
  const host = new FakeWebContents(7, 'https://example.com/path?x=1')
  harness.addTracked(host)
  harness.mapBrowserTab(7, host)

  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    currentBrowserTab: { tabId: '7', browserTabId: '7', title: 'Example', url: 'https://example.com/path?x=1#section' },
  }))

  assert.equal(created, false)
  assert.equal(page.kind, 'borrowed')
  assert.equal(page.wc.id, 7)
})

test('every session entry point notes the renderer shell for later disposal', async () => {
  const harness = makeHarness()
  const userTab = new FakeWebContents(31, 'https://docs.example/')
  harness.addTracked(userTab)
  harness.mapBrowserTab(31, userTab)

  const context = makeHarnessContext({
    currentBrowserTab: { tabId: '31', browserTabId: '31', title: 'Docs', url: 'https://docs.example/' },
  })
  await harness.session.ensureActivePage(context)
  harness.session.bindWebContents(userTab.asWebContents(), { rendererManaged: true, context })

  // ensureActivePage notes once, its seeding bind notes again, and the
  // explicit claim-style bind notes a third time — a claim-only session must
  // still have a shell recorded by disposal time.
  assert.equal(harness.noteShellContexts.length, 3)
  assert.ok(harness.noteShellContexts.every((entry) => entry === context))
})

test('a page that finishes creating after disposal is discarded, not adopted', async () => {
  const harness = makeHarness()
  const context = makeHarnessContext({
    browserTabId: 5,
    currentBrowserTab: { tabId: '5', title: 'New Chat', url: CHAT_SURFACE_URL },
  })
  harness.setBeforeCreateReturns(() => harness.session.dispose('conversation-closed'))

  await assert.rejects(harness.session.createPage({}, context), /disposed/)
  assert.equal(harness.session.pages.size, 0)
  assert.equal(harness.session.activePage, null)
  // The orphaned owned page's renderer tab is closed rather than leaked.
  assert.deepEqual(harness.releases, [{ wcId: 100, closeOwned: true }])
})

test('seeding never guesses from the renderer handle or the chat host identity', async () => {
  const harness = makeHarness()
  // A context with only `tabId` (renderer handle) and `identity.browserTabId`
  // (the chat host's own tab). Both numbers resolve to live pages that even
  // corroborate the URL, and neither may be bound: only an explicit
  // browserTabId is a seeding candidate.
  const byHandle = new FakeWebContents(7, 'https://example.com/')
  harness.addTracked(byHandle)
  harness.mapBrowserTab(7, byHandle)
  const byIdentity = new FakeWebContents(1, 'https://example.com/')
  harness.addTracked(byIdentity)
  harness.mapBrowserTab(1, byIdentity)

  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    browserTabId: 1,
    currentBrowserTab: { tabId: '7', title: 'Example', url: 'https://example.com/' },
  }))

  assert.equal(created, true)
  assert.equal(page.kind, 'owned')
  assert.notEqual(page.wc.id, 7)
  assert.notEqual(page.wc.id, 1)
})


// --- first-call seeding: a fresh `radius tab open` tab that is still materializing or has redirected ---

test('seeding retries briefly for a tab whose main-process lookups lag the renderer reply', async () => {
  const harness = makeHarness()
  const late = new FakeWebContents(9, 'https://example.com/start')
  // The browser-tab map learns about the tab 1 s after the context named it,
  // inside the 12 × 150 ms seed window. The window only absorbs lookup
  // latency: a CLI-opened tab is registered synchronously by the fork
  // (attach-probe-fresh measured 6–8 ms first calls with zero retries).
  setTimeout(() => { harness.addTracked(late); harness.mapBrowserTab(9, late) }, 1000)
  const started = Date.now()
  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    currentBrowserTab: { tabId: '9', browserTabId: '9', title: 'Example', url: 'https://example.com/start' },
  }), { allowCreate: false })
  assert.equal(created, false)
  assert.equal(page.kind, 'borrowed')
  assert.equal(page.wc.id, 9)
  assert.ok(Date.now() - started >= 900, 'waited for the late tab instead of failing')
})

test('seeding finds a tab by fork identity before the browser-tab map registers it', async () => {
  const harness = makeHarness()
  const registering = new FakeWebContents(31, 'https://example.com/start')
  Object.assign(registering, { browserTabId: 9 })
  harness.addTracked(registering)
  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    currentBrowserTab: { tabId: '9', browserTabId: '9', title: 'Example', url: 'https://example.com/start' },
  }), { allowCreate: false })
  assert.equal(created, false)
  assert.equal(page.wc.id, 31)
})

test('seeding accepts a start tab that already redirected within the same site', async () => {
  const harness = makeHarness()
  const redirected = new FakeWebContents(9, 'https://sfbay.craigslist.org/search/sss?query=bike')
  harness.addTracked(redirected)
  harness.mapBrowserTab(9, redirected)
  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    currentBrowserTab: { tabId: '9', browserTabId: '9', title: 'craigslist', url: 'https://craigslist.org/' },
  }), { allowCreate: false })
  assert.equal(created, false)
  assert.equal(page.wc.id, 9)
})

test('seeding accepts a start tab still on its initial empty document', async () => {
  const harness = makeHarness()
  const blank = new FakeWebContents(9, 'about:blank')
  harness.addTracked(blank)
  harness.mapBrowserTab(9, blank)
  const { page } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    currentBrowserTab: { tabId: '9', browserTabId: '9', title: '', url: 'https://www.ups.com/' },
  }), { allowCreate: false })
  assert.equal(page.wc.id, 9)
})

test('seeding still refuses a tab whose live page is on another site', async () => {
  const harness = makeHarness()
  const other = new FakeWebContents(9, 'https://unrelated.example/landing')
  harness.addTracked(other)
  harness.mapBrowserTab(9, other)
  await assert.rejects(
    () => harness.session.ensureActivePageWithInfo(makeHarnessContext({
      currentBrowserTab: { tabId: '9', browserTabId: '9', title: 'Example', url: 'https://example.com/start' },
    }), { allowCreate: false }),
    /browserTabId 9\) is on https:\/\/unrelated\.example\/landing while the chat context describes https:\/\/example\.com\/start.*browser_claim_tab with browserTabId 9/,
  )
})

test('seeding corroborates against the live browserUrl when the card URL lags a cross-path redirect', async () => {
  const harness = makeHarness()
  // Fork identity unavailable (restored WebContents without an exposed id):
  // the URL guard applies. The card says the start URL, the live tab has
  // redirected to another site entirely, and `browserUrl` (which follows the
  // live tab) names where it really is.
  const moved = new FakeWebContents(9, 'https://shop.partner.example/landing')
  harness.addTracked(moved)
  harness.mapBrowserTab(9, moved)
  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    currentBrowserTab: { tabId: '9', browserTabId: '9', title: 'Example', url: 'https://example.com/start' },
    browserUrl: 'https://shop.partner.example/landing',
  }), { allowCreate: false })
  assert.equal(created, false)
  assert.equal(page.wc.id, 9)
})

test('first-call failure names the tab even when its id cannot be resolved into a lookup', async () => {
  const harness = makeHarness()
  await assert.rejects(
    () => harness.session.ensureActivePageWithInfo(makeHarnessContext({
      currentBrowserTab: { tabId: 'tab_9', browserTabId: 'not-a-number', title: 'Example', url: 'https://example.com/start' },
    }), { allowCreate: false }),
    (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      assert.match(message, /The current browser tab \(browserTabId not-a-number, https:\/\/example\.com\/start\) is still materializing/)
      assert.doesNotMatch(message, /full-screen chat|From a full-screen/)
      return true
    },
  )
})

test('first-call failure on a tab that never materializes names the tab instead of the full-screen-chat instructions', async () => {
  const harness = makeHarness()
  await assert.rejects(
    () => harness.session.ensureActivePageWithInfo(makeHarnessContext({
      currentBrowserTab: { tabId: '9', browserTabId: '9', title: 'Example', url: 'https://example.com/start' },
    }), { allowCreate: false }),
    /browserTabId 9, https:\/\/example\.com\/start\) is still materializing in the main process after 1800 ms\. Retry in a moment, or call browser_claim_tab with browserTabId 9/,
  )
})
