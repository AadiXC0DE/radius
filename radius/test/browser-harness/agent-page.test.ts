import test from 'node:test'
import assert from 'node:assert/strict'

import {
  AGENT_PAGE_VIEWPORT,
  AgentPage,
  isSupersededNavigationAbort,
  isUsableClaimDocumentUrl,
} from '../../src/main/features/browser-harness/session/agent-page.ts'
import { FakeCdp, FakeWebContents, loadError } from './helpers/session-fakes.ts'

function makePage(overrides: { kind?: 'owned' | 'borrowed'; presentation?: 'projected' | 'headless' } = {}) {
  const wc = new FakeWebContents(11, 'about:blank')
  const cdp = new FakeCdp()
  const page = new AgentPage({
    wc: wc.asWebContents(),
    kind: overrides.kind ?? 'owned',
    presentation: overrides.presentation ?? 'projected',
    cdp,
  })
  return { wc, cdp, page }
}

test('agent page lifecycle: creating → ready → destroyed, onDestroyed fires', () => {
  const { wc, page } = makePage()
  assert.equal(page.state, 'creating')
  page.markReady()
  assert.equal(page.state, 'ready')
  assert.equal(page.isLive(), true)

  let destroyedCalls = 0
  page.onDestroyed(() => {
    destroyedCalls += 1
  })
  wc.destroy()
  assert.equal(page.state, 'destroyed')
  assert.equal(destroyedCalls, 1)

  // Late subscription on an already-destroyed page fires immediately.
  page.onDestroyed(() => {
    destroyedCalls += 1
  })
  assert.equal(destroyedCalls, 2)
})

test('goto navigates and resolves on success', async () => {
  const { wc, page } = makePage()
  page.markReady()
  await page.goto('https://example.com/', { timeoutMs: 100 })
  assert.equal(wc.getURL(), 'https://example.com/')
})

test('goto tolerates a superseded-load abort and waits for the real load', async () => {
  const { wc, cdp, page } = makePage()
  page.markReady()
  wc.loadUrlImpl = async () => {
    throw loadError(-3, 'ERR_ABORTED', 'radius://chat/')
  }
  let waited: { state?: string; timeoutMs?: number } | null = null
  cdp.waitForLoadStateImpl = async (state, timeoutMs) => {
    waited = { state, timeoutMs }
  }
  await page.goto('https://example.com/', { timeoutMs: 250 })
  assert.deepEqual(waited, { state: 'load', timeoutMs: 250 })
})

test('goto throws when the abort names the target URL itself', async () => {
  const { wc, page } = makePage()
  page.markReady()
  wc.loadUrlImpl = async () => {
    throw loadError(-3, 'ERR_ABORTED', 'https://example.com/')
  }
  await assert.rejects(page.goto('https://example.com/', { timeoutMs: 100 }), /ERR_ABORTED/)
})

test('goto throws genuine load failures instead of swallowing them', async () => {
  const { wc, page } = makePage()
  page.markReady()
  wc.loadUrlImpl = async () => {
    throw loadError(-105, 'ERR_NAME_NOT_RESOLVED', 'https://nonexistent.invalid/')
  }
  await assert.rejects(
    page.goto('https://nonexistent.invalid/', { timeoutMs: 100 }),
    /ERR_NAME_NOT_RESOLVED/,
  )
})

test('goto rethrows the settle wait timeout after a tolerated abort', async () => {
  const { wc, cdp, page } = makePage()
  page.markReady()
  wc.loadUrlImpl = async () => {
    throw loadError(-3, 'ERR_ABORTED', 'radius://chat/')
  }
  cdp.waitForLoadStateImpl = async () => {
    throw new Error('waitForLoadState timed out after 250ms.')
  }
  await assert.rejects(page.goto('https://example.com/', { timeoutMs: 250 }), /timed out/)
})

test('goto times out when the load never settles', async () => {
  const { wc, page } = makePage()
  page.markReady()
  wc.loadUrlImpl = () => new Promise(() => undefined)
  await assert.rejects(
    page.goto('https://slow.example/', { timeoutMs: 25, label: 'browser_navigate' }),
    /browser_navigate timed out after 25ms/,
  )
})

test('goto refuses a destroyed page', async () => {
  const { wc, page } = makePage()
  page.markReady()
  wc.destroy()
  await assert.rejects(page.goto('https://example.com/'), /destroyed/)
})

test('background emulation applies viewport + focus and clears on demand', async () => {
  const { wc, cdp, page } = makePage()
  page.markReady()

  await page.applyBackgroundEmulation()
  assert.equal(wc.backgroundThrottling, false)
  assert.deepEqual(cdp.sent.map((entry) => entry.method), [
    'Emulation.setDeviceMetricsOverride',
    'Emulation.setFocusEmulationEnabled',
  ])
  assert.deepEqual(cdp.sent[0]?.params, {
    width: AGENT_PAGE_VIEWPORT.width,
    height: AGENT_PAGE_VIEWPORT.height,
    deviceScaleFactor: AGENT_PAGE_VIEWPORT.deviceScaleFactor,
    mobile: false,
  })
  assert.equal(page.hasBackgroundEmulation(), true)

  await page.clearBackgroundEmulation()
  assert.deepEqual(cdp.sent.slice(2).map((entry) => entry.method), [
    'Emulation.clearDeviceMetricsOverride',
    'Emulation.setFocusEmulationEnabled',
  ])
  assert.equal(page.hasBackgroundEmulation(), false)
})

test('clearBackgroundEmulation is a no-op when emulation was never applied', async () => {
  const { cdp, page } = makePage()
  page.markReady()
  await page.clearBackgroundEmulation()
  assert.deepEqual(cdp.sent, [])
})

test('background claim waits for the restored document instead of accepting about:blank', async () => {
  const { wc, cdp, page } = makePage({ kind: 'borrowed' })
  wc.url = 'https://x.com/'
  page.markReady()
  let documentReads = 0
  cdp.evaluatePageFunctionImpl = async () => {
    documentReads += 1
    return documentReads === 1 ? 'about:blank' : 'https://x.com/home'
  }
  const waited: Array<{ state?: string; timeoutMs?: number }> = []
  cdp.waitForLoadStateImpl = async (state, timeoutMs) => {
    waited.push({ state, timeoutMs })
  }

  await page.prepareForControl({
    emulateBackground: true,
    expectedUrl: 'https://x.com/',
    timeoutMs: 100,
    pollIntervalMs: 0,
  })

  assert.equal(wc.backgroundThrottling, false)
  assert.equal(page.hasBackgroundEmulation(), true)
  assert.ok(documentReads >= 3)
  assert.equal(waited.length, 1)
  assert.equal(waited[0]?.state, 'domcontentloaded')
})

test('a restored document that is still loading at the deadline binds as pending instead of failing the claim', async () => {
  const { cdp, page } = makePage({ kind: 'borrowed' })
  page.markReady()
  // Repro (Sep 2026): origin answers after 40 s; the placeholder never gives
  // way within the 10 s budget. The claim used to throw and strand the agent.
  cdp.evaluatePageFunctionImpl = async () => 'about:blank'

  await page.prepareForControl({
    expectedUrl: 'https://slow.example/',
    timeoutMs: 60,
    pollIntervalMs: 0,
  })

  assert.equal(page.restoredDocumentPending, true)

  cdp.evaluatePageFunctionImpl = async () => 'https://slow.example/'
  cdp.waitForLoadStateImpl = async () => {}
  await page.prepareForControl({ expectedUrl: 'https://slow.example/', timeoutMs: 60, pollIntervalMs: 0 })
  assert.equal(page.restoredDocumentPending, false)
})

test('native restored claim does not apply headless device metrics by default', async () => {
  const { cdp, page } = makePage({ kind: 'borrowed' })
  page.markReady()
  cdp.evaluatePageFunctionImpl = async () => 'https://x.com/home'

  await page.prepareForControl({
    expectedUrl: 'https://x.com/',
    timeoutMs: 100,
    pollIntervalMs: 0,
  })

  assert.equal(page.hasBackgroundEmulation(), false)
  assert.deepEqual(cdp.sent, [])
})

test('claim document readiness accepts external redirects but rejects restore placeholders', () => {
  assert.equal(isUsableClaimDocumentUrl('about:blank', 'https://x.com/'), false)
  assert.equal(isUsableClaimDocumentUrl('browser-shell://newtab/', 'https://x.com/'), false)
  assert.equal(isUsableClaimDocumentUrl('https://x.com/home', 'https://x.com/'), true)
  assert.equal(isUsableClaimDocumentUrl('https://www.reddit.com/?js_challenge=1', 'https://reddit.com/'), true)
  assert.equal(isUsableClaimDocumentUrl('https://example.com/', 'https://x.com/'), false)
})

test('promote and demote delegate to the presenter and track presentation', async () => {
  const wc = new FakeWebContents(12)
  const cdp = new FakeCdp()
  const calls: string[] = []
  const page = new AgentPage({
    wc: wc.asWebContents(),
    kind: 'owned',
    presentation: 'headless',
    cdp,
    presenter: {
      project: async () => {
        calls.push('project')
        return true
      },
      conceal: async () => {
        calls.push('conceal')
      },
    },
  })
  page.markReady()

  await page.promote()
  assert.equal(page.presentation, 'projected')
  await page.promote()
  assert.deepEqual(calls, ['project'])

  await page.demote()
  assert.equal(page.presentation, 'headless')
  assert.deepEqual(calls, ['project', 'conceal'])
})

test('promote stays headless when the presenter degrades', async () => {
  const wc = new FakeWebContents(13)
  const page = new AgentPage({
    wc: wc.asWebContents(),
    kind: 'owned',
    presentation: 'headless',
    cdp: new FakeCdp(),
    presenter: {
      project: async () => false,
      conceal: async () => undefined,
    },
  })
  page.markReady()
  await page.promote()
  assert.equal(page.presentation, 'headless')
})

test('isSupersededNavigationAbort matches only foreign-URL aborts', () => {
  assert.equal(
    isSupersededNavigationAbort(loadError(-3, 'ERR_ABORTED', 'radius://chat/'), 'https://example.com/'),
    true,
  )
  assert.equal(
    isSupersededNavigationAbort(loadError(-3, 'ERR_ABORTED', 'https://example.com/#frag'), 'https://example.com/'),
    false,
  )
  assert.equal(
    isSupersededNavigationAbort(loadError(-105, 'ERR_NAME_NOT_RESOLVED', 'https://x.invalid/'), 'https://x.invalid/'),
    false,
  )
  assert.equal(isSupersededNavigationAbort(new Error('plain'), 'https://example.com/'), false)
  // An abort with no URL info cannot be proven genuine — tolerated.
  const bare = new Error('aborted') as Error & { errno: number }
  bare.errno = -3
  assert.equal(isSupersededNavigationAbort(bare, 'https://example.com/'), true)
})

test('background input emulation disables throttling and focus-emulates without device metrics', async () => {
  const { wc, cdp, page } = makePage({ kind: 'borrowed' })
  page.markReady()
  await page.applyBackgroundInputEmulation()
  assert.equal(wc.backgroundThrottling, false)
  assert.equal(page.hasBackgroundInputEmulation(), true)
  assert.equal(page.hasBackgroundEmulation(), false)
  assert.ok(cdp.sent.some((entry) => entry.method === 'Emulation.setFocusEmulationEnabled'))
  assert.ok(!cdp.sent.some((entry) => entry.method === 'Emulation.setDeviceMetricsOverride'))
  await page.clearBackgroundEmulation()
  assert.equal(page.hasBackgroundInputEmulation(), false)
  assert.equal(wc.backgroundThrottling, true)
})
