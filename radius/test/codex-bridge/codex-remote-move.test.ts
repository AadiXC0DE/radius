import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { CODEX_REMOTE_UNSUPPORTED_SIGN_IN_MESSAGE } from '../../src/main/lib/codex/native-config.ts'
import { CodexOtherMacsSignIn } from '../../src/main/lib/codex/other-macs-sign-in.ts'
import { CODEX_REMOTE_AUTH_MISSING_MESSAGE } from '../../src/main/lib/codex/remote-auth.ts'
import {
  carryCodexThread,
  createCodexWorkspaceTool,
  describeCodexPlace,
  otherMacsEnabled,
  resolveCodexMove,
  rolloutPathOnHost,
  type ResolveCodexMoveDependencies,
} from '../../src/main/lib/codex/remote-move.ts'
import { CodexBridgeThreadStore } from '../../src/main/lib/codex/thread-map.ts'
import { codexWorkspaceMoveRow } from '../../src/main/lib/codex/codex-canonical-events.ts'
import { openAgentChatDatabase } from '../../src/main/lib/chat/chat-sqlite.ts'
import type { RemoteHost } from '../../src/main/lib/remote-macs/host.ts'

function scratch(t: test.TestContext): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'radius-codex-move-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

test('the Codex runner reads the Other Macs switch where Radius keeps it, and the environment wins', (t) => {
  const home = scratch(t)
  const env = (extra: Record<string, string> = {}) => ({ RADIUS_HOME: home, ...extra })
  // No config file yet: never turned on.
  assert.equal(otherMacsEnabled(env()), false)
  writeFileSync(join(home, 'config.toml'), 'version = 1\n\n[preferences]\nclaude_code_other_macs = true\n')
  assert.equal(otherMacsEnabled(env()), true)
  assert.equal(otherMacsEnabled(env({ RADIUS_CLAUDE_REMOTE_WORKSPACES: '0' })), false)
  writeFileSync(join(home, 'config.toml'), 'version = 1\n\n[preferences]\nclaude_code_other_macs = false\n')
  assert.equal(otherMacsEnabled(env()), false)
  assert.equal(otherMacsEnabled(env({ RADIUS_CLAUDE_REMOTE_WORKSPACES: '1' })), true)
  writeFileSync(join(home, 'config.toml'), 'this is = not [toml')
  assert.equal(otherMacsEnabled(env()), false)
})

const mini: RemoteHost = { name: 'mini', target: 'mini', user: 'm6' }

function moveDependencies(overrides: Partial<ResolveCodexMoveDependencies> = {}): ResolveCodexMoveDependencies {
  return {
    env: { RADIUS_CLAUDE_REMOTE_WORKSPACES: '1' },
    findHost: (name) => (name === 'mini' ? mini : null),
    prepareHost: async () => ({ home: '/Users/dev', arch: 'arm64', installed: false }),
    pinnedPlan: () => ({
      plan: { agentId: 'codex', label: 'Codex', version: '0.171.0', executable: 'package/vendor/aarch64-apple-darwin/bin/codex', downloads: {} },
      pinned: { version: '0.171.0', executable: { arm64: 'a', x64: 'b' } },
    }),
    folderExists: async (_place, folder) => folder === '/Users/dev' || folder === '/Users/dev/app',
    foldersNear: async (_place, _folder, home) => ({ folder: home, names: ['app'] }),
    signedIn: async () => true,
    ...overrides,
  }
}

test('a move is checked before anything is stopped, and each refusal is a sentence the model can repeat', async () => {
  const chatgpt = { localCwd: '/Users/me/app', configMode: 'radius-chatgpt' as const }
  const message = async (...args: Parameters<typeof resolveCodexMove>): Promise<string> => {
    const resolved = await resolveCodexMove(...args)
    return resolved.ok ? '' : resolved.message
  }
  // No folder named: that Mac's home folder, with the home it was found under for placing the history file.
  assert.deepEqual(await resolveCodexMove({ host: 'mini', cwd: null }, null, chatgpt, moveDependencies()), { ok: true, to: { host: 'mini', cwd: '/Users/dev' }, home: '/Users/dev' })
  assert.deepEqual(await resolveCodexMove({ host: 'mini', cwd: '~/app/' }, null, chatgpt, moveDependencies()), { ok: true, to: { host: 'mini', cwd: '/Users/dev/app' }, home: '/Users/dev' })

  assert.equal(
    await message({ host: 'mini', cwd: '/Users/me/app' }, null, chatgpt, moveDependencies()),
    'There is no folder /Users/me/app on mini. The home folder there is /Users/dev; it has these folders: app. Leave the path out to start in the home folder.',
  )
  assert.match(await message({ host: 'mini', cwd: 'app' }, null, chatgpt, moveDependencies()), /^"app" is not an absolute path\./)
  assert.match(await message({ host: 'studio', cwd: null }, null, chatgpt, moveDependencies()), /^"studio" is not one of this Mac's other Macs\./)
  assert.equal(
    await message({ host: 'mini', cwd: null }, null, chatgpt, moveDependencies({ env: { RADIUS_CLAUDE_REMOTE_WORKSPACES: '0' } })),
    'Working on other Macs is turned off. Tell the person they can turn it on in Radius Settings, AI, Other Macs.',
  )
  assert.equal(await message({ host: 'mini', cwd: null }, null, chatgpt, moveDependencies({ signedIn: async () => false })), CODEX_REMOTE_AUTH_MISSING_MESSAGE)
  // A chat on an API key or the person's own configuration has no sign-in that can be lent: said before the Mac is touched.
  let prepared = 0
  for (const configMode of ['radius-api-key', 'user'] as const) {
    assert.equal(
      await message({ host: 'mini', cwd: null }, null, { ...chatgpt, configMode }, moveDependencies({ prepareHost: async () => { prepared += 1; return { home: '/Users/dev', arch: 'arm64', installed: false } } })),
      CODEX_REMOTE_UNSUPPORTED_SIGN_IN_MESSAGE,
    )
  }
  assert.equal(prepared, 0)
  assert.match(
    await message({ host: 'mini', cwd: null }, null, chatgpt, moveDependencies({ prepareHost: async () => { throw new Error('Could not get mini ready for Codex 0.171.0: Connection refused') } })),
    /Connection refused/,
  )

  // Already there, with or without a folder named; and home is where it is when it never left.
  const onMini = { host: 'mini', cwd: '/Users/dev/app' }
  assert.equal(await message({ host: 'mini', cwd: null }, onMini, chatgpt, moveDependencies()), 'This session is already on mini:/Users/dev/app.')
  assert.equal(await message({ host: 'mini', cwd: '/Users/dev/app' }, onMini, chatgpt, moveDependencies()), 'This session is already on mini:/Users/dev/app.')
  assert.equal(await message(null, null, chatgpt, moveDependencies()), 'This session is already on this Mac:/Users/me/app.')
  // Coming home needs neither the switch nor a sign-in.
  assert.deepEqual(
    await resolveCodexMove(null, onMini, chatgpt, moveDependencies({ env: { RADIUS_CLAUDE_REMOTE_WORKSPACES: '0' }, signedIn: async () => false })),
    { ok: true, to: null },
  )
  assert.equal(describeCodexPlace(null, '/Users/me/app'), 'this Mac:/Users/me/app')
})

test('the tool names the Macs and their accounts, and hands the model\'s request on as asked', async () => {
  const asked: unknown[] = []
  const tool = createCodexWorkspaceTool({
    hosts: [mini, { name: 'studio', target: 'studio' }],
    requestMove: async (to, toolCallId) => {
      asked.push({ to, toolCallId })
      return to ? { ok: true, message: 'scheduled' } : { ok: false, message: 'already here' }
    },
  })
  assert.equal(tool.name, 'switch_workspace')
  assert.match(tool.description, /Machines: "local" \(the Mac Radius runs on\), "mini" \(account m6\), "studio"\./)
  // Codex keeps a thread's tools as they were made, so the description does not say where the session is.
  assert.doesNotMatch(tool.description, /This session is now on/)
  assert.deepEqual((tool.parameters as { required?: string[] }).required, ['machine'])

  const run = async (input: unknown) => tool.execute('call-1', tool.prepareArguments(input))
  assert.deepEqual(await run({ machine: ' mini ' }), { content: [{ type: 'text', text: 'scheduled' }], isError: false })
  assert.deepEqual(await run({ machine: 'mini', path: '~/app' }), { content: [{ type: 'text', text: 'scheduled' }], isError: false })
  assert.deepEqual(await run({ machine: 'local', path: '/ignored' }), { content: [{ type: 'text', text: 'already here' }], isError: true })
  assert.deepEqual(await run({}), { content: [{ type: 'text', text: 'Name the machine to move to.' }], isError: true })
  assert.deepEqual(asked, [
    { to: { host: 'mini', cwd: null }, toolCallId: 'call-1' },
    { to: { host: 'mini', cwd: '~/app' }, toolCallId: 'call-1' },
    { to: null, toolCallId: 'call-1' },
  ])
})

test('a thread\'s history file keeps its place by date under Radius\'s Codex home on the other Mac', async () => {
  assert.equal(
    rolloutPathOnHost('/Users/dev', '/Users/me/.radius/agents/codex/chatgpt/sessions/2026/11/21/rollout-a.jsonl'),
    '/Users/dev/.radius/remote-codex/home/sessions/2026/11/21/rollout-a.jsonl',
  )
  // From one other Mac to another, the same place again.
  assert.equal(
    rolloutPathOnHost('/Users/studio', '/Users/dev/.radius/remote-codex/home/sessions/2026/11/21/rollout-a.jsonl'),
    '/Users/studio/.radius/remote-codex/home/sessions/2026/11/21/rollout-a.jsonl',
  )
  assert.equal(rolloutPathOnHost('/Users/dev', '/odd/place/rollout-a.jsonl'), '/Users/dev/.radius/remote-codex/home/sessions/rollout-a.jsonl')

  const copies: unknown[] = []
  await carryCodexThread({ place: null, rolloutPath: '/here/r.jsonl' }, { place: mini, rolloutPath: '/there/r.jsonl' }, async (from, to, what) => { copies.push({ from, to, what }) })
  assert.deepEqual(copies, [{ from: { place: null, path: '/here/r.jsonl' }, to: { place: mini, path: '/there/r.jsonl' }, what: 'the conversation' }])
})

test('where a thread runs is kept with the thread, with the history files a move needs', (t) => {
  const root = scratch(t)
  const store = new CodexBridgeThreadStore(openAgentChatDatabase({ dbPath: join(root, 'chat.sqlite') }))
  assert.equal(store.getLocation('c1'), null)
  const away = { host: 'mini', cwd: '/Users/dev', rolloutPath: '/Users/dev/.radius/remote-codex/home/sessions/r.jsonl', homeRolloutPath: '/Users/me/.codex/sessions/r.jsonl' }
  store.setLocation('c1', away)
  assert.deepEqual(store.getLocation('c1'), away)
  store.setLocation('c1', { ...away, cwd: '/Users/dev/app', homeRolloutPath: null })
  assert.deepEqual(store.getLocation('c1'), { ...away, cwd: '/Users/dev/app', homeRolloutPath: null })
  assert.equal(store.getLocation('c2'), null)
  store.setLocation('c1', null)
  assert.equal(store.getLocation('c1'), null)
})

test('the move row is live while the thread is on its way, then says where it went or why it did not go', () => {
  const args = { machine: 'mini' }
  const moving = codexWorkspaceMoveRow('call-1', args, { state: 'moving' })
  assert.deepEqual([moving.kind, moving.status, moving.payload?.toolId, moving.payload?.toolName, moving.payload?.args], ['tool.started', 'running', 'call-1', 'switch_workspace', args])
  const moved = codexWorkspaceMoveRow('call-1', args, { state: 'moved', text: 'From here\nTo there\nTook 1.0 s' })
  assert.deepEqual([moved.kind, moved.status, moved.payload?.result], ['tool.completed', 'completed', { success: { text: 'From here\nTo there\nTook 1.0 s', move: { state: 'moved' } } }])
  const failed = codexWorkspaceMoveRow('call-1', args, { state: 'failed', text: 'disk full' })
  assert.deepEqual([failed.kind, failed.status, failed.payload?.result], ['tool.completed', 'failed', { error: { message: 'disk full' } }])
})

test('the Codex sign-in for other Macs is Codex\'s own sign-in in a home kept for it', async (t) => {
  const radiusHome = scratch(t)
  const env = { HOME: radiusHome, RADIUS_HOME: radiusHome, PATH: '/usr/bin:/bin' }
  const authPath = join(radiusHome, 'agents/codex/other-macs/auth.json')
  const writeAuth = (auth: unknown): void => {
    mkdirSync(join(radiusHome, 'agents/codex/other-macs'), { recursive: true })
    writeFileSync(authPath, JSON.stringify(auth))
  }
  let release: () => void = () => {}
  let logouts = 0
  const signIn = new CodexOtherMacsSignIn({
    env,
    login: (signal) => new Promise<void>((resolve, reject) => {
      release = () => { writeAuth({ auth_mode: 'chatgpt', tokens: { refresh_token: 'r', access_token: 'a' } }); resolve() }
      signal.addEventListener('abort', () => reject(new Error('Codex login canceled.')))
    }),
    logout: async () => { logouts += 1 },
  })
  assert.deepEqual(await signIn.status(), { state: 'signed-out' })

  const first = signIn.signIn()
  assert.deepEqual(await signIn.status(), { state: 'signing-in' })
  assert.deepEqual(await signIn.signIn(), { ok: false, message: 'A sign-in is already under way.' })
  release()
  assert.deepEqual(await first, { ok: true })
  assert.deepEqual(await signIn.status(), { state: 'signed-in' })

  // Signing out goes through Codex, and the file is gone afterwards whatever Codex did with it.
  await signIn.signOut()
  assert.equal(logouts, 1)
  assert.deepEqual(await signIn.status(), { state: 'signed-out' })
  assert.throws(() => readFileSync(authPath))

  // A canceled sign-in is told apart from a failed one, and an API key in that home is not a sign-in to lend.
  const canceled = signIn.signIn()
  signIn.cancel()
  assert.deepEqual(await canceled, { ok: false, canceled: true })
  writeAuth({ auth_mode: 'apikey', OPENAI_API_KEY: 'sk-x' })
  assert.deepEqual(await signIn.status(), { state: 'signed-out' })
  const failing = new CodexOtherMacsSignIn({ env, login: async () => { throw new Error('Codex login timed out.') } })
  assert.deepEqual(await failing.signIn(), { ok: false, message: 'Codex login timed out.' })
})
