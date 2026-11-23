import assert from 'node:assert/strict'
import test from 'node:test'
import { getDefaultPasswordProviderSnapshots } from '../../src/shared/passwords/provider-capabilities.ts'
import { PASSWORD_PROVIDER_OPERATIONS, canUsePasswordProviderOperation } from '../../src/shared/passwords/provider-contracts.ts'
import { PasswordProviderRegistry } from '../../src/main/features/passwords/password-provider-registry.ts'
import { build, fixtureAdapter, report } from './provider-test-fixtures.ts'

test('static catalog never infers detection or working providers, and includes every operation reason', () => {
  const snapshots = getDefaultPasswordProviderSnapshots()
  assert.deepEqual(snapshots.map(s => s.providerId), ['radius', 'apple-passwords', '1password', 'bitwarden', 'aside'])
  for (const snapshot of snapshots) {
    assert.equal(snapshot.installation, 'unknown')
    assert.equal(snapshot.connection, 'unsupported')
    assert.equal(snapshot.verification, 'unverified')
    for (const operation of PASSWORD_PROVIDER_OPERATIONS) {
      assert.notEqual(snapshot.capabilities[operation].status, 'supported')
      assert.equal(canUsePasswordProviderOperation(snapshot, operation), false)
      assert.equal(snapshot.capabilities[operation].reason, operation === 'agent-use' ? 'agent-security-gate'
        : snapshot.providerId === 'radius' ? 'canonical-library-unavailable' : 'native-adapter-missing')
    }
  }
  assert.equal(snapshots[0].ownership, 'unavailable')
  Object.assign(snapshots[0].capabilities.save, { status: 'supported' })
  assert.equal(getDefaultPasswordProviderSnapshots()[0].capabilities.save.status, 'unavailable')
})

test('construction and read-only snapshots do not probe or connect', async () => {
  let calls = 0
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', {
    probe: async () => { calls++; return report() },
  })])
  registry.getSnapshots()
  assert.equal(calls, 0)
  assert.deepEqual(await registry.request('bitwarden', 'connect'), { outcome: 'rejected', reason: 'native-adapter-missing' })
  assert.deepEqual(await registry.refresh('apple-passwords'), { outcome: 'rejected', reason: 'native-adapter-missing' })
  assert.equal(calls, 0)
  await registry.refresh('bitwarden')
  assert.equal(calls, 1)
  assert.equal(registry.getSnapshot('bitwarden').connection, 'disconnected')
  assert.equal(canUsePasswordProviderOperation(registry.getSnapshot('bitwarden'), 'save'), false)
  assert.equal(registry.getSnapshot('bitwarden').capabilities['passkey-use'].status, 'unverified')
})

for (const mismatch of [
  { buildId: 'other-build' }, { applicationId: 'other-app' }, { platform: 'linux' as const },
  { distribution: 'development' as const }, { distribution: 'unsigned' as const },
]) {
  test(`native report must match signed build: ${JSON.stringify(mismatch)}`, async () => {
    const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', {
      probe: async () => report('bitwarden', { build: { ...build, ...mismatch } }),
    })])
    await registry.refresh('bitwarden')
    const snapshot = registry.getSnapshot('bitwarden')
    assert.equal(snapshot.installation, 'unknown')
    assert.equal(snapshot.capabilities.connect.reason, 'build-not-verified')
    assert.equal(snapshot.verification, 'unverified')
  })
}

test('development host cannot accept a signed-report claim', async () => {
  const registry = new PasswordProviderRegistry({ ...build, distribution: 'development' }, [fixtureAdapter()])
  await registry.refresh('bitwarden')
  assert.equal(registry.getSnapshot('bitwarden').verification, 'unverified')
})

test('per-profile metadata is never a canonical library; missing commands and agent use fail closed', async () => {
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('radius', {
    probe: async () => report('radius', { ownership: 'profile-stores' }),
  }), fixtureAdapter('bitwarden', {
    commands: {},
    probe: async () => report('bitwarden', { capabilities: {
      connect: { status: 'supported', reason: 'native-verified' },
      'agent-use': { status: 'supported', reason: 'native-verified' },
    } }),
  })])
  await registry.refresh('radius')
  await registry.refresh('bitwarden')
  assert.equal(registry.getSnapshot('radius').ownership, 'profile-stores')
  assert.equal(registry.getSnapshot('radius').capabilities.import.reason, 'canonical-library-unavailable')
  assert.equal(registry.getSnapshot('bitwarden').capabilities.connect.reason, 'operation-not-supported')
  assert.equal(registry.getSnapshot('bitwarden').capabilities['agent-use'].reason, 'agent-security-gate')
})

for (const connection of ['absent', 'detected', 'unsupported', 'approval-pending', 'disconnected', 'needs-user-authentication', 'connected-locked', 'connected-ready', 'cancelled', 'removed'] as const) {
  test(`native state remains explicit: ${connection}`, async () => {
    const installation = connection === 'absent' ? 'absent' : connection === 'removed' ? 'removed' : 'installed'
    const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', {
      probe: async () => report('bitwarden', { connection, installation }),
    })])
    await registry.refresh('bitwarden')
    assert.equal(registry.getSnapshot('bitwarden').connection, connection)
    assert.equal(canUsePasswordProviderOperation(registry.getSnapshot('bitwarden'), 'save'), connection === 'connected-ready')
  })
}

test('preserves operation-level unsupported reasons without inferring sibling capabilities', async () => {
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('apple-passwords', {
    probe: async () => report('apple-passwords', { capabilities: {
      connect: { status: 'unavailable', reason: 'approval-required' },
      save: { status: 'unavailable', reason: 'operation-not-supported' },
      'interactive-fill': { status: 'supported', reason: 'native-verified' },
    } }),
  })])
  await registry.refresh('apple-passwords')
  const snapshot = registry.getSnapshot('apple-passwords')
  assert.equal(snapshot.capabilities.connect.reason, 'approval-required')
  assert.equal(snapshot.capabilities['verification-code-fill'].status, 'unverified')
  assert.equal(snapshot.capabilities.update.status, 'unverified')
  assert.equal(snapshot.capabilities.save.status, 'unavailable')
})
