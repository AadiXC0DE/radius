import test from 'node:test'
import assert from 'node:assert/strict'
import type { WebContents } from 'electron'

import { AgentBrowserSession, type AgentBrowserSessionDeps } from '../../src/main/features/browser-harness/session/agent-browser-session.ts'
import { AgentPage } from '../../src/main/features/browser-harness/session/agent-page.ts'
import { FakeCdp, FakeWebContents, makeHarnessContext } from './helpers/session-fakes.ts'

const CHAT_SURFACE_URL = 'browser-shell://chat/?id=chat%3Aabc'

type Harness = {
  session: AgentBrowserSession
  tracked: Map<number, FakeWebContents>
  createdPages: AgentPage[]
  releases: Array<{ wcId: number; closeOwned: boolean }>
  addTracked: (wc: FakeWebContents) => void
}

function makeHarness(): Harness {
  const tracked = new Map<number, FakeWebContents>()
  const createdPages: AgentPage[] = []
  const releases: Array<{ wcId: number; closeOwned: boolean }> = []
  let nextOwnedId = 100

  const deps: AgentBrowserSessionDeps = {
    createOwnedPage: async (options) => {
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
    releaseRendererPage: async (page, options) => {
      releases.push({ wcId: page.wc.id, closeOwned: options.closeOwned })
    },
  }

  return {
    session: new AgentBrowserSession('scope-1::conv-1', deps),
    tracked,
    createdPages,
    releases,
    addTracked: (wc) => tracked.set(wc.id, wc),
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

test('active page identity survives turn end and context drift', async () => {
  const harness = makeHarness()
  const first = await harness.session.ensureActivePage(
    makeHarnessContext({
      browserTabId: 5,
      currentBrowserTab: { tabId: '5', title: 'New Chat', url: CHAT_SURFACE_URL },
      turnId: 'turn-1',
    }),
  )
  // Nothing is cleared between turns: a later turn with a different lease and
  // no usable currentBrowserTab reuses the same page.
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

test('a disposed session refuses further browsing', async () => {
  const harness = makeHarness()
  await harness.session.dispose('conversation-closed')
  await assert.rejects(
    harness.session.ensureActivePage(makeHarnessContext({})),
    /disposed/,
  )
})
