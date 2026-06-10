import test from 'node:test'
import assert from 'node:assert/strict'
import type { WebContents } from 'electron'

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
    url: 'browser-shell://chat/',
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
  const native = new FakeWebContents(99, 'browser-shell://chat/')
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

test('falls back to a unique fork-identity candidate, then the renderer id', async () => {
  const carrier = new FakeWebContents(7) as FakeWebContents & { browserTabId?: number }
  carrier.browserTabId = 42
  const byIdentity = await resolveOwnedPageWebContents(
    snapshot(),
    providers({ candidates: () => [carrier.asWebContents(), new FakeWebContents(8).asWebContents()] }),
  )
  assert.equal(byIdentity.id, 7)

  const rendererMatch = new FakeWebContents(3)
  const byRendererId = await resolveOwnedPageWebContents(
    snapshot(),
    providers({ candidates: () => [rendererMatch.asWebContents()] }),
  )
  assert.equal(byRendererId.id, 3)
})

test('retries the registration race and resolves once the WebContents appears', async () => {
  const lateArrival = new FakeWebContents(99)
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
  const a = new FakeWebContents(7) as FakeWebContents & { browserTabId?: number }
  const b = new FakeWebContents(8) as FakeWebContents & { browserTabId?: number }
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

test('rendererTabIdentity prefers the identity block', () => {
  assert.deepEqual(rendererTabIdentity(snapshot()), { tabId: '3', browserTabId: '42' })
  const flat = snapshot()
  delete (flat as { identity?: unknown }).identity
  assert.deepEqual(rendererTabIdentity(flat), { tabId: '3', browserTabId: '42' })
})
