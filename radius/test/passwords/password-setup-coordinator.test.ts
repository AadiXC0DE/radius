import assert from 'node:assert/strict'
import test from 'node:test'
import { PasswordProviderRegistry } from '../../src/main/features/passwords/password-provider-registry.ts'
import { PasswordSetupCoordinator } from '../../src/main/features/passwords/password-setup-coordinator.ts'
import { build, fixtureAdapter, report } from './provider-test-fixtures.ts'

test('selection/later/back are only drafts and never detect, connect, import, or grant access', () => {
  let probes = 0
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', {
    probe: async () => { probes++; return report() },
  })])
  const setup = new PasswordSetupCoordinator(registry)
  setup.selectSaveTarget({ kind: 'external-provider', providerId: 'bitwarden' })
  setup.selectSuggestionProviders(['bitwarden', 'bitwarden', 'radius'])
  assert.equal(setup.isSaveTargetReady(), false)
  assert.equal(setup.getDraft().agentAccess, 'disabled')
  assert.deepEqual(setup.getDraft().suggestionProviders, ['bitwarden', 'radius'])
  setup.selectSaveTarget({ kind: 'later' })
  assert.equal(probes, 0)
  assert.deepEqual(setup.createImportReviewIntent({ kind: 'native-source-picker' }), {
    outcome: 'unavailable', reason: 'canonical-library-unavailable',
  })
})

test('profile-owned metadata cannot enable import or claim the personal library', async () => {
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('radius', {
    probe: async () => report('radius', { ownership: 'profile-stores' }),
  })])
  await registry.refresh('radius')
  const setup = new PasswordSetupCoordinator(registry)
  setup.selectSaveTarget({ kind: 'radius-library' })
  assert.equal(setup.isSaveTargetReady(), false)
  assert.equal(setup.createImportReviewIntent({ kind: 'native-source-picker' }).outcome, 'unavailable')
})

test('import review is explicit and separate from provider connection, source ownership, and agent permission', async () => {
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('radius', {
    probe: async () => report('radius', { connection: 'connected-ready' }),
  })])
  await registry.refresh('radius')
  const setup = new PasswordSetupCoordinator(registry)
  setup.selectSaveTarget({ kind: 'radius-library' })
  assert.equal(setup.isSaveTargetReady(), true)
  const review = setup.createImportReviewIntent({ kind: 'external-provider', providerId: '1password' })
  assert.deepEqual(review, { outcome: 'ready', intent: {
    schemaVersion: 1, kind: 'review-password-import', source: { kind: 'external-provider', providerId: '1password' },
    destination: { kind: 'radius-library' }, conflictPolicy: 'preserve-conflicts', sourceDisposition: 'retain-source',
    requiresNativeConsent: true, grantsAgentAccess: false,
  } })
  assert.equal(registry.getSnapshot('1password').connection, 'unsupported')
  assert.equal(setup.getDraft().agentAccess, 'disabled')
  registry.invalidate('radius')
  assert.equal(setup.isSaveTargetReady(), false)
  assert.equal(setup.createImportReviewIntent({ kind: 'native-source-picker' }).outcome, 'unavailable')
})

test('connection never selects a save destination, changes suggestion preferences, or grants agent access', async () => {
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter()])
  const setup = new PasswordSetupCoordinator(registry)
  const before = setup.getDraft()
  await registry.refresh('bitwarden')
  await registry.request('bitwarden', 'connect')
  await registry.request('bitwarden', 'unlock')
  assert.deepEqual(setup.getDraft(), before)
  setup.selectSaveTarget({ kind: 'external-provider', providerId: 'bitwarden' })
  assert.equal(setup.isSaveTargetReady(), true)
  await registry.request('bitwarden', 'disconnect')
  assert.equal(setup.isSaveTargetReady(), false)
  assert.equal(setup.getDraft().saveTarget.kind, 'external-provider')
})

test('draft and review projection do not retain extra secret-like input fields', async () => {
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('radius', {
    probe: async () => report('radius', { connection: 'connected-ready' }),
  })])
  await registry.refresh('radius')
  const setup = new PasswordSetupCoordinator(registry)
  setup.selectSaveTarget({ kind: 'later', ...{ password: 'SYNTHETIC_SECRET' } })
  const result = setup.createImportReviewIntent({ kind: 'native-source-picker', ...{ path: 'SYNTHETIC_SECRET' } })
  assert.equal(JSON.stringify([setup.getDraft(), result]).includes('SYNTHETIC_SECRET'), false)
  const draft = setup.getDraft()
  Object.assign(draft, { agentAccess: 'allowed' })
  assert.equal(setup.getDraft().agentAccess, 'disabled')
})
