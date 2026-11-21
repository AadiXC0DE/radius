import assert from 'node:assert/strict'
import test from 'node:test'
import { parseStoredRemoteToken, resolveRemoteClaudeAuth } from '../../src/main/lib/claude-code/remote-auth.ts'
import { remoteClaudePreferences } from '../../src/main/lib/claude-code/remote-preferences.ts'
import { RemoteClaudeSignIn } from '../../src/main/lib/claude-code/remote-sign-in.ts'

const SERVICE = 'Radius Remote Claude Code'

function fakeKeychain(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial))
  const log: string[] = []
  return {
    items,
    log,
    readKeychain: async (service: string) => { log.push(`read ${service}`); return items.get(service) ?? null },
    writeKeychain: async (service: string, value: string) => { log.push(`write ${service}`); items.set(service, value) },
    deleteKeychain: async (service: string) => { log.push(`delete ${service}`); items.delete(service) },
  }
}

test('the switches follow Settings unless an environment variable says 1 or 0', async () => {
  const stored = (otherMacs: boolean, lend: boolean) => async () => ({ claudeCodeOtherMacs: otherMacs, claudeCodeLendSignIn: lend })
  assert.deepEqual(await remoteClaudePreferences({}, stored(false, false)), { otherMacs: false, lendSignIn: false })
  assert.deepEqual(await remoteClaudePreferences({}, stored(true, true)), { otherMacs: true, lendSignIn: true })
  // Each variable overrides its own switch and leaves the other to Settings.
  assert.deepEqual(
    await remoteClaudePreferences({ RADIUS_CLAUDE_REMOTE_WORKSPACES: '0' }, stored(true, true)),
    { otherMacs: false, lendSignIn: true },
  )
  assert.deepEqual(
    await remoteClaudePreferences({ RADIUS_CLAUDE_REMOTE_LEND_LOGIN: '1' }, stored(false, false)),
    { otherMacs: false, lendSignIn: true },
  )
  // With both set, Settings is not read at all; without Settings, everything is off.
  assert.deepEqual(
    await remoteClaudePreferences(
      { RADIUS_CLAUDE_REMOTE_WORKSPACES: '1', RADIUS_CLAUDE_REMOTE_LEND_LOGIN: '0' },
      async () => { throw new Error('Settings must not be read') },
    ),
    { otherMacs: true, lendSignIn: false },
  )
  assert.deepEqual(await remoteClaudePreferences({}, async () => null), { otherMacs: false, lendSignIn: false })
  // Outside the app the default reader has no settings to offer.
  assert.deepEqual(await remoteClaudePreferences({}), { otherMacs: false, lendSignIn: false })
})

test('the keychain item is a bare token or the token with its end date', () => {
  assert.deepEqual(parseStoredRemoteToken('  sk-ant-oat01-by-hand\n'), { token: 'sk-ant-oat01-by-hand' })
  assert.deepEqual(parseStoredRemoteToken('{"token":"sk-year","expiresAt":2000}'), { token: 'sk-year', expiresAt: 2000 })
  assert.deepEqual(parseStoredRemoteToken('{"token":"sk-year","expiresAt":"soon"}'), { token: 'sk-year' })
  for (const broken of [null, '', '   ', '{"token":""}', '{"expiresAt":5}', '{not json']) {
    assert.equal(parseStoredRemoteToken(broken), null, String(broken))
  }
})

test('a stored sign-in is used until it ends; the lent login follows the switch', async () => {
  const login = JSON.stringify({ claudeAiOauth: { accessToken: 'login-access', expiresAt: 900_000 } })
  const at = (now: number, items: Record<string, string>, lend = false) => ({
    readKeychain: async (service: string) => items[service] ?? null,
    lendSignIn: async () => lend,
    now: () => now,
  })
  const year = JSON.stringify({ token: 'sk-year', expiresAt: 500_000 })
  assert.deepEqual(
    await resolveRemoteClaudeAuth({}, {}, at(1_000, { [SERVICE]: year })),
    { env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-year' }, source: 'stored-token' },
  )
  // Past its end date the stored token is skipped rather than sent to fail on the other Mac.
  assert.equal(await resolveRemoteClaudeAuth({}, {}, at(600_000, { [SERVICE]: year })), null)
  assert.deepEqual(
    await resolveRemoteClaudeAuth({}, {}, at(600_000, { [SERVICE]: year, 'Claude Code-credentials': login }, true)),
    { env: { CLAUDE_CODE_OAUTH_TOKEN: 'login-access' }, source: 'lent-login' },
  )
  assert.equal(await resolveRemoteClaudeAuth({}, {}, at(600_000, { 'Claude Code-credentials': login }, false)), null)
})

test('signing in stores the token with its end date and reports each state', async () => {
  const keychain = fakeKeychain()
  let now = 1_000
  let release!: (value: { token: string; expiresAt: number }) => void
  const signIn = new RemoteClaudeSignIn({
    ...keychain,
    now: () => now,
    requestToken: () => new Promise((resolve) => { release = resolve }),
  })
  assert.deepEqual(await signIn.status(), { state: 'signed-out' })

  const running = signIn.signIn()
  assert.deepEqual(await signIn.status(), { state: 'signing-in' })
  assert.deepEqual(await signIn.signIn(), { ok: false, message: 'A sign-in is already open in your browser.' })
  release({ token: 'sk-year', expiresAt: 500_000 })
  assert.deepEqual(await running, { ok: true })

  assert.deepEqual(JSON.parse(keychain.items.get(SERVICE) ?? ''), { token: 'sk-year', expiresAt: 500_000 })
  assert.deepEqual(await signIn.status(), { state: 'signed-in', expiresAt: 500_000 })
  // The next session on another Mac reads exactly what was stored.
  assert.deepEqual(
    await resolveRemoteClaudeAuth({}, {}, { readKeychain: keychain.readKeychain, lendSignIn: async () => false, now: () => now }),
    { env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-year' }, source: 'stored-token' },
  )

  now = 600_000
  assert.deepEqual(await signIn.status(), { state: 'expired', expiresAt: 500_000 })

  await signIn.signOut()
  assert.equal(keychain.items.has(SERVICE), false)
  assert.deepEqual(await signIn.status(), { state: 'signed-out' })
})

test('status reads the keychain at most every few seconds', async () => {
  const keychain = fakeKeychain({ [SERVICE]: 'sk-by-hand' })
  let now = 0
  const signIn = new RemoteClaudeSignIn({ ...keychain, now: () => now, requestToken: async () => ({ token: 't', expiresAt: 1 }) })
  assert.deepEqual(await signIn.status(), { state: 'signed-in' })
  await signIn.status()
  assert.equal(keychain.log.filter(entry => entry.startsWith('read')).length, 1)
  now = 6_000
  await signIn.status()
  assert.equal(keychain.log.filter(entry => entry.startsWith('read')).length, 2)
})

test('a canceled or failed sign-in stores nothing', async () => {
  const keychain = fakeKeychain()
  const canceled = new RemoteClaudeSignIn({
    ...keychain,
    requestToken: (signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(Object.assign(new Error('Claude Code login canceled.'), { name: 'AbortError' })))
    }),
  })
  const pending = canceled.signIn()
  canceled.cancel()
  assert.deepEqual(await pending, { ok: false, canceled: true })
  assert.deepEqual(await canceled.status(), { state: 'signed-out' })

  const failed = new RemoteClaudeSignIn({ ...keychain, requestToken: async () => { throw new Error('Claude Code token exchange failed (400): Bad Request') } })
  assert.deepEqual(await failed.signIn(), { ok: false, message: 'Claude Code token exchange failed (400): Bad Request' })

  // A keychain that drops the write is reported, not shown as signed in.
  const lost = new RemoteClaudeSignIn({ ...keychain, writeKeychain: async () => {}, requestToken: async () => ({ token: 'sk-year', expiresAt: 9 }) })
  assert.deepEqual(await lost.signIn(), { ok: false, message: 'The sign-in could not be read back from the keychain.' })
  assert.equal(keychain.items.size, 0)
})
