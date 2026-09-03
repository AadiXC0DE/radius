import test from 'node:test'
import assert from 'node:assert/strict'

import type { AgentTabSnapshot } from '../../src/shared/tabs/agent-tabs.ts'
import {
  rendererTabIdentity,
  resolveOwnedPageWebContents,
  type OwnedPageResolveProviders,
} from '../../src/main/features/browser-harness/session/page-factory.ts'
import { FakeWebContents } from './helpers/session-fakes.ts'

function snapshot(overrides: Partial<AgentTabSnapshot> = {}): AgentTabSnapshot {
  return {
    identity: {
      tabId: '3',
      browserTabId: '42',
      browserWindowId: '1',
      rendererWebContentsId: 3,
      targetId: null,
      targetWebContentsId: null,
    },
    tabId: '3',
    browserTabId: '42',
    browserWindowId: '1',
    webContentsId: 3,
    targetId: null,
    title: 'New Tab',
    url: 'https://linear.app/acme',
    active: false,
    ownership: 'owned',
    groupId: 'agent-group',
    control: { status: 'unresolved', reason: 'renderer snapshot' },
    ...overrides,
  }
}

function providers(overrides: Partial<OwnedPageResolveProviders> = {}): OwnedPageResolveProviders & { slept: number[] } {
  const slept: number[] = []
  return {
    browserTabTarget: () => null,
    rendererTarget: () => null,
    candidates: () => [],
    sleep: async (ms: number) => {
      slept.push(ms)
    },
    slept,
    ...overrides,
  }
}

test('resolves via the fork-native browserTabId lookup first', async () => {
  const native = new FakeWebContents(99, 'https://linear.app/acme')
  const seen: Array<{ browserTabId: number; browserWindowId: number | null }> = []
  const p = providers({
    browserTabTarget: (browserTabId, browserWindowId) => {
      seen.push({ browserTabId, browserWindowId })
      return native.asWebContents()
    },
    candidates: () => [new FakeWebContents(3).asWebContents()],
  })

  const resolved = await resolveOwnedPageWebContents(snapshot(), p)
  assert.equal(resolved.id, 99)
  assert.deepEqual(seen, [{ browserTabId: 42, browserWindowId: 1 }])
  assert.deepEqual(p.slept, [])
})

test('authoritative native browser-tab lookup tolerates a post-open redirect', async () => {
  const redirected = new FakeWebContents(99, 'https://linear.app/login') as FakeWebContents & { browserTabId?: number }
  redirected.browserTabId = 42
  const resolved = await resolveOwnedPageWebContents(
    snapshot({ url: 'https://linear.app/' }),
    providers({ browserTabTarget: () => redirected.asWebContents() }),
    { attempts: 1 },
  )
  assert.equal(resolved.id, 99)
})

test('rejects an uncorroborated native lookup collision with no browser identity', async () => {
  const chat = new FakeWebContents(99, 'radius://chat/?id=chat%3Aother')
  await assert.rejects(
    resolveOwnedPageWebContents(
      snapshot(),
      providers({ browserTabTarget: () => chat.asWebContents() }),
      { attempts: 1 },
    ),
    /no matching WebContents appeared/,
  )
})

test('falls back to a unique fork-identity candidate, then the renderer id', async () => {
  const carrier = new FakeWebContents(7, 'https://linear.app/acme') as FakeWebContents & { browserTabId?: number }
  carrier.browserTabId = 42
  const byIdentity = await resolveOwnedPageWebContents(
    snapshot(),
    providers({ candidates: () => [carrier.asWebContents(), new FakeWebContents(8).asWebContents()] }),
  )
  assert.equal(byIdentity.id, 7)

  const rendererMatch = new FakeWebContents(3, 'https://linear.app/acme')
  const byRendererId = await resolveOwnedPageWebContents(
    snapshot(),
    providers({ candidates: () => [rendererMatch.asWebContents()] }),
  )
  assert.equal(byRendererId.id, 3)
})

test('resolves a cold materialized background tab directly by renderer WebContents id', async () => {
  const cold = new FakeWebContents(3, 'https://linear.app/acme')
  const resolved = await resolveOwnedPageWebContents(
    snapshot(),
    providers({ rendererTarget: (id) => id === 3 ? cold.asWebContents() : null }),
    { attempts: 1 },
  )
  assert.equal(resolved.id, 3)
})

test('exact renderer WebContents identity tolerates a redirect before native registration', async () => {
  const redirected = new FakeWebContents(3, 'https://linear.app/login')
  const resolved = await resolveOwnedPageWebContents(
    snapshot({ url: 'https://linear.app/acme' }),
    providers({ rendererTarget: (id) => id === 3 ? redirected.asWebContents() : null }),
    { attempts: 1 },
  )
  assert.equal(resolved.id, 3)
})

test('retries the registration race and resolves once the WebContents appears', async () => {
  const lateArrival = new FakeWebContents(99, 'https://linear.app/acme')
  let calls = 0
  const p = providers({
    browserTabTarget: () => {
      calls += 1
      return calls >= 3 ? lateArrival.asWebContents() : null
    },
  })

  const resolved = await resolveOwnedPageWebContents(snapshot(), p, { attempts: 5, delayMs: 10 })
  assert.equal(resolved.id, 99)
  assert.deepEqual(p.slept, [10, 10])
})

test('throws after exhausting attempts instead of guessing', async () => {
  const p = providers()
  await assert.rejects(
    resolveOwnedPageWebContents(snapshot(), p, { attempts: 3, delayMs: 5 }),
    /no matching WebContents appeared/,
  )
  assert.equal(p.slept.length, 2)
})

test('never resolves a destroyed WebContents', async () => {
  const dead = new FakeWebContents(99)
  dead.destroy()
  await assert.rejects(
    resolveOwnedPageWebContents(
      snapshot(),
      providers({ browserTabTarget: () => dead.asWebContents() }),
      { attempts: 1 },
    ),
    /no matching WebContents appeared/,
  )
})

test('ambiguous fork-identity matches are not trusted', async () => {
  const a = new FakeWebContents(7, 'https://linear.app/acme') as FakeWebContents & { browserTabId?: number }
  const b = new FakeWebContents(8, 'https://linear.app/acme') as FakeWebContents & { browserTabId?: number }
  a.browserTabId = 42
  b.browserTabId = 42
  await assert.rejects(
    resolveOwnedPageWebContents(
      snapshot({ identity: { ...snapshot().identity, rendererWebContentsId: null }, webContentsId: 0 }),
      providers({ candidates: () => [a.asWebContents(), b.asWebContents()] }),
      { attempts: 1 },
    ),
    /no matching WebContents appeared/,
  )
})

test('rejects a renderer-id collision whose live URL belongs to another WebContents', async () => {
  const extensionPage = new FakeWebContents(3, 'chrome-extension://example/offscreen.html')
  await assert.rejects(
    resolveOwnedPageWebContents(
      snapshot({ identity: { ...snapshot().identity, rendererWebContentsId: null } }),
      providers({
        rendererTarget: () => extensionPage.asWebContents(),
        candidates: () => [extensionPage.asWebContents()],
      }),
      { attempts: 1 },
    ),
    /no matching WebContents appeared/,
  )
})

test('rejects a renderer-id candidate with a contradictory browser-tab identity', async () => {
  const wrongTab = new FakeWebContents(3, 'https://linear.app/acme') as FakeWebContents & { browserTabId?: number }
  wrongTab.browserTabId = 99
  await assert.rejects(
    resolveOwnedPageWebContents(
      snapshot(),
      providers({ candidates: () => [wrongTab.asWebContents()] }),
      { attempts: 1 },
    ),
    /no matching WebContents appeared/,
  )
})

test('rendererTabIdentity prefers the identity block', () => {
  assert.deepEqual(rendererTabIdentity(snapshot()), { tabId: '3', browserTabId: '42' })
  const flat = snapshot()
  delete (flat as { identity?: unknown }).identity
  assert.deepEqual(rendererTabIdentity(flat), { tabId: '3', browserTabId: '42' })

  assert.deepEqual(rendererTabIdentity(snapshot({
    favicon: 'https://abs.twimg.com/favicons/twitter.3.ico',
  })), {
    tabId: '3',
    browserTabId: '42',
    favicon: 'https://abs.twimg.com/favicons/twitter.3.ico',
  })
})
