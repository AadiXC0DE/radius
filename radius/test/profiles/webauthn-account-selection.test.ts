import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

function harness() {
  const exports: any = {}
  const sessions = new Map<string, EventEmitter>()
  let ready = false
  const profiles = [{ partition: 'persist:first' }, { partition: 'persist:second' }]
  const registry = { listProfiles: () => profiles }
  const electron = {
    app: { isReady: () => ready, whenReady: async () => { ready = true } },
    session: { fromPartition: (partition: string) => {
      if (!sessions.has(partition)) sessions.set(partition, new EventEmitter())
      return sessions.get(partition)!
    } },
  }
  const source = readFileSync(resolve(import.meta.dirname, '../../src/main/features/profiles/session/webauthn-accounts.ts'), 'utf8')
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, console: { info() {} }, require: (name: string) => {
    if (name === 'electron') return electron
    assert.equal(name, '@main/features/profiles/registry/profile-registry')
    return { getProfileRegistry: () => registry }
  } })
  return { exports, sessions, registry, isReady: () => ready }
}

test('WebAuthn registration is per-session and answers exactly once without changing the account', () => {
  const h = harness()
  const session = new EventEmitter()
  h.exports.registerWebAuthnAccountSelectionForSession(session)
  h.exports.registerWebAuthnAccountSelectionForSession(session)
  assert.equal(session.listenerCount('select-webauthn-account'), 1)
  const replies: unknown[] = []
  session.emit('select-webauthn-account', {}, {
    relyingPartyId: 'example.test', accounts: [{ credentialId: 'platform-first' }, { credentialId: 'second' }],
  }, (id: unknown) => replies.push(id))
  assert.deepEqual(replies, ['platform-first'])
})

test('WebAuthn empty accounts respond with cancellation instead of hanging', () => {
  const h = harness()
  const session = new EventEmitter()
  h.exports.registerWebAuthnAccountSelectionForSession(session)
  const replies: unknown[] = []
  session.emit('select-webauthn-account', {}, { relyingPartyId: 'example.test', accounts: [] },
    (id: unknown) => replies.push(id))
  assert.deepEqual(replies, [undefined])
})

test('WebAuthn profile registration waits for app readiness and covers every partition', async () => {
  const h = harness()
  await h.exports.registerWebAuthnAccountSelectionForAllProfiles(h.registry)
  assert.equal(h.isReady(), true)
  assert.equal(h.sessions.size, 2)
  for (const session of h.sessions.values()) assert.equal(session.listenerCount('select-webauthn-account'), 1)
  await h.exports.registerWebAuthnAccountSelectionForAllProfiles(h.registry)
  for (const session of h.sessions.values()) assert.equal(session.listenerCount('select-webauthn-account'), 1)
})
