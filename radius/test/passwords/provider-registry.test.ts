import assert from 'node:assert/strict'
import test from 'node:test'
import { PasswordProviderRegistry } from '../../src/main/features/passwords/password-provider-registry.ts'
import type { NativePasswordProviderContext, NativePasswordProviderReport, NativePasswordProviderResult } from '../../src/main/features/passwords/native-provider-adapter.ts'
import { build, deferred, drain, fixtureAdapter, report } from './provider-test-fixtures.ts'

test('explicit connect, unlock and disconnect have distinct outcomes; snapshots cannot mutate state', async () => {
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter()])
  await registry.refresh('bitwarden')
  assert.equal((await registry.request('bitwarden', 'connect')).outcome, 'completed')
  assert.equal(registry.getSnapshot('bitwarden').connection, 'connected-locked')
  assert.equal((await registry.request('bitwarden', 'unlock')).outcome, 'completed')
  assert.equal(registry.getSnapshot('bitwarden').connection, 'connected-ready')
  const copy = registry.getSnapshot('bitwarden')
  Object.assign(copy.capabilities.save, { status: 'unavailable' })
  assert.equal(registry.getSnapshot('bitwarden').capabilities.save.status, 'supported')
  assert.equal((await registry.request('bitwarden', 'disconnect')).outcome, 'completed')
  assert.equal(registry.getSnapshot('bitwarden').connection, 'disconnected')
  assert.equal(registry.getSnapshot('bitwarden').ownership, 'external-vault')
})

test('new refresh wins; late success and rejection cannot overwrite or reject the current state', async () => {
  for (const rejectLate of [false, true]) {
    const old = deferred<NativePasswordProviderReport>()
    let calls = 0
    let signal: AbortSignal | undefined
    const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', {
      probe: async context => { signal ??= context.signal; return ++calls === 1 ? old.promise : report() },
    })])
    const first = registry.refresh('bitwarden')
    const second = registry.refresh('bitwarden')
    assert.equal((await first).outcome, 'superseded')
    assert.equal((await second).outcome, 'completed')
    assert.equal(signal?.aborted, true)
    const current = registry.getSnapshot('bitwarden')
    if (rejectLate) old.reject(new Error('SYNTHETIC_SECRET'))
    else old.resolve(report('bitwarden', { connection: 'connected-ready' }))
    await drain()
    assert.deepEqual(registry.getSnapshot('bitwarden'), current)
  }
})

test('cancel settles a hung connect immediately, ignores late progress/success, and requires reconciliation', async () => {
  const result = deferred<NativePasswordProviderResult>()
  let progress: ((state: 'approval-pending' | 'needs-user-authentication') => void) | undefined
  let context: NativePasswordProviderContext | undefined
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', {
    commands: { connect: async (request, onProgress) => { context = request; progress = onProgress; return result.promise } },
  })])
  await registry.refresh('bitwarden')
  const action = registry.request('bitwarden', 'connect')
  assert.equal(registry.getSnapshot('bitwarden').connection, 'connecting')
  progress?.('needs-user-authentication')
  assert.equal(registry.getSnapshot('bitwarden').connection, 'needs-user-authentication')
  assert.deepEqual(await registry.request('bitwarden', 'connect'), { outcome: 'rejected', reason: 'busy' })
  assert.equal(registry.cancel('bitwarden'), true)
  assert.equal((await action).outcome, 'cancelled')
  assert.equal(context?.signal.aborted, true)
  assert.equal(registry.cancel('bitwarden'), false)
  const cancelled = registry.getSnapshot('bitwarden')
  progress?.('approval-pending')
  result.resolve({ outcome: 'completed', report: report('bitwarden', { connection: 'connected-ready' }) })
  await drain()
  assert.deepEqual(registry.getSnapshot('bitwarden'), cancelled)
  assert.deepEqual(await registry.request('bitwarden', 'connect'), { outcome: 'rejected', reason: 'refresh-required' })
  await registry.refresh('bitwarden')
  assert.equal(registry.getSnapshot('bitwarden').reconciliationRequired, false)
})

test('native removal invalidates authentication and never falls back to another provider', async () => {
  const waiting = deferred<NativePasswordProviderResult>()
  let removed = false
  let otherCalls = 0
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', {
    probe: async () => report('bitwarden', removed ? { installation: 'removed', connection: 'removed' } : {}),
    commands: { connect: async () => waiting.promise },
  }), fixtureAdapter('1password', { probe: async () => { otherCalls++; return report('1password') } })])
  await registry.refresh('bitwarden')
  const connection = registry.request('bitwarden', 'connect')
  removed = true
  registry.invalidate('bitwarden')
  assert.equal((await connection).outcome, 'superseded')
  assert.equal(registry.getSnapshot('bitwarden').verification, 'unverified')
  await registry.refresh('bitwarden')
  waiting.resolve({ outcome: 'completed', report: report('bitwarden', { connection: 'connected-ready' }) })
  await drain()
  assert.equal(registry.getSnapshot('bitwarden').connection, 'removed')
  assert.equal(registry.getSnapshot('bitwarden').capabilities.connect.reason, 'provider-removed')
  assert.equal(otherCalls, 0)
})

test('disposing an owner cancels pending work, drops listeners, and rejects further commands', async () => {
  const waiting = deferred<NativePasswordProviderReport>()
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', { probe: async () => waiting.promise })])
  let notifications = 0
  registry.subscribe(() => { notifications++ })
  const pending = registry.refresh('bitwarden')
  registry.dispose()
  assert.equal((await pending).outcome, 'disposed')
  waiting.resolve(report())
  await drain()
  assert.equal(notifications, 0)
  assert.equal(registry.getSnapshot('bitwarden').verification, 'unverified')
  assert.deepEqual(await registry.refresh('bitwarden'), { outcome: 'rejected', reason: 'disposed' })
  assert.deepEqual(await registry.request('bitwarden', 'connect'), { outcome: 'rejected', reason: 'disposed' })
})

test('observer exceptions cannot manufacture a failed native operation', async () => {
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter()])
  const unsubscribe = registry.subscribe(() => { throw new Error('presentation failure') })
  assert.equal((await registry.refresh('bitwarden')).outcome, 'completed')
  await drain()
  unsubscribe()
})

test('native cancellation and typed auth failure are different and expose no exception messages', async () => {
  for (const outcome of ['cancelled', 'failed', 'throws'] as const) {
    const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', { commands: {
      connect: async () => {
        if (outcome === 'throws') throw new Error('SYNTHETIC_SECRET /private/vault')
        return outcome === 'cancelled' ? { outcome } : { outcome, error: 'authentication-unavailable' }
      },
    } })])
    await registry.refresh('bitwarden')
    const result = await registry.request('bitwarden', 'connect')
    assert.equal(result.outcome, outcome === 'cancelled' ? 'cancelled' : 'failed')
    if (result.outcome === 'failed') assert.equal(result.error, outcome === 'failed' ? 'authentication-unavailable' : 'native-service-unavailable')
    assert.equal(JSON.stringify([result, registry.getSnapshots()]).includes('SYNTHETIC_SECRET'), false)
    assert.equal(registry.getSnapshot('bitwarden').reconciliationRequired, true)
  }
})

test('native metadata projection strips arbitrary extras and rejects unknown reason strings', async () => {
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', {
    probe: async () => Object.assign(report(), { password: 'SYNTHETIC_SECRET', token: 'SYNTHETIC_SECRET' }),
  })])
  const result = await registry.refresh('bitwarden')
  assert.equal(result.outcome, 'completed')
  assert.equal(JSON.stringify([result, registry.getSnapshots()]).includes('SYNTHETIC_SECRET'), false)
  const bad = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', {
    probe: async () => Object.assign(report(), { capabilities: { save: { status: 'unavailable', reason: 'SYNTHETIC_SECRET' } } }),
  })])
  const failure = await bad.refresh('bitwarden')
  assert.equal(failure.outcome, 'failed')
  if (failure.outcome === 'failed') assert.equal(failure.error, 'invalid-native-report')
  assert.equal(JSON.stringify([failure, bad.getSnapshots()]).includes('SYNTHETIC_SECRET'), false)
})

for (const malformed of [
  { providerId: '1password' as const }, { schemaVersion: 2 },
  { connection: 'connected-ready' as const, installation: 'absent' as const },
  { ownership: 'canonical-library' as const }, { connection: 'connecting' as const },
]) {
  test(`invalid reports cannot establish a connection: ${JSON.stringify(malformed)}`, async () => {
    const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', {
      probe: async () => Object.assign(report(), malformed),
    })])
    assert.equal((await registry.refresh('bitwarden')).outcome, 'failed')
    assert.equal(registry.getSnapshot('bitwarden').connection, 'failed')
  })
}

test('successful callback with wrong terminal state is failure, not a working connection', async () => {
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', { commands: {
    connect: async () => ({ outcome: 'completed', report: report() }),
  } })])
  await registry.refresh('bitwarden')
  assert.equal((await registry.request('bitwarden', 'connect')).outcome, 'failed')
  assert.equal(registry.getSnapshot('bitwarden').connection, 'failed')
})

test('unlock cancellation preserves no ready claim, and failed disconnect never claims removal', async () => {
  for (const command of ['unlock', 'disconnect'] as const) {
    const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', {
      probe: async () => report('bitwarden', { connection: 'connected-locked' }),
      commands: {
        [command]: async () => command === 'unlock' ? { outcome: 'cancelled' }
          : { outcome: 'failed', error: 'retryable-io' },
      },
    })])
    await registry.refresh('bitwarden')
    const result = await registry.request('bitwarden', command)
    assert.equal(result.outcome, command === 'unlock' ? 'cancelled' : 'failed')
    assert.equal(registry.getSnapshot('bitwarden').connection, command === 'unlock' ? 'cancelled' : 'failed')
    assert.equal(registry.getSnapshot('bitwarden').reconciliationRequired, true)
  }
})

test('refresh during connect supersedes it, including synchronous abort progress', async () => {
  const waiting = deferred<NativePasswordProviderResult>()
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', { commands: {
    connect: async (context, progress) => {
      context.signal.addEventListener('abort', () => progress('needs-user-authentication'))
      return waiting.promise
    },
  } })])
  await registry.refresh('bitwarden')
  const connecting = registry.request('bitwarden', 'connect')
  await registry.refresh('bitwarden')
  assert.equal((await connecting).outcome, 'superseded')
  waiting.reject(new Error('late native failure'))
  await drain()
  assert.equal(registry.getSnapshot('bitwarden').connection, 'disconnected')
  assert.equal(registry.getSnapshot('bitwarden').error, null)
})

test('independent providers do not cancel each other and operation IDs are distinct', async () => {
  const waiting = deferred<NativePasswordProviderReport>()
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', {
    probe: async () => waiting.promise,
  }), fixtureAdapter('aside')])
  const first = registry.refresh('bitwarden')
  const firstId = registry.getSnapshot('bitwarden').pending?.operationId
  const second = await registry.refresh('aside')
  assert.equal(second.outcome, 'completed')
  if (second.outcome === 'completed') assert.notEqual(second.operationId, firstId)
  assert.equal(registry.getSnapshot('bitwarden').pending?.operationId, firstId)
  waiting.resolve(report())
  assert.equal((await first).outcome, 'completed')
})

test('duplicate adapters fail early; trusted build identity is copied at construction', async () => {
  assert.throws(() => new PasswordProviderRegistry(build, [fixtureAdapter(), fixtureAdapter()]), /invalid-password-provider-registration/)
  const identity = { ...build }
  const registry = new PasswordProviderRegistry(identity, [fixtureAdapter()])
  identity.buildId = 'mutated'
  await registry.refresh('bitwarden')
  assert.equal(registry.getSnapshot('bitwarden').verification, 'native-verified')
})

test('approval-pending is not connected-ready and does not authorize save', async () => {
  const registry = new PasswordProviderRegistry(build, [fixtureAdapter('bitwarden', { commands: {
    connect: async (_context, progress) => {
      progress('approval-pending')
      return { outcome: 'completed', report: report('bitwarden', { connection: 'approval-pending' }) }
    },
  } })])
  await registry.refresh('bitwarden')
  assert.equal((await registry.request('bitwarden', 'connect')).outcome, 'completed')
  assert.equal(registry.getSnapshot('bitwarden').connection, 'approval-pending')
  assert.deepEqual(await registry.request('bitwarden', 'unlock'), { outcome: 'rejected', reason: 'operation-not-supported' })
})
