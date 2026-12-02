import assert from 'node:assert/strict'
import test from 'node:test'
import { parseStoredRemoteToken, resolveRemoteClaudeAuth } from '../../src/main/lib/claude-code/remote-auth.ts'
import { remoteClaudePreferences } from '../../src/main/lib/remote-macs/preferences.ts'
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
  assert.deepEqual(await signIn.signIn(), { ok: false, message: 'A sign-in is already under way.' })
  release({ token: 'sk-year', expiresAt: 500_000 })
  assert.deepEqual(await running, { ok: true })

  assert.deepEqual(JSON.parse(keychain.items.get(SERVICE) ?? ''), { token: 'sk-year', expiresAt: 500_000, savedAt: 1_000 })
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

async function waitFor(condition: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !condition(); tries += 1) await new Promise((resolve) => setImmediate(resolve))
  assert.ok(condition(), 'the awaited state was reached')
}

function gate(): { wait: Promise<void>; open: () => void } {
  let open!: () => void
  const wait = new Promise<void>((resolve) => { open = resolve })
  return { wait, open }
}

test('Cancel while the token is being written undoes the write and puts back what was there', async () => {
  for (const before of [null, JSON.stringify({ token: 'sk-last-year', expiresAt: 5 })]) {
    const keychain = fakeKeychain(before === null ? {} : { [SERVICE]: before })
    const writing = gate()
    let slowWrites = 1
    let savingSeen = 0
    const signIn = new RemoteClaudeSignIn({
      ...keychain,
      writeKeychain: async (service, value) => { if (slowWrites-- > 0) await writing.wait; await keychain.writeKeychain(service, value) },
      requestToken: async () => ({ token: 'sk-year', expiresAt: 9_999_999_999_999 }),
    })
    const running = signIn.signIn({ onSaving: () => { savingSeen += 1 } })
    await new Promise((resolve) => setImmediate(resolve))
    // Settings is told to redraw, and a second sign-in cannot start meanwhile.
    assert.equal(savingSeen, 1)
    assert.deepEqual(await signIn.status(), { state: 'saving' })
    assert.deepEqual(await signIn.signIn(), { ok: false, message: 'A sign-in is already under way.' })
    // A Cancel pressed on a row drawn a moment earlier, or Settings closing.
    signIn.cancel()
    writing.open()
    assert.deepEqual(await running, { ok: false, canceled: true })
    assert.equal(keychain.items.get(SERVICE) ?? null, before)
    assert.equal((await signIn.status()).state, before === null ? 'signed-out' : 'expired')
  }
})

test('Cancel during the read-back check also undoes the save', async () => {
  const keychain = fakeKeychain()
  const reading = gate()
  let reads = 0
  const signIn = new RemoteClaudeSignIn({
    ...keychain,
    // Read 1 is "what was there before"; read 2 is the check after the write.
    readKeychain: async (service) => { if (++reads === 2) await reading.wait; return keychain.readKeychain(service) },
    requestToken: async () => ({ token: 'sk-year', expiresAt: 9_999_999_999_999 }),
  })
  const running = signIn.signIn()
  await waitFor(() => keychain.items.has(SERVICE))
  signIn.cancel()
  reading.open()
  assert.deepEqual(await running, { ok: false, canceled: true })
  assert.equal(keychain.items.has(SERVICE), false)
  assert.deepEqual(await signIn.status(), { state: 'signed-out' })
})

test('a cancel that cannot be undone says the token is still there instead of "canceled"', async () => {
  const keychain = fakeKeychain()
  const writing = gate()
  const signIn = new RemoteClaudeSignIn({
    ...keychain,
    writeKeychain: async (service, value) => { await writing.wait; await keychain.writeKeychain(service, value) },
    deleteKeychain: async () => { throw new Error('keychain locked') },
    requestToken: async () => ({ token: 'sk-year', expiresAt: 9_999_999_999_999 }),
  })
  const running = signIn.signIn()
  await new Promise((resolve) => setImmediate(resolve))
  signIn.cancel()
  writing.open()
  assert.deepEqual(await running, { ok: false, message: 'The new sign-in could not be removed from the keychain. Choose Sign Out to remove it.' })
  // Settings shows what is really in the keychain, with Sign Out.
  assert.equal((await signIn.status()).state, 'signed-in')
})

test('a keychain that cannot be read stops the save before anything is written or removed', async () => {
  const earlier = JSON.stringify({ token: 'sk-last-year', expiresAt: 5 })
  const keychain = fakeKeychain({ [SERVICE]: earlier })
  const signIn = new RemoteClaudeSignIn({
    ...keychain,
    // Not "there is no item": the keychain did not answer.
    readKeychain: async () => { throw new Error('User interaction is not allowed.') },
    writeKeychain: async () => { throw new Error('the write must not be tried') },
    requestToken: async () => ({ token: 'sk-year', expiresAt: 9_999_999_999_999 }),
  })
  assert.deepEqual(await signIn.signIn(), {
    ok: false,
    message: 'The keychain could not be read, so the sign-in was not saved. Unlock it and try again.',
  })
  assert.equal(keychain.items.get(SERVICE), earlier)
  assert.deepEqual(keychain.log, [])
  // Settings shows no sign-in while the keychain is unreadable, without an error.
  assert.deepEqual(await signIn.status(), { state: 'signed-out' })
})

test('a write that fails puts the earlier sign-in back', async () => {
  const earlier = JSON.stringify({ token: 'sk-last-year', expiresAt: 9_999_999_999_998 })
  const keychain = fakeKeychain({ [SERVICE]: earlier })
  let writes = 0
  const signIn = new RemoteClaudeSignIn({
    ...keychain,
    writeKeychain: async (service, value) => {
      if (++writes === 1) throw new Error('The keychain did not accept the sign-in.')
      await keychain.writeKeychain(service, value)
    },
    requestToken: async () => ({ token: 'sk-year', expiresAt: 9_999_999_999_999 }),
  })
  assert.deepEqual(await signIn.signIn(), { ok: false, message: 'The keychain did not accept the sign-in.' })
  assert.equal(keychain.items.get(SERVICE), earlier)
  assert.deepEqual(keychain.log.filter(entry => entry.startsWith('delete')), [])
  assert.deepEqual(await signIn.status(), { state: 'signed-in', expiresAt: 9_999_999_999_998 })
})

test('without a Cancel the save finishes and the sign-in is stored', async () => {
  const keychain = fakeKeychain()
  const signIn = new RemoteClaudeSignIn({ ...keychain, requestToken: async () => ({ token: 'sk-year', expiresAt: 9_999_999_999_999 }) })
  assert.deepEqual(await signIn.signIn(), { ok: true })
  // Too late to cancel: the sign-in is finished and Settings offers Sign Out instead.
  signIn.cancel()
  assert.equal((await signIn.status()).state, 'signed-in')
  assert.equal(JSON.parse(keychain.items.get(SERVICE) ?? '{}').token, 'sk-year')
})

test('signing out while a save is under way leaves nothing stored', async () => {
  const keychain = fakeKeychain()
  const writing = gate()
  let slowWrites = 1
  const signIn = new RemoteClaudeSignIn({
    ...keychain,
    writeKeychain: async (service, value) => { if (slowWrites-- > 0) await writing.wait; await keychain.writeKeychain(service, value) },
    requestToken: async () => ({ token: 'sk-year', expiresAt: 9_999_999_999_999 }),
  })
  const running = signIn.signIn()
  await new Promise((resolve) => setImmediate(resolve))
  const signedOut = signIn.signOut()
  writing.open()
  assert.deepEqual(await running, { ok: false, canceled: true })
  await signedOut
  assert.equal(keychain.items.has(SERVICE), false)
  assert.deepEqual(await signIn.status(), { state: 'signed-out' })
})

test('a keychain read that started before Sign Out does not bring the sign-in back', async () => {
  const keychain = fakeKeychain({ [SERVICE]: 'sk-by-hand' })
  const reading = gate()
  let slowReads = 1
  const signIn = new RemoteClaudeSignIn({
    ...keychain,
    readKeychain: async (service) => {
      const value = await keychain.readKeychain(service)
      if (slowReads-- > 0) await reading.wait
      return value
    },
    requestToken: async () => ({ token: 't', expiresAt: 1 }),
  })
  // This read sees the token, then stalls until after the item is deleted.
  const early = signIn.status()
  await new Promise((resolve) => setImmediate(resolve))
  await signIn.signOut()
  reading.open()
  assert.deepEqual(await early, { state: 'signed-out' })
  assert.deepEqual(await signIn.status(), { state: 'signed-out' })
})
