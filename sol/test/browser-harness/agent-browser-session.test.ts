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

const CHAT_SURFACE_URL = 'sol://chat/?id=chat%3Aabc'

type Harness = {
  session: AgentBrowserSession
  tracked: Map<number, FakeWebContents>
  createdPages: AgentPage[]
  createdPageOptions: CreateOwnedPageOptions[]
  releases: Array<{ wcId: number; closeOwned: boolean }>
  noteShellContexts: Array<unknown>
  seededBorrowed: AgentPage[]
  addTracked: (wc: FakeWebContents) => void
  mapBrowserTab: (browserTabId: number, wc: FakeWebContents) => void
  setBeforeCreateReturns: (fn: () => Promise<void>) => void
}

function makeHarness(): Harness {
  const tracked = new Map<number, FakeWebContents>()
  const browserTabs = new Map<number, FakeWebContents>()
  const createdPages: AgentPage[] = []
  const createdPageOptions: CreateOwnedPageOptions[] = []
  const releases: Array<{ wcId: number; closeOwned: boolean }> = []
  const noteShellContexts: Array<unknown> = []
  const seededBorrowed: AgentPage[] = []
  let beforeCreateReturns: (() => Promise<void>) | null = null
  let nextOwnedId = 100

  const deps: AgentBrowserSessionDeps = {
    noteShell: (context) => {
      noteShellContexts.push(context)
    },
    markSeededBorrowed: async (page) => {
      seededBorrowed.push(page)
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
      const page = new AgentPage({
        wc,
        kind: 'borrowed',
        presentation: 'projected',
        cdp: new FakeCdp(),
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
    releaseRendererPage: async (page, options) => {
      releases.push({ wcId: page.wc.id, closeOwned: options.closeOwned })
    },
  }

  return {
    session: new AgentBrowserSession('scope-1::conv-1', deps),
    tracked,
    createdPages,
    createdPageOptions,
    releases,
    noteShellContexts,
    seededBorrowed,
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

  const context = makeHarnessContext({
    currentBrowserTab: { tabId: '7', title: 'Example', url: 'https://example.com/' },
  })
  const { page, created } = await harness.session.ensureActivePageWithInfo(context)

  assert.equal(created, false)
  assert.equal(page.kind, 'borrowed')
  assert.equal(page.wc.id, 7)
  assert.equal(harness.session.activePage, page)
  assert.equal(harness.createdPages.length, 0)
  // The auto-seeded attached page is marked agent-controlled for claimed-tab chrome.
  assert.deepEqual(harness.seededBorrowed, [page])
})

test('creating an owned page does not mark a seeded borrowed tab', async () => {
  const harness = makeHarness()
  // No usable context tab → falls through to an owned page (no seed).
  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({}))
  assert.equal(created, true)
  assert.equal(page.kind, 'owned')
  assert.deepEqual(harness.seededBorrowed, [])
})

test('side chat seeds the visible attached page when the current tab is stale', async () => {
  const harness = makeHarness()
  // The visible page the user is actually looking at; resolvable by tab id.
  const attached = new FakeWebContents(9, 'https://sentry.io/issues/1/')
  harness.addTracked(attached)

  // currentBrowserTab names a tab that is no longer tracked (stale) and is not
  // in the visible set — the regression that made the harness fall through to
  // a stray owned tab instead of borrowing the visible attached page.
  const context = makeHarnessContext({
    currentBrowserTab: { tabId: '38', title: 'Stale', url: 'https://fortiguard.com/' },
    visibleBrowserTabs: [{ tabId: '9', title: 'Sentry', url: 'https://sentry.io/issues/1/' }],
  })
  const { page, created } = await harness.session.ensureActivePageWithInfo(context)

  assert.equal(created, false)
  assert.equal(page.kind, 'borrowed')
  assert.equal(page.wc.id, 9)
  assert.equal(harness.createdPages.length, 0)
})

test('a non-visible current tab does not outrank the visible attached page', async () => {
  const harness = makeHarness()
  const stale = new FakeWebContents(7, 'https://fortiguard.com/')
  const attached = new FakeWebContents(9, 'https://sentry.io/issues/1/')
  harness.addTracked(stale)
  harness.addTracked(attached)

  // Both resolve, but the current tab is not in the visible set, so the page
  // the user can actually see wins.
  const context = makeHarnessContext({
    currentBrowserTab: { tabId: '7', title: 'FortiGuard', url: 'https://fortiguard.com/' },
    visibleBrowserTabs: [{ tabId: '9', title: 'Sentry', url: 'https://sentry.io/issues/1/' }],
  })
  const { page } = await harness.session.ensureActivePageWithInfo(context)

  assert.equal(page.wc.id, 9)
  assert.equal(harness.createdPages.length, 0)
})

test('a visible current tab still wins over other visible tabs', async () => {
  const harness = makeHarness()
  const current = new FakeWebContents(7, 'https://example.com/')
  const other = new FakeWebContents(9, 'https://sentry.io/issues/1/')
  harness.addTracked(current)
  harness.addTracked(other)

  const context = makeHarnessContext({
    currentBrowserTab: { tabId: '7', title: 'Example', url: 'https://example.com/' },
    visibleBrowserTabs: [
      { tabId: '7', title: 'Example', url: 'https://example.com/' },
      { tabId: '9', title: 'Sentry', url: 'https://sentry.io/issues/1/' },
    ],
  })
  const { page } = await harness.session.ensureActivePageWithInfo(context)

  assert.equal(page.wc.id, 7)
})

test('seeding refuses the id-less Sol Core extension chat surface', async () => {
  const harness = makeHarness()
  // The prod chat host renders at pages/chat/index.html with no ?id=; it must
  // never be bound as a browser target, even via the identity fallback.
  const chatHost = new FakeWebContents(
    5,
    'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/chat/index.html',
  )
  harness.addTracked(chatHost)
  harness.mapBrowserTab(5, chatHost)

  const context = makeHarnessContext({ browserTabId: 5 })
  const { page, created } = await harness.session.ensureActivePageWithInfo(context)

  assert.equal(created, true)
  assert.equal(page.kind, 'owned')
  assert.notEqual(page.wc.id, 5)
})

test('group titles do not move existing context tabs into agent groups', async () => {
  const harness = makeHarness()
  const host = new FakeWebContents(7, 'https://example.com/')
  harness.addTracked(host)

  const context = makeHarnessContext({
    currentBrowserTab: { tabId: '7', title: 'Example', url: 'https://example.com/' },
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
  const first = await harness.session.ensureActivePage(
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

test('destroyed active page self-heals by lazily creating a replacement', async () => {
  const harness = makeHarness()
  const context = makeHarnessContext({
    browserTabId: 5,
    currentBrowserTab: { tabId: '5', title: 'New Chat', url: CHAT_SURFACE_URL },
  })
  const first = await harness.session.ensureActivePage(context)
  const firstWc = harness.tracked.get(first.wc.id)
  assert.ok(firstWc)
  firstWc.destroy()
  assert.equal(harness.session.activePage, null)

  const second = await harness.session.ensureActivePage(context)
  assert.notEqual(second, first)
  assert.equal(second.isLive(), true)
  assert.equal(harness.session.pages.size, 1)
})

test('bindWebContents reuses an existing live page for the same WebContents', async () => {
  const harness = makeHarness()
  const userTab = new FakeWebContents(21, 'https://docs.example/')
  harness.addTracked(userTab)

  const first = harness.session.bindWebContents(userTab.asWebContents())
  const second = harness.session.bindWebContents(userTab.asWebContents(), { rendererManaged: true })
  assert.equal(second, first)
  assert.equal(first.rendererManaged, true)
  assert.equal(harness.session.activePage, first)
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
    await harness.session.ensureActivePage(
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
  const page = await harness.session.ensureActivePage(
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
  // Stale context: tab id 2 claims to be tumblr, but WebContents 2 is
  // actually the newtab page (the incident the old URL-match guard caught).
  harness.addTracked(new FakeWebContents(2, 'browser-shell://chat/'))

  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    currentBrowserTab: { tabId: '2', title: 'Trending topics on Tumblr', url: 'https://www.tumblr.com/' },
  }))

  // The mismatched tab is never bound; the session creates an owned page.
  assert.equal(created, true)
  assert.equal(page.kind, 'owned')
  assert.notEqual(page.wc.id, 2)
})

test('seeding resolves context tab ids as fork-native browser tab ids first', async () => {
  const harness = makeHarness()
  // The live incident: context tab ids are browser tab ids, not WebContents
  // ids. Browser tab 7 is hosted by WebContents 50; WebContents 7 is some
  // unrelated page. A WebContents-id-only lookup finds the wrong page, fails
  // URL corroboration, and wrongly falls through to an owned page.
  const host = new FakeWebContents(50, 'https://example.com/?sidechat=seed')
  harness.addTracked(host)
  harness.mapBrowserTab(7, host)
  harness.addTracked(new FakeWebContents(7, 'https://unrelated.example/'))

  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    currentBrowserTab: { tabId: '7', title: 'Example', url: 'https://example.com/?sidechat=seed' },
  }))

  assert.equal(created, false)
  assert.equal(page.kind, 'borrowed')
  assert.equal(page.wc.id, 50)
})

test('seeding tolerates hash-only differences between context and live URL', async () => {
  const harness = makeHarness()
  harness.addTracked(new FakeWebContents(7, 'https://example.com/path?x=1'))

  const { page, created } = await harness.session.ensureActivePageWithInfo(makeHarnessContext({
    currentBrowserTab: { tabId: '7', title: 'Example', url: 'https://example.com/path?x=1#section' },
  }))

  assert.equal(created, false)
  assert.equal(page.kind, 'borrowed')
  assert.equal(page.wc.id, 7)
})

test('every session entry point notes the renderer shell for later disposal', async () => {
  const harness = makeHarness()
  const userTab = new FakeWebContents(31, 'https://docs.example/')
  harness.addTracked(userTab)

  const context = makeHarnessContext({
    currentBrowserTab: { tabId: '31', title: 'Docs', url: 'https://docs.example/' },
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

  await assert.rejects(harness.session.ensureActivePage(context), /disposed/)
  assert.equal(harness.session.pages.size, 0)
  assert.equal(harness.session.activePage, null)
  // The orphaned owned page's renderer tab is closed rather than leaked.
  assert.deepEqual(harness.releases, [{ wcId: 100, closeOwned: true }])
})
