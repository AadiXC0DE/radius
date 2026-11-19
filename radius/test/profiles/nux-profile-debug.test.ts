import assert from 'node:assert/strict'
import test from 'node:test'
import { nuxProfileDebug } from '../../src/main/features/nux/nux-profile-debug'
import { canRetireNuxBootstrapProfile } from '../../src/main/features/nux/nux-bootstrap-profile'

test('profile diagnostics are opt-in, lazy, ordered and never throw', t => {
  const previous = process.env.RADIUS_DEBUG_NUX_PROFILES
  t.after(() => {
    if (previous === undefined) delete process.env.RADIUS_DEBUG_NUX_PROFILES
    else process.env.RADIUS_DEBUG_NUX_PROFILES = previous
  })
  const messages: string[] = []
  t.mock.method(console, 'info', (_prefix: string, json: string) => messages.push(json))
  const warning = t.mock.method(console, 'warn', () => {})
  delete process.env.RADIUS_DEBUG_NUX_PROFILES
  let reads = 0
  nuxProfileDebug('disabled', () => { reads++; return {} })
  assert.equal(reads, 0)
  process.env.RADIUS_DEBUG_NUX_PROFILES = '1'
  nuxProfileDebug('first', () => ({ count: 1 }))
  nuxProfileDebug('second', () => ({ count: 2 }))
  const [first, second] = messages.map(json => JSON.parse(json))
  assert.equal(second.sequence, first.sequence + 1)
  assert.ok(second.uptimeMs >= first.uptimeMs)
  assert.equal(first.pid, process.pid)
  assert.doesNotThrow(() => nuxProfileDebug('broken', () => { throw new Error('private error') }))
  assert.equal(warning.mock.callCount(), 1)

  canRetireNuxBootstrapProfile({ candidate: { id: 'default', createdAtMs: 100 },
    profile: { id: 'default', createdAtMs: 100, name: 'Private name', avatar: 'Private avatar', partition: 'persist:default' },
    spaces: [], importedProfileIds: ['imported'], activeProfileId: 'imported',
    sessions: { version: 3, windows: [{ id: 'window', updatedAt: 1, groups: [], tabs: [
      { id: 'tab', url: 'https://private.example/sensitive', title: 'Private title' },
    ] }] },
  })
  const diagnostic = messages.at(-1)!
  assert.ok(!/private|sensitive/i.test(diagnostic.replace('"private":false', '')))
  const eligibility = JSON.parse(diagnostic)
  assert.equal(eligibility.profileFlags.defaultName, false)
  assert.equal(eligibility.sessionWindows[0].tabs[0].blankUrl, false)
})
