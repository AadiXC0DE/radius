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
      targetId: null,
      targetWebContentsId: null,
    },
    tabId: '3',
    browserTabId: '42',
    browserWindowId: '1',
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
  const seen: number[] = []
  const p = providers({
    browserTabTarget: (browserTabId) => {
      seen.push(browserTabId)
      return native.asWebContents()
    },
    candidates: () => [new FakeWebContents(3).asWebContents()],
  })

  const resolved = await resolveOwnedPageWebContents(snapshot(), p)
  assert.equal(resolved.id, 99)
  assert.deepEqual(seen, [42])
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

test('falls back to a unique fork-identity candidate', async () => {
  const carrier = new FakeWebContents(7, 'https://linear.app/acme') as FakeWebContents & { browserTabId?: number }
  carrier.browserTabId = 42
  const byIdentity = await resolveOwnedPageWebContents(
    snapshot(),
    providers({ candidates: () => [carrier.asWebContents(), new FakeWebContents(8).asWebContents()] }),
  )
  assert.equal(byIdentity.id, 7)
})

test('a tracked candidate without an exposed identity is never bound by URL alone', async () => {
  // Same-site URL, right number, but no fork identity: the lenient URL rule
  // applies only to the fork's own browser-tab lookup result.
  const lookalike = new FakeWebContents(42, 'https://linear.app/acme/issues')
  const resolved = resolveOwnedPageWebContents(
    snapshot(),
    providers({ candidates: () => [lookalike] }),
    { attempts: 2, delayMs: 0 },
  )
  await assert.rejects(resolved, /no matching WebContents appeared/)
})

test('a candidate is never resolved by a bare WebContents id', async () => {
  // A tab has one id, so a WebContents whose id merely equals the renderer
  // tab handle but carries no matching browser tab identity is not the tab.
  const sameNumber = new FakeWebContents(3, 'https://linear.app/acme')
  await assert.rejects(
    resolveOwnedPageWebContents(
      snapshot(),
      providers({ candidates: () => [sameNumber.asWebContents()] }),
      { attempts: 1 },
    ),
    /no matching WebContents appeared/,
  )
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
      snapshot(),
      providers({ candidates: () => [a.asWebContents(), b.asWebContents()] }),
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

// --- corroboration: identity beats URL; same-site redirects and the initial blank document pass; other sites do not ---

test('resolves a tab whose fork identity matches even though the page redirected off the snapshot URL', async () => {
  const redirected = new FakeWebContents(99, 'https://sfbay.craigslist.org/search/sss')
  Object.assign(redirected, { browserTabId: 42 })
  const p = providers({ browserTabTarget: () => redirected.asWebContents() })
  const resolved = await resolveOwnedPageWebContents(snapshot({ url: 'https://craigslist.org/' }), p, { attempts: 1 })
  assert.equal(resolved.id, 99)
})

test('resolves a same-site redirect when the candidate carries no fork identity', async () => {
  const redirected = new FakeWebContents(99, 'https://www.ups.com/us/en/home')
  const p = providers({ browserTabTarget: () => redirected.asWebContents() })
  const resolved = await resolveOwnedPageWebContents(snapshot({ url: 'https://ups.com/' }), p, { attempts: 1 })
  assert.equal(resolved.id, 99)
})

test('resolves a fresh tab still on its initial empty document', async () => {
  const blank = new FakeWebContents(99, 'about:blank')
  const p = providers({ browserTabTarget: () => blank.asWebContents() })
  const resolved = await resolveOwnedPageWebContents(snapshot({ url: 'https://example.com/start' }), p, { attempts: 1 })
  assert.equal(resolved.id, 99)
})

test('refuses a candidate on another site when it carries no fork identity', async () => {
  const other = new FakeWebContents(99, 'https://unrelated.example/')
  const p = providers({ browserTabTarget: () => other.asWebContents() })
  await assert.rejects(
    () => resolveOwnedPageWebContents(snapshot({ url: 'https://example.com/start' }), p, { attempts: 2, delayMs: 0 }),
    /no matching WebContents appeared/,
  )
})

test('refuses a candidate whose fork identity names a different tab even when the URL matches', async () => {
  const impostor = new FakeWebContents(99, 'https://linear.app/acme')
  Object.assign(impostor, { browserTabId: 7 })
  const p = providers({ browserTabTarget: () => impostor.asWebContents() })
  await assert.rejects(
    () => resolveOwnedPageWebContents(snapshot(), p, { attempts: 2, delayMs: 0 }),
    /no matching WebContents appeared/,
  )
})

test('registrableSite folds subdomains and handles two-level ccTLD registries', async () => {
  const { registrableSite, urlCorroborates } = await import('../../src/main/features/browser-harness/session/page-factory.ts')
  assert.equal(registrableSite('https://sfbay.craigslist.org/search'), 'craigslist.org')
  assert.equal(registrableSite('https://www.ups.com/us/en/home'), 'ups.com')
  assert.equal(registrableSite('https://shop.example.co.uk/x'), 'example.co.uk')
  assert.equal(registrableSite('http://127.0.0.1:5000/plain'), '127.0.0.1')
  assert.equal(urlCorroborates('http://127.0.0.1:5000/plain?from=redirect', 'http://127.0.0.1:5000/redirect'), true)
  assert.equal(urlCorroborates('https://unrelated.example/', 'https://example.com/'), false)
})
