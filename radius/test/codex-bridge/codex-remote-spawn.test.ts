import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { CodexAppServerClient } from '../../src/main/lib/codex/app-server-client.ts'
import { buildRemoteCodexCommand, CODEX_REMOTE_HOME, type CodexRemoteSpawn } from '../../src/main/lib/codex/remote-spawn.ts'
import { lendCodexSignIn, chatgptAccountOfToken } from '../../src/main/lib/codex/remote-auth.ts'
import {
  CODEX_REMOTE_UNSUPPORTED_SIGN_IN_MESSAGE,
  prepareCodexAppServerNativeConfig,
  registerCodexBridgeNativeConfigHandlers,
  type CodexBridgeResolvedNativeConfig,
} from '../../src/main/lib/codex/native-config.ts'
import { CODEX_REMOTE_AUTH_MISSING_MESSAGE } from '../../src/main/lib/codex/remote-auth.ts'
import { codexRemoteLocationFromEnv, prepareCodexRemote } from '../../src/main/lib/codex/remote-runtime.ts'
import type { RemoteHost } from '../../src/main/lib/remote-macs/host.ts'

const skip = process.platform !== 'darwin'
const pinned: CodexRemoteSpawn['pinned'] = {
  version: '0.171.0',
  executable: { arm64: 'package/vendor/aarch64-apple-darwin/bin/codex', x64: 'package/vendor/x86_64-apple-darwin/bin/codex' },
}

/**
 * A stand-in "other Mac": ssh is replaced by a script that runs the remote
 * command line on this Mac with HOME pointing at a separate folder. Its Codex
 * is a small program that answers `initialize` with where and how it runs.
 */
function otherMac(t: test.TestContext, options: { runtime?: boolean } = {}): { host: RemoteHost; home: string; work: string; ran: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'radius-remote-codex-')))
  const home = join(root, 'remote-home')
  const work = join(home, 'work')
  const ran = join(root, 'codex-ran')
  mkdirSync(work, { recursive: true })
  const ssh = join(root, 'fake-ssh')
  writeFileSync(ssh, `#!/bin/sh\nfor last; do :; done\nHOME=${JSON.stringify(home)} exec /bin/sh -c "$last"\n`)
  chmodSync(ssh, 0o755)
  if (options.runtime !== false) {
    const executable = join(home, '.radius/agent-runtimes/codex', pinned.version, `darwin-${process.arch}`, pinned.executable[process.arch as 'arm64' | 'x64'])
    mkdirSync(dirname(executable), { recursive: true })
    const program = join(root, 'fake-codex.mjs')
    writeFileSync(program, [
      "import { createInterface } from 'node:readline'",
      "import { writeFileSync } from 'node:fs'",
      `writeFileSync(${JSON.stringify(ran)}, 'ran')`,
      "createInterface({ input: process.stdin }).on('line', (line) => {",
      '  const message = JSON.parse(line)',
      "  if (message.method === 'initialize') process.stdout.write(JSON.stringify({ id: message.id, result: { codexHome: process.env.CODEX_HOME, cwd: process.cwd(), argv: process.argv.slice(2) } }) + '\\n')",
      '})',
    ].join('\n'))
    writeFileSync(executable, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${JSON.stringify(process.execPath)} ${JSON.stringify(program)} "$@"\n`)
    chmodSync(executable, 0o755)
  }
  const previous = process.env.RADIUS_SSH
  process.env.RADIUS_SSH = ssh
  t.after(() => {
    if (previous === undefined) delete process.env.RADIUS_SSH
    else process.env.RADIUS_SSH = previous
    rmSync(root, { recursive: true, force: true })
  })
  return { host: { name: 'mini', target: 'mini' }, home, work, ran }
}

function remoteClient(t: test.TestContext, remote: CodexRemoteSpawn): CodexAppServerClient {
  const client = new CodexAppServerClient({ remote })
  client.on('error', () => {})
  t.after(() => client.close())
  return client
}

test('Codex starts on the other Mac from the pinned runtime, in a home of its own and the folder asked for', { skip }, async (t) => {
  const { host, home, work } = otherMac(t)
  const client = remoteClient(t, { host, cwd: work, pinned })
  const started = await client.initialize() as { codexHome: string; cwd: string; argv: string[] }
  assert.equal(started.codexHome, join(home, CODEX_REMOTE_HOME))
  assert.equal(started.cwd, work)
  assert.deepEqual(started.argv.slice(0, 2), ['app-server', '--stdio'])
  // The person's own ~/.codex there is not what it uses, and its home is private to them.
  assert.equal(statSync(join(home, CODEX_REMOTE_HOME)).mode & 0o777, 0o700)
  assert.equal(existsSync(join(home, '.codex')), false)
})

test('a different Mac at the same address is sent nothing, and the reason reaches the caller', { skip }, async (t) => {
  const { host, work, ran } = otherMac(t)
  const client = remoteClient(t, { host: { ...host, machineId: `m_${'0'.repeat(32)}` }, cwd: work, pinned })
  await assert.rejects(() => client.initialize(), /Codex could not start on mini: radius: a different Mac now answers here/)
  assert.equal(existsSync(ran), false, 'Codex was not started there')
})

test('a missing folder or runtime on the other Mac is said in words', { skip }, async (t) => {
  const there = otherMac(t)
  await assert.rejects(
    () => remoteClient(t, { host: there.host, cwd: join(there.home, 'nope'), pinned }).initialize(),
    /Codex could not start on mini: radius-remote-codex: no such folder on this Mac: .*nope/,
  )
  const bare = otherMac(t, { runtime: false })
  await assert.rejects(
    () => remoteClient(t, { host: bare.host, cwd: bare.work, pinned }).initialize(),
    /Codex could not start on mini: radius-remote-codex: Radius's Codex 0\.171\.0 is not installed on this Mac/,
  )
})

test('what becomes part of a command line on the other Mac is held to plain path characters', () => {
  const host: RemoteHost = { name: 'mini', target: 'mini' }
  assert.throws(() => buildRemoteCodexCommand({ host, cwd: 'work', pinned }, []), /not an absolute path/)
  assert.throws(() => buildRemoteCodexCommand({ host, cwd: '/w', pinned: { ...pinned, version: '1; rm -rf ~' } }, []), /not a runtime version/)
  assert.throws(
    () => buildRemoteCodexCommand({ host, cwd: '/w', pinned: { ...pinned, executable: { ...pinned.executable, arm64: '../../bin/sh' } } }, []),
    /not a path inside a runtime/,
  )
  // A folder name with a quote in it travels as one argument.
  const command = buildRemoteCodexCommand({ host, cwd: "/Users/dev/it's here", pinned }, ['app-server'])
  assert.match(command.args.at(-1) ?? '', /'\/Users\/m6\/it'\\''s here'/)
})

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'none' })}.${part(claims)}.signature`
}

test('the sign-in lent to another Mac is the current access token of the one kept here, with its account', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'radius-codex-lend-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const requests: Array<{ method: string; params: unknown; home: string | undefined }> = []
  const lent = token({ 'https://api.openai.com/auth': { chatgpt_account_id: 'acct-1', chatgpt_plan_type: 'pro' } })
  const clientFor = (status: unknown) => (options: { env?: NodeJS.ProcessEnv }) => ({
    initialize: async () => ({}),
    request: async <T>(method: string, params?: unknown) => {
      requests.push({ method, params, home: options.env?.CODEX_HOME })
      return status as T
    },
    close: () => {},
  })
  const env = { HOME: root, RADIUS_HOME: join(root, '.radius'), PATH: '/usr/bin:/bin' }
  assert.deepEqual(
    await lendCodexSignIn({ env, clientFactory: clientFor({ authMethod: 'chatgpt', authToken: lent }) }),
    { accessToken: lent, chatgptAccountId: 'acct-1', chatgptPlanType: 'pro' },
  )
  // Asked of the home kept for other Macs, with a renewal when one is due; the chats' own sign-ins are not touched.
  assert.deepEqual(requests, [{
    method: 'getAuthStatus',
    params: { includeToken: true, refreshToken: true },
    home: join(root, '.radius/agents/codex/other-macs'),
  }])
  // Nobody has signed in, an API key is not a ChatGPT sign-in, and a token that names no account cannot be lent.
  assert.equal(await lendCodexSignIn({ env, clientFactory: clientFor({ authMethod: null, authToken: null }) }), null)
  assert.equal(await lendCodexSignIn({ env, clientFactory: clientFor({ authMethod: 'apikey', authToken: 'sk-x' }) }), null)
  assert.equal(await lendCodexSignIn({ env, clientFactory: clientFor({ authMethod: 'chatgpt', authToken: token({}) }) }), null)
  assert.equal(chatgptAccountOfToken('not-a-token'), null)
})

test('a turn on another Mac signs Codex in there with the lent token, and renews it when asked', async () => {
  const host: RemoteHost = { name: 'mini', target: 'mini' }
  const remote: CodexRemoteSpawn = { host, cwd: '/Users/dev', pinned }
  const lent = { accessToken: 'token-1', chatgptAccountId: 'acct-1', chatgptPlanType: 'pro' }
  const fakeClient = () => {
    const requests: Array<{ method: string; params: unknown }> = []
    const handlers = new Map<string, (params: unknown) => unknown>()
    const client = {
      request: async (method: string, params: unknown) => { requests.push({ method, params }); return {} },
      onServerRequest: (method: string, handler: (params: unknown) => unknown) => { handlers.set(method, handler) },
    } as unknown as CodexAppServerClient
    return { client, requests, handlers }
  }
  const chatgpt = { configMode: 'radius-chatgpt' } as CodexBridgeResolvedNativeConfig

  const there = fakeClient()
  registerCodexBridgeNativeConfigHandlers(there.client, chatgpt, remote, { lend: async () => ({ ...lent, accessToken: 'token-2' }) })
  assert.deepEqual(await prepareCodexAppServerNativeConfig(there.client, chatgpt, remote, { lend: async () => lent }), { ok: true })
  assert.deepEqual(there.requests, [{ method: 'account/login/start', params: { type: 'chatgptAuthTokens', ...lent } }])
  // Codex there found its token refused: it gets the current one from here.
  assert.deepEqual(
    await there.handlers.get('account/chatgptAuthTokens/refresh')?.({ reason: 'unauthorized' }),
    { ...lent, accessToken: 'token-2' },
  )

  // Nobody signed in for other Macs: the turn is told how to fix that, and nothing is sent.
  const signedOut = fakeClient()
  assert.deepEqual(
    await prepareCodexAppServerNativeConfig(signedOut.client, chatgpt, remote, { lend: async () => null }),
    { ok: false, message: CODEX_REMOTE_AUTH_MISSING_MESSAGE },
  )
  assert.deepEqual(signedOut.requests, [])

  // A chat on an API key or the person's own Codex configuration has no sign-in that can be lent.
  for (const configMode of ['radius-api-key', 'user'] as const) {
    const other = fakeClient()
    assert.deepEqual(
      await prepareCodexAppServerNativeConfig(other.client, { configMode } as CodexBridgeResolvedNativeConfig, remote, { lend: async () => lent }),
      { ok: false, message: CODEX_REMOTE_UNSUPPORTED_SIGN_IN_MESSAGE },
    )
    assert.deepEqual(other.requests, [])
  }

  // On this Mac nothing changes: no sign-in is sent and no handler is added.
  const here = fakeClient()
  registerCodexBridgeNativeConfigHandlers(here.client, chatgpt)
  assert.deepEqual(await prepareCodexAppServerNativeConfig(here.client, chatgpt), { ok: true })
  assert.deepEqual(here.requests, [])
  assert.equal(here.handlers.size, 0)
})

test('where a Codex turn runs is a Mac that was added and a folder there', async () => {
  assert.deepEqual(codexRemoteLocationFromEnv({ RADIUS_CODEX_REMOTE_LOCATION: ' mini:/Users/dev/app ' }), { host: 'mini', cwd: '/Users/dev/app' })
  for (const value of [undefined, '', 'mini', 'mini:app', ':/Users/dev']) {
    assert.equal(codexRemoteLocationFromEnv({ RADIUS_CODEX_REMOTE_LOCATION: value }), null)
  }
  const host: RemoteHost = { name: 'mini', target: 'mini', machineId: `m_${'a'.repeat(32)}` }
  const prepared: Array<{ host: string; agentId: string; label: string; version: string }> = []
  const dependencies = {
    findHost: (name: string) => (name === 'mini' ? host : null),
    prepareHost: async (at: RemoteHost, plan: { agentId: string; label: string; version: string }) => {
      prepared.push({ host: at.name, agentId: plan.agentId, label: plan.label, version: plan.version })
      return { home: '/Users/dev', arch: 'arm64', installed: false }
    },
    pinnedPlan: () => ({ plan: { agentId: 'codex', label: 'Codex', version: pinned.version, executable: pinned.executable.arm64, downloads: {} }, pinned }),
  }
  assert.deepEqual(await prepareCodexRemote({ host: 'mini', cwd: '/Users/dev/app' }, dependencies), { host, cwd: '/Users/dev/app', pinned })
  assert.deepEqual(prepared, [{ host: 'mini', agentId: 'codex', label: 'Codex', version: '0.171.0' }])
  await assert.rejects(
    () => prepareCodexRemote({ host: 'studio', cwd: '/x' }, dependencies),
    /"studio" is not one of this Mac's other Macs\. Add it with: radius machine add <ssh-target>/,
  )
})
