import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { RestartCoordinator, type RestartView, type RestartWindow } from '../../src/main/lib/updates/restart-coordinator'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
function fixture(count = 3) {
  let unchanged = true
  const views: Array<RestartView | null> = []
  const prepared: number[] = [], cancelled: number[] = []
  const votes = Array.from({ length: count }, () => deferred<boolean>())
  const windows: RestartWindow[] = votes.map((vote, id) => ({
    id, label: `Space ${id}`, prepare: () => { prepared.push(id); return vote.promise },
    valid: () => true, cancel: () => { cancelled.push(id); vote.resolve(false) },
  }))
  const flow = new RestartCoordinator({ publish: view => views.push(view), unchanged: () => unchanged, stallMs: 15 })
  const click = (action: 'accept' | 'cancel') => flow.action(action, flow.snapshot()!.revision)
  return { flow, windows, votes, views, prepared, cancelled, click, change: () => { unchanged = false } }
}

test('one confirmation owns concurrent requests across all Spaces; Cancel starts no unload', async () => {
  const f = fixture()
  const result = f.flow.start(f.windows, async () => assert.fail('must not save'), 'v2')
  assert.equal(f.flow.start([], async () => {}, 'v3'), result)
  f.click('cancel')
  assert.equal(await result, false)
  assert.deepEqual(f.prepared, [])
  assert.equal(f.flow.snapshot()?.phase, 'cancelled')
  f.click('accept')
  assert.equal(f.flow.active, false)
})

test('all native votes precede session persistence and installer handoff', async () => {
  const f = fixture()
  let saves = 0
  const result = f.flow.start(f.windows, async () => { saves++ })
  f.click('accept')
  assert.deepEqual(f.prepared, [0, 1, 2])
  f.votes[0].resolve(true); f.votes[1].resolve(true)
  await delay(0)
  assert.equal(saves, 0)
  assert.equal(f.flow.committing, false)
  f.votes[2].resolve(true)
  assert.equal(await result, true)
  assert.equal(saves, 1)
  assert.equal(f.flow.committing, true)
  f.flow.dismiss()
})

test('global Cancel rejects every outstanding tab prompt and retires every native preparation', async () => {
  const f = fixture()
  const result = f.flow.start(f.windows, async () => assert.fail('no save'))
  f.click('accept')
  f.votes[0].resolve(true)
  const a = f.flow.requestUnload(1, 'draft', 'Work → Draft')
  const b = f.flow.requestUnload(2, 'mail', 'Personal → Mail')
  assert.deepEqual(f.flow.snapshot()?.blockers, ['Work → Draft', 'Personal → Mail'])
  f.click('cancel')
  assert.deepEqual(await Promise.all([a, b, result]), [false, false, false])
  assert.deepEqual(f.cancelled, [0, 1, 2])
  assert.equal(f.flow.committing, false)
  f.flow.dismiss()
})

test('explicit global discard consent covers subsequent prompts only in this cohort', async () => {
  const f = fixture()
  const result = f.flow.start(f.windows, async () => {})
  f.click('accept')
  const prompt = f.flow.requestUnload(0, 'draft', 'Work → Draft')
  f.click('accept')
  assert.equal(await prompt, true)
  assert.equal(await f.flow.requestUnload(1, 'second', 'Personal → Note'), true)
  assert.equal(f.flow.requestUnload(99, 'foreign', 'Foreign window'), null)
  f.votes.forEach(v => v.resolve(true))
  assert.equal(await result, true)
  f.flow.dismiss()
  const next = f.flow.start(f.windows, async () => {})
  f.click('accept')
  const nextPrompt = f.flow.requestUnload(0, 'next', 'Work → New draft')
  assert.equal(f.flow.snapshot()?.phase, 'attention')
  f.click('cancel')
  assert.equal(await nextPrompt, false)
  assert.equal(await next, false)
  f.flow.dismiss()
})

test('a missing vote produces Wait / Cancel without forcing or inventing rejection', async () => {
  const f = fixture()
  const result = f.flow.start(f.windows, async () => {})
  f.click('accept')
  f.votes[0].resolve(true)
  await delay(30)
  assert.equal(f.flow.snapshot()?.phase, 'stalled')
  assert.deepEqual(f.flow.snapshot()?.blockers, ['Space 1', 'Space 2'])
  assert.deepEqual(f.cancelled, [])
  f.click('accept')
  assert.equal(f.flow.snapshot()?.phase, 'preparing')
  f.click('cancel')
  assert.equal(await result, false)
  f.flow.dismiss()
})

test('stale clicks cannot approve a newly displayed destructive confirmation', async () => {
  const f = fixture()
  const result = f.flow.start(f.windows, async () => {})
  const revision = f.flow.snapshot()!.revision
  f.click('accept')
  const prompt = f.flow.requestUnload(0, 'draft', 'Work → Draft')
  f.flow.action('accept', revision)
  assert.equal(f.flow.snapshot()?.phase, 'attention')
  f.click('cancel')
  assert.equal(await prompt, false)
  assert.equal(await result, false)
  f.flow.dismiss()
})

test('navigation/window changes or failed persistence abort before any close', async () => {
  for (const failure of ['changed', 'save'] as const) {
    const f = fixture()
    const result = f.flow.start(f.windows, async () => { if (failure === 'save') throw new Error('Disk full') })
    f.click('accept')
    if (failure === 'changed') f.change()
    f.votes.forEach(v => v.resolve(true))
    assert.equal(await result, false)
    assert.equal(f.flow.snapshot()?.phase, 'failed')
    assert.deepEqual(f.cancelled, [0, 1, 2])
    f.flow.dismiss()
  }
})

test('cancelling while saving aborts persistence; late completion cannot restart', async () => {
  const f = fixture()
  const saving = deferred<void>()
  let signal: AbortSignal | undefined
  const result = f.flow.start(f.windows, async s => { signal = s; await saving.promise; s.throwIfAborted() })
  f.click('accept')
  f.votes.forEach(v => v.resolve(true))
  await delay(0)
  f.click('cancel')
  assert.equal(signal?.aborted, true)
  saving.resolve()
  assert.equal(await result, false)
  await delay(0)
  assert.equal(f.flow.snapshot()?.phase, 'cancelled')
  f.flow.dismiss()
})
