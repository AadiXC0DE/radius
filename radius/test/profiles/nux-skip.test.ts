import assert from 'node:assert/strict'
import test from 'node:test'
import { createNuxSkipController } from '../../src/main/features/nux/nux-skip'

function fixture() {
  let authenticated = false
  let expiresAt: number | null = Date.now() + 60_000
  let authBusy = false
  let unavailable = false
  let settle = async () => {}
  const events: string[] = []
  const controller = createNuxSkipController({
    authBusy: () => authBusy,
    getSession: async () => { events.push('session'); if (unavailable) throw new Error('unavailable'); return { authenticated, expiresAt } },
    showAuth: () => { events.push('auth') },
    settleOptionalSetup: async () => { events.push('settle'); await settle() },
    complete: async () => { events.push('complete') },
    showError: () => { events.push('error') },
  })
  return { controller, events, auth: (value: boolean) => { authenticated = value },
    busy: (value: boolean) => { authBusy = value }, unavailable: () => { unavailable = true },
    expiry: (value: number | null) => { expiresAt = value },
    settle: (value: () => Promise<void>) => { settle = value } }
}

for (const phase of ['splash', 'intro', 'auth', 'verify-email', 'welcome', 'postcard', 'subscription', 'import', 'import-result', 'appearance', 'password-setup', 'privacy', 'default-browser', 'stamp']) {
  test(`Skip cannot bypass required auth from ${phase}`, async () => {
    const f = fixture()
    await f.controller.request()
    assert.deepEqual(f.events, ['session', 'auth'])
    assert.equal(f.controller.requested(), true)
    f.auth(true)
    await f.controller.request()
    assert.deepEqual(f.events.slice(2), ['session', 'settle', 'session', 'complete'])
  })
}

test('Skip during auth keeps the request for successful auth without resubmission', async () => {
  const f = fixture(); f.busy(true)
  await f.controller.request()
  assert.deepEqual(f.events, [])
  assert.equal(f.controller.requested(), true)
  f.busy(false); f.auth(true)
  await f.controller.request()
  assert.equal(f.events.at(-1), 'complete')
})

test('Skip drains active optional work, coalesces clicks, and checks auth again', async () => {
  const f = fixture(); f.auth(true)
  let release!: () => void
  f.settle(() => new Promise<void>(resolve => { release = resolve }))
  const pending = f.controller.request()
  await Promise.resolve(); await Promise.resolve()
  const duplicate = f.controller.request()
  assert.deepEqual(f.events, ['session', 'settle'])
  f.auth(false); release(); await pending; await duplicate
  assert.deepEqual(f.events, ['session', 'settle', 'session', 'auth'])
})

test('Closing/restarting a session invalidates delayed skip work', async () => {
  const f = fixture(); f.auth(true)
  let release!: () => void
  f.settle(() => new Promise<void>(resolve => { release = resolve }))
  const pending = f.controller.request()
  await Promise.resolve(); await Promise.resolve()
  f.controller.reset(); release(); await pending
  assert.equal(f.controller.requested(), false)
  assert.ok(!f.events.includes('complete'))
})

test('Unavailable session fails closed and remains retryable', async () => {
  const f = fixture(); f.unavailable()
  await f.controller.request()
  assert.deepEqual(f.events, ['session', 'error'])
  assert.ok(!f.events.includes('complete'))
})

for (const expiresAt of [0, Date.now() - 1, null, NaN, Infinity]) {
  test(`Retained authenticated session with unconfirmed expiry ${expiresAt} cannot skip auth`, async () => {
    const f = fixture(); f.auth(true); f.expiry(expiresAt)
    await f.controller.request()
    assert.deepEqual(f.events, ['session', 'error'])
    // A refresh outage is not sign-out: no credential mutation or auth redirect.
    f.expiry(Date.now() + 60_000)
    await f.controller.request()
    assert.equal(f.events.at(-1), 'complete')
  })
}

test('Session expiring while optional setup drains cannot complete onboarding', async () => {
  const f = fixture(); f.auth(true)
  f.settle(async () => { f.expiry(Date.now() - 1) })
  await f.controller.request()
  assert.deepEqual(f.events, ['session', 'settle', 'session', 'error'])
})
