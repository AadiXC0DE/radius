import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { CodexAppServerClient, type CodexAppServerClientOptions } from '../../src/main/lib/codex/app-server-client.ts'

const fixturePath = fileURLToPath(new URL('./fixtures/app-server-transport.mjs', import.meta.url))
const testOptions = { timeout: 10_000, skip: process.platform === 'win32' }
const unicodeText = 'first\u2028second\u2029third 😀 café\nquoted "text"\r\nlast'
const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`

async function fixture(t: TestContext, options: Partial<CodexAppServerClientOptions> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'radius-codex-transport-'))
  const command = join(root, 'app-server')
  // Use the test's runtime, including Electron's run-as-node helper when selected.
  await writeFile(command, `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(fixturePath)} "$@"\n`, { mode: 0o700 })
  const client = new CodexAppServerClient({ ...options, command, cwd: root,
    env: { ...process.env, ...options.env, ELECTRON_RUN_AS_NODE: '1' } })
  const errors: Error[] = []
  const stderr: string[] = []
  client.on('error', (error) => errors.push(error))
  client.on('stderr', (line) => stderr.push(line))
  let exited = false
  client.on('exit', () => { exited = true })
  t.after(async () => {
    const exit = exited ? Promise.resolve() : new Promise<void>((resolve) => client.once('exit', () => resolve()))
    client.close()
    await exit
    await rm(root, { recursive: true, force: true })
  })
  await client.start()
  return { client, errors, stderr }
}

test('JSONL preserves Unicode separators and a large resumed-history payload', testOptions, async (t) => {
  const { client, errors, stderr } = await fixture(t)
  await client.initialize()
  const history = { thread: { turns: [{ items: [{ text: `${'x'.repeat(750_000)}${unicodeText.repeat(32)}` }] }] } }
  assert.deepEqual(await client.request('echo', history), history)
  assert.deepEqual(errors, [])
  assert.deepEqual(stderr, [])
})

test('JSONL preserves multi-byte characters when each UTF-8 byte arrives separately', testOptions, async (t) => {
  const { client, errors } = await fixture(t)
  assert.equal(await client.request('chunked', unicodeText), unicodeText)
  assert.deepEqual(errors, [])
})

test('coalesced notifications and server requests preserve Unicode through both directions', testOptions, async (t) => {
  const { client, errors } = await fixture(t)
  const notification = once(client, 'notification')
  client.onServerRequest('fixture/approval', (params) => {
    assert.equal(params, unicodeText)
    return { text: params, accepted: true }
  })
  assert.deepEqual(await client.request('duplex', unicodeText), { text: unicodeText, accepted: true })
  assert.deepEqual(await notification, [{ method: 'fixture/progress', params: unicodeText }])
  assert.deepEqual(errors, [])
})

test('malformed stdout fails every pending RPC without leaking the frame', testOptions, async (t) => {
  const { client, errors, stderr } = await fixture(t)
  const waiting = once(client, 'notification')
  const pending = assert.rejects(client.request('wait'), /protocol error: invalid JSON/)
  await waiting
  await Promise.all([pending, assert.rejects(client.request('malformed'), /protocol error: invalid JSON/)])
  assert.equal(errors.length, 1)
  assert.deepEqual(stderr, [])
  assert.ok(!errors[0].message.includes('private-conversation-content'))
  await assert.rejects(client.request('echo', 'late'), /closed/)
})

for (const value of ['null', '[]', '{}', '{"id":{}}']) {
  test(`invalid RPC envelope ${value} fails the transport`, testOptions, async (t) => {
    const { client } = await fixture(t)
    await assert.rejects(client.request('invalid-envelope', value), /protocol error: invalid RPC message/)
  })
}

for (const method of ['eof', 'partial-eof']) {
  test(`${method} rejects pending requests even while the child stays alive`, testOptions, async (t) => {
    const { client, errors } = await fixture(t)
    await assert.rejects(client.request(method), method === 'eof' ? /stdout closed/ : /incomplete JSONL message/)
    assert.equal(errors.length, 1)
  })
}

test('a final reply is consumed before process exit', testOptions, async (t) => {
  const { client } = await fixture(t)
  assert.equal(await client.request('reply-and-exit', unicodeText), unicodeText)
})

test('close immediately rejects requests and prevents a cancelled client from restarting', testOptions, async (t) => {
  const { client, errors } = await fixture(t)
  const waiting = once(client, 'notification')
  const pending = assert.rejects(client.request('wait'), /closed/)
  await waiting
  client.close()
  await pending
  await assert.rejects(client.initialize(), /closed/)
  assert.deepEqual(errors, [])
})

for (const method of ['initialize', 'skills/extraRoots/set', 'thread/start', 'thread/resume']) {
  test(`${method} has a bounded deadline even after a notification`, testOptions, async (t) => {
    const { client, errors } = await fixture(t, {
      env: { TRANSPORT_FIXTURE_STALL: method },
    })
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const waiting = once(client, 'notification')
    const rejected = assert.rejects(client.request(method), new RegExp(`${method} timed out after 120000 ms`))
    await waiting
    t.mock.timers.tick(120_000)
    await rejected
    t.mock.timers.reset()
    assert.equal(errors.length, 1)
    await assert.rejects(client.request('echo', 'late'), /closed/)
  })
}

test('completed startup deadlines are cleared and do not apply to model execution RPCs', testOptions, async (t) => {
  const { client, errors } = await fixture(t, {
    startupRequestTimeoutMs: 500,
    env: { TRANSPORT_FIXTURE_STALL: 'turn/start' },
  })
  await client.initialize()
  let settled = false
  const pending = client.request('turn/start').finally(() => { settled = true })
  const rejection = assert.rejects(pending, /closed/)
  await delay(650)
  assert.equal(settled, false)
  assert.deepEqual(errors, [])
  client.close()
  await rejection
})

test('an RPC error rejects only its request and leaves the transport usable', testOptions, async (t) => {
  const { client, errors } = await fixture(t)
  await assert.rejects(client.request('rpc-error'), /Fixture RPC failed/)
  assert.equal(await client.request('echo', 'still connected'), 'still connected')
  assert.deepEqual(errors, [])
})

test('request-only clients receive protocol failure without an unhandled error event', testOptions, async (t) => {
  const { client } = await fixture(t)
  client.removeAllListeners('error')
  await assert.rejects(client.request('malformed'), /protocol error/)
})
