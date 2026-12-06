import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { RestartCoordinator, type RestartView } from '../../src/main/lib/updates/restart-coordinator'

function fixture() {
  const views: Array<RestartView | null> = [], errors: unknown[] = []
  const flow = new RestartCoordinator({ publish: view => views.push(view), persistMs: 15,
    reportSaveFailure: error => errors.push(error) })
  const click = (action: 'accept' | 'cancel') => flow.action(action, flow.snapshot()!.revision)
  return { flow, views, errors, click }
}

test('concurrent requests share one warning; Cancel neither saves nor restarts', async () => {
  const f = fixture()
  const result = f.flow.start(async () => assert.fail('must not save'), 'v2')
  assert.equal(f.flow.start(async () => assert.fail('second request'), 'v3'), result)
  f.click('cancel')
  assert.equal(await result, false)
  assert.equal(f.flow.active, false)
  assert.deepEqual(f.views.map(v => v?.phase ?? null), ['confirm', null])
})

test('one affirmative decision saves once and authorizes restart without any Space votes', async () => {
  const f = fixture()
  let saves = 0
  const result = f.flow.start(async () => { saves++ })
  f.click('accept')
  f.click('accept'); f.click('cancel')
  assert.equal(await result, true)
  assert.equal(saves, 1)
  assert.equal(f.flow.committing, true)
  assert.deepEqual(f.views.map(v => v?.phase), ['confirm', 'approved'])
  f.flow.dismiss()
})

test('unresponsive persistence is bounded, aborted, and cannot veto confirmed restart', async () => {
  const f = fixture()
  let signal: AbortSignal | undefined
  const result = f.flow.start(s => { signal = s; return new Promise(() => {}) })
  f.click('accept')
  assert.equal(await result, true)
  assert.equal(signal?.aborted, true)
  assert.equal(f.errors.length, 1)
  assert.deepEqual(f.views.map(v => v?.phase), ['confirm', 'approved'])
  f.flow.dismiss()
})

test('failed saving continues with the last saved workspace, without a second warning', async () => {
  const f = fixture()
  const result = f.flow.start(async () => { throw new Error('disk full') })
  f.click('accept')
  assert.equal(await result, true)
  assert.equal(f.errors.length, 1)
  assert.deepEqual(f.views.map(v => v?.phase), ['confirm', 'approved'])
  f.flow.dismiss()
})

test('stale decisions cannot confirm a later restart attempt', async () => {
  const f = fixture()
  const first = f.flow.start(async () => {})
  const revision = f.flow.snapshot()!.revision
  f.click('cancel')
  assert.equal(await first, false)
  const second = f.flow.start(async () => assert.fail('stale action must not save'))
  f.flow.action('accept', revision)
  assert.equal(f.flow.snapshot()?.phase, 'confirm')
  f.click('cancel')
  assert.equal(await second, false)
})

test('late save from a released attempt cannot settle the next attempt', async () => {
  const f = fixture()
  let finish!: () => void
  const first = f.flow.start(() => new Promise<void>(resolve => { finish = resolve }))
  f.click('accept')
  await delay(0)
  f.flow.fail('installer unavailable')
  assert.equal(await first, false)
  const second = f.flow.start(async () => assert.fail('must not save'))
  finish()
  await delay(0)
  assert.equal(f.flow.snapshot()?.phase, 'confirm')
  f.click('cancel')
  assert.equal(await second, false)
})
