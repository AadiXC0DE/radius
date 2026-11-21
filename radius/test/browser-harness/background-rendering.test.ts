import test from 'node:test'
import assert from 'node:assert/strict'
import { acquireBackgroundRendering } from '../../src/main/features/browser-harness/session/background-rendering.ts'
import { AgentPage } from '../../src/main/features/browser-harness/session/agent-page.ts'
import { FakeCdp, FakeWebContents } from './helpers/session-fakes.ts'

test('native rendering claims preserve scheduler throttling through acquire and release', () => {
  const wc = new FakeWebContents(805)
  let released = false
  Object.assign(wc, {
    getBackgroundThrottling: () => true,
    setBackgroundThrottling: () => { throw new Error('Native capture must preserve lifecycle visibility') },
    _acquireBackgroundRendering: () => 1,
    _releaseBackgroundRendering: () => { released = true; return true },
  })
  acquireBackgroundRendering(wc.asWebContents())()
  assert.equal(released, true)
})

test('overlapping controllers release only their own rendering lease and restore original throttling', () => {
  const wc = new FakeWebContents(801)
  wc.setBackgroundThrottling(false)
  let acquires = 0
  const releases: number[] = []
  Object.assign(wc, {
    getBackgroundThrottling: () => false,
    _acquireBackgroundRendering: () => ++acquires,
    _releaseBackgroundRendering: (id: number) => { releases.push(id); return true },
  })
  const first = acquireBackgroundRendering(wc.asWebContents())
  const second = acquireBackgroundRendering(wc.asWebContents())
  assert.equal(acquires, 1)
  first(); first()
  assert.deepEqual(releases, [])
  second()
  assert.deepEqual(releases, [1])
  assert.equal(wc.backgroundThrottling, false)
})

test('release queued during claim waits for emulation and restores policy', async () => {
  const wc = new FakeWebContents(802)
  const cdp = new FakeCdp()
  let finish!: () => void
  cdp.sendJson = async () => { await new Promise<void>((resolve) => { finish = resolve }) }
  const page = new AgentPage({ wc: wc.asWebContents(), cdp, kind: 'borrowed', presentation: 'projected' })
  const applied = page.applyBackgroundInputEmulation()
  await new Promise((resolve) => setImmediate(resolve))
  const released = page.releaseBackgroundControl()
  finish()
  await applied
  await new Promise((resolve) => setImmediate(resolve))
  finish()
  await released
  assert.equal(wc.backgroundThrottling, true)
  assert.equal(page.hasBackgroundInputEmulation(), false)
})

test('destroyed targets release bookkeeping without calling a dead native object', () => {
  const wc = new FakeWebContents(803)
  const release = acquireBackgroundRendering(wc.asWebContents())
  wc.destroy()
  wc.setBackgroundThrottling = () => { throw new Error('dead native object') }
  assert.doesNotThrow(release)
})

test('overlapping page wrappers share emulation ownership and serialize the final cleanup', async () => {
  const wc = new FakeWebContents(804)
  const cdp = new FakeCdp()
  const first = new AgentPage({ wc: wc.asWebContents(), cdp, kind: 'owned', presentation: 'projected' })
  const second = new AgentPage({ wc: wc.asWebContents(), cdp, kind: 'borrowed', presentation: 'projected' })
  await first.applyBackgroundEmulation()
  await second.applyBackgroundInputEmulation()
  await first.releaseBackgroundControl()
  assert.equal(wc.backgroundThrottling, false)
  assert.equal(second.hasBackgroundEmulation(), true)
  assert.equal(cdp.sent.some(call => call.method === 'Emulation.clearDeviceMetricsOverride'), false)
  await second.releaseBackgroundControl()
  assert.equal(wc.backgroundThrottling, true)
  assert.equal(cdp.sent.filter(call => call.method === 'Emulation.clearDeviceMetricsOverride').length, 1)
  assert.equal(first.hasBackgroundEmulation(), false)
})

test('a page collects network data only while it holds control of its tab', async () => {
  const wc = new FakeWebContents(806)
  const cdp = new FakeCdp()
  const log: string[] = []
  Object.assign(cdp, {
    acquireNetworkCollection: async () => {
      log.push('acquire')
      return async () => { log.push('release') }
    },
  })
  const page = new AgentPage({ wc: wc.asWebContents(), cdp, kind: 'borrowed', presentation: 'projected' })
  // Wrapping a tab is not control yet.
  assert.deepEqual(log, [])
  await page.acquireBackgroundControl()
  await page.acquireBackgroundControl()
  assert.deepEqual(log, ['acquire'])
  await page.releaseBackgroundControl()
  await page.releaseBackgroundControl()
  assert.deepEqual(log, ['acquire', 'release'])
  // The next turn's resume takes it again; detaching lets go.
  await page.acquireBackgroundControl()
  await page.detachCdp()
  assert.deepEqual(log, ['acquire', 'release', 'acquire', 'release'])
})

test('a claim starts collecting before it waits for the document, and a release during the start wins', async () => {
  const wc = new FakeWebContents(807)
  const cdp = new FakeCdp()
  const log: string[] = []
  let started!: () => void
  Object.assign(cdp, {
    acquireNetworkCollection: async () => {
      log.push('acquire')
      await new Promise<void>((resolve) => { started = resolve })
      return async () => { log.push('release') }
    },
    evaluatePageFunction: async () => {
      log.push('read document')
      return 'https://example.test/'
    },
  })
  const page = new AgentPage({ wc: wc.asWebContents(), cdp, kind: 'borrowed', presentation: 'projected' })
  const claim = page.prepareForControl({ timeoutMs: 200, pollIntervalMs: 10 })
  await new Promise((resolve) => setImmediate(resolve))
  // The claim has not looked at the document yet: collection comes first.
  assert.deepEqual(log, ['acquire'])
  started()
  await claim
  assert.equal(log[1], 'read document')
  await page.releaseBackgroundControl()
  assert.deepEqual(log.filter((entry) => entry !== 'read document'), ['acquire', 'release'])

  // Released while the next claim's hold is still starting (a claim is not
  // queued behind releases): the late hold is given straight back.
  log.length = 0
  const reclaim = page.prepareForControl({ timeoutMs: 200, pollIntervalMs: 10 })
  await new Promise((resolve) => setImmediate(resolve))
  await page.releaseBackgroundControl()
  assert.deepEqual(log, ['acquire'])
  started()
  await reclaim
  assert.deepEqual(log.filter((entry) => entry !== 'read document'), ['acquire', 'release'])
  await page.releaseBackgroundControl()
  assert.deepEqual(log.filter((entry) => entry !== 'read document'), ['acquire', 'release'])
})
