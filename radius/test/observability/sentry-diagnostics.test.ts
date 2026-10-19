import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readSentryDiagnosticUser, writeSentryDiagnosticUser } from '../../src/main/lib/observability/sentry-diagnostic-state.ts'
import type { BrowserShellWorkOSAuthSession } from '../../src/shared/workos-auth/contracts.ts'
import {
  isFullSentryDiagnosticsSession,
  isFullSentryDiagnosticsUser,
  sentryDiagnosticTraceSampleRate,
  trackSentryDiagnosticSession,
  withSentryDiagnosticFilter,
} from '../../src/shared/observability/sentry-diagnostics.ts'

const diagUser = { id: 'user_01TESTDIAGNOSTIC0000000000' }
const session = (id: string, authenticated = true): BrowserShellWorkOSAuthSession => ({
  authenticated,
  user: { id, email: 'test@example.com', firstName: 'Test', lastName: 'User', emailVerified: true },
  expiresAt: null,
  sessionId: null,
  pendingEmailVerification: null,
})

test('full diagnostics matches only the verified authenticated account ID', () => {
  assert.equal(isFullSentryDiagnosticsUser(diagUser), true)
  for (const user of [null, undefined, {}, { id: 'Example User' }, { id: diagUser.id.toLowerCase() }, { id: 'other' }]) {
    assert.equal(isFullSentryDiagnosticsUser(user), false)
  }
  assert.equal(isFullSentryDiagnosticsSession(session(diagUser.id)), true)
  assert.equal(isFullSentryDiagnosticsSession(session(diagUser.id, false)), false)
})

test('diagnostic sampling overrides dropped parents while normal accounts inherit unchanged', () => {
  const inherit = (rate: number) => rate / 2
  assert.equal(sentryDiagnosticTraceSampleRate(true, 0.3, () => 0), 1)
  assert.equal(sentryDiagnosticTraceSampleRate(false, 0.3, () => 0), 0)
  assert.equal(sentryDiagnosticTraceSampleRate(false, 0.3, inherit), 0.15)
  assert.equal(sentryDiagnosticTraceSampleRate(false, 1, inherit), 0.5)
})

test('noise and dedupe filters are bypassed only while diagnostics is active', () => {
  let active = false
  const event = { message: 'net::ERR_CONNECTION_REFUSED' }
  for (const name of ['EventFilters', 'InboundFilters', 'Dedupe']) {
    const integration = { name, processEvent: (value: typeof event) => { assert.equal(value, event); return null } }
    const wrapped = withSentryDiagnosticFilter(integration, () => active)
    assert.equal(wrapped.processEvent(event), null)
    active = true
    assert.equal(wrapped.processEvent(event), event)
    active = false
    assert.equal(wrapped.processEvent(event), null)
  }
  const privacy = { name: 'PrivacyFilter', processEvent: () => null }
  assert.equal(withSentryDiagnosticFilter(privacy, () => true), privacy)
})

test('a late initial session cannot re-enable diagnostics after sign-out', async () => {
  let resolve!: (value: BrowserShellWorkOSAuthSession) => void
  let changed!: (value: BrowserShellWorkOSAuthSession) => void
  const updates: boolean[] = []
  trackSentryDiagnosticSession({
    getSession: () => new Promise((accept) => { resolve = accept }),
    onChanged: (callback) => { changed = callback; return () => {} },
  }, (value) => updates.push(value))
  await Promise.resolve()
  changed(session(diagUser.id, false))
  resolve(session(diagUser.id))
  await new Promise(setImmediate)
  assert.deepEqual(updates, [false])
  changed(session(diagUser.id))
  changed(session('other'))
  assert.deepEqual(updates, [false, true, false])
})

test('session lookup failure disables diagnostics and disposed lookups are ignored', async () => {
  const updates: boolean[] = []
  trackSentryDiagnosticSession({
    getSession: async () => { throw new Error('auth unavailable') },
    onChanged: () => () => {},
  }, (value) => updates.push(value))
  await new Promise(setImmediate)
  assert.deepEqual(updates, [false])
  const dispose = trackSentryDiagnosticSession({
    getSession: async () => session(diagUser.id),
    onChanged: () => () => {},
  }, (value) => updates.push(value))
  dispose()
  await new Promise(setImmediate)
  assert.deepEqual(updates, [false])
})

test('startup state persists only the allowlisted ID and is cleared when the account changes', (t) => {
  const userData = mkdtempSync(join(tmpdir(), 'sentry-diagnostic-state-'))
  t.after(() => rmSync(userData, { recursive: true, force: true }))
  assert.equal(readSentryDiagnosticUser(userData), null)
  writeSentryDiagnosticUser(userData, diagUser)
  assert.deepEqual(readSentryDiagnosticUser(userData), diagUser)
  assert.deepEqual(JSON.parse(readFileSync(join(userData, 'sentry-diagnostic-user.json'), 'utf8')), diagUser)
  writeSentryDiagnosticUser(userData, { id: 'other' })
  assert.equal(readSentryDiagnosticUser(userData), null)
  writeFileSync(join(userData, 'sentry-diagnostic-user.json'), '{invalid')
  assert.equal(readSentryDiagnosticUser(userData), null)
  writeFileSync(join(userData, 'sentry-diagnostic-user.json'), JSON.stringify({ id: 'other' }))
  assert.equal(readSentryDiagnosticUser(userData), null)
})
