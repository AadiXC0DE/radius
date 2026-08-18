import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createVerifyFacade,
  type BrowserRunVerificationEntry,
} from '../../src/main/features/browser-harness/user-runtime/facades/verify.ts'
import { getBrowserRunSession } from '../../src/main/features/browser-harness/user-runtime/sandbox/session.ts'
import { makeHarnessContext } from './helpers/session-fakes.ts'

// Minimal WebContents stand-in: the facade only reads getURL/getTitle.
function fakeWc(url: string, title = 'Title') {
  return { getURL: () => url, getTitle: () => title } as never
}

function makeFacade(signal?: AbortSignal) {
  const ledger: BrowserRunVerificationEntry[] = []
  const facade = createVerifyFacade({
    wc: fakeWc('https://example.test/page'),
    captureScreenshot: async () => ({}),
    compactObserve: async () => ({ url: 'https://example.test/page' }),
    recordCheckpoint: (entry) => ledger.push(entry),
    signal,
  })
  return { facade, ledger }
}

test('session carries a cell epoch and stale-notice buffer shared across cells', () => {
  const context = makeHarnessContext({ scopeId: 'fence-scope', conversationId: 'fence-conv' })
  const first = getBrowserRunSession(context)
  assert.equal(first.cellEpoch, 0)
  assert.deepEqual(first.staleCellNotices, [])

  // The next cell sees the same fence objects — that is what lets a newer
  // cell's start mark an older cell's continuations stale.
  first.cellEpoch += 1
  first.staleCellNotices.push('blocked release')
  const second = getBrowserRunSession(context)
  assert.equal(second.cellEpoch, 1)
  assert.deepEqual(second.staleCellNotices, ['blocked release'])
})

test('aborted signal stops assertion polling with a labeled failure instead of retrying', async () => {
  const controller = new AbortController()
  controller.abort(new Error('cell timed out'))
  const { facade } = makeFacade(controller.signal)

  const started = Date.now()
  // Generous matcher timeout: without the abort check this would poll ~4s.
  const result = await facade.expect(
    { isVisible: async () => false, count: async () => 0 },
    { timeout: 4_000 },
  ).toBeVisible()
  const elapsed = Date.now() - started

  assert.equal(result.ok, false)
  assert.match(String(result.message), /polling aborted/)
  assert.ok(elapsed < 1_000, `aborted polling should return immediately, took ${elapsed}ms`)
})

test('abort mid-poll ends retrying at the next evaluation boundary', async () => {
  const controller = new AbortController()
  const { facade } = makeFacade(controller.signal)

  let evaluations = 0
  const promise = facade.expect(
    {
      isVisible: async () => {
        evaluations += 1
        if (evaluations === 2) controller.abort(new Error('cell timed out'))
        return false
      },
    },
    { timeout: 30_000 },
  ).toBeVisible()

  const result = await promise
  assert.equal(result.ok, false)
  // One evaluation before the abort, one that triggered it — but no 30s retry tail.
  assert.ok(evaluations <= 3, `polling kept evaluating after abort (${evaluations} evaluations)`)
})

test('checkpoint refuses to run once the owning cell has ended', async () => {
  const controller = new AbortController()
  controller.abort(new Error('cell timed out'))
  const { facade, ledger } = makeFacade(controller.signal)

  await assert.rejects(
    facade.checkpoint({ claim: 'late checkpoint', assert: [], decisive: true }),
    /cell ended before this checkpoint ran/,
  )
  // Nothing may reach the ledger — a late decisive checkpoint must not satisfy
  // the release gate the current cell is negotiating with.
  assert.equal(ledger.length, 0)
})

// --- deadline extension + grace-settle ---

import { ExtendableCellDeadline, settleWithin } from '../../src/main/features/browser-harness/user-runtime/cell-deadline.ts'

test('checkpoint start requests deadline runway via extendDeadline', async () => {
  const extensions: number[] = []
  const ledger: BrowserRunVerificationEntry[] = []
  const facade = createVerifyFacade({
    wc: fakeWc('https://example.test/page'),
    captureScreenshot: async () => ({}),
    compactObserve: async () => ({}),
    recordCheckpoint: (entry) => ledger.push(entry),
    extendDeadline: (ms) => extensions.push(ms),
  })
  await facade.checkpoint({ claim: 'runway request', assert: [] })
  assert.equal(extensions.length, 1)
  assert.ok(extensions[0] >= 10_000, `checkpoint budget should be generous, got ${extensions[0]}`)
  assert.equal(ledger.length, 1)
})

test('extendable deadline grants runway but never past the hard cap', () => {
  const now = 1_000_000
  const deadline = new ExtendableCellDeadline(5_000, 20_000, now)
  assert.equal(deadline.remainingMs(now), 5_000)

  // Extension pushes the deadline out relative to "now".
  deadline.extend(15_000, now + 4_000)
  assert.equal(deadline.remainingMs(now + 4_000), 15_000)

  // Requests beyond the cap clamp to startedAt + timeoutMs + maxExtensionMs.
  deadline.extend(60_000, now + 5_000)
  assert.equal(deadline.remainingMs(now + 5_000), 20_000)

  // Extensions never move the deadline backwards.
  deadline.extend(0, now + 6_000)
  assert.equal(deadline.remainingMs(now + 6_000), 19_000)
})

test('settleWithin reports natural resolution inside the grace window', async () => {
  const value = new Promise((resolve) => setTimeout(() => resolve('late but done'), 50))
  const outcome = await settleWithin(value, 1_000)
  assert.deepEqual(outcome, { settled: 'resolved', value: 'late but done' })
})

test('settleWithin reports rejection and pending without throwing', async () => {
  const failing = new Promise((_resolve, reject) => setTimeout(() => reject(new Error('cell blew up')), 20))
  const rejected = await settleWithin(failing, 1_000)
  assert.equal(rejected.settled, 'rejected')

  const stuck = new Promise(() => {})
  const pending = await settleWithin(stuck, 50)
  assert.deepEqual(pending, { settled: 'pending' })
})

test('checkpoint aborted mid-evaluation refuses to record rather than logging a hollow result', async () => {
  const controller = new AbortController()
  const ledger: BrowserRunVerificationEntry[] = []
  const facade = createVerifyFacade({
    wc: fakeWc('https://example.test/page'),
    captureScreenshot: async () => ({}),
    compactObserve: async () => ({}),
    recordCheckpoint: (entry) => ledger.push(entry),
    signal: controller.signal,
  })
  // The assertion is a thunk so the abort fires while the checkpoint is
  // evaluating (not before it starts), simulating the runner pulling the plug
  // mid-poll.
  await assert.rejects(
    facade.checkpoint({
      claim: 'cut down mid-flight',
      assert: [() => {
        controller.abort(new Error('cell timed out'))
        return { ok: false, matcher: 'custom', target: 'x', actual: null }
      }],
      decisive: true,
    }),
    /cell ended while this checkpoint was evaluating/,
  )
  assert.equal(ledger.length, 0)
})
