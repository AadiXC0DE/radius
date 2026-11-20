import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  claudeProjectFolder,
  copyTranscript,
  findRemoteHost,
  folderExists,
  listRemoteHosts,
  mirrorFolder,
  prepareHost,
  resetPreparedHosts,
  runScript,
  type RemoteHost,
} from '../../src/main/lib/claude-code/remote-host.ts'

/**
 * A stand-in "other Mac": ssh is replaced by a script that runs the remote
 * command line on this Mac with HOME pointing at a separate folder, the way
 * sshd hands a command line to the login shell.
 */
function otherMac(t: test.TestContext): { host: RemoteHost; home: string; root: string } {
  const root = mkdtempSync(join(tmpdir(), 'radius-remote-host-'))
  const home = join(root, 'remote-home')
  mkdirSync(home)
  const ssh = join(root, 'fake-ssh')
  writeFileSync(ssh, `#!/bin/sh\nfor last; do :; done\nHOME=${JSON.stringify(home)} exec /bin/sh -c "$last"\n`)
  chmodSync(ssh, 0o755)
  const previous = { ssh: process.env.RADIUS_SSH, radiusHome: process.env.RADIUS_HOME, hosts: process.env.RADIUS_CLAUDE_REMOTE_HOSTS }
  process.env.RADIUS_SSH = ssh
  process.env.RADIUS_HOME = join(root, 'radius-home')
  resetPreparedHosts()
  t.after(() => {
    for (const [name, value] of [['RADIUS_SSH', previous.ssh], ['RADIUS_HOME', previous.radiusHome], ['RADIUS_CLAUDE_REMOTE_HOSTS', previous.hosts]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    rmSync(root, { recursive: true, force: true })
  })
  return { host: { name: 'mini', target: 'mini' }, home, root }
}

test('hosts come from added Macs plus the environment list, by name', (t) => {
  otherMac(t)
  const env = { RADIUS_CLAUDE_REMOTE_HOSTS: 'mini, studio=michael@studio.local ,bad name=x, =y' }
  assert.deepEqual(listRemoteHosts(env), [
    { name: 'mini', target: 'mini' },
    { name: 'studio', target: 'michael@studio.local' },
  ])
  assert.deepEqual(findRemoteHost('studio', env), { name: 'studio', target: 'michael@studio.local' })
  assert.equal(findRemoteHost('nope', env), null)
})

test('a script runs on the other Mac with its own home folder, and arguments survive quoting', async (t) => {
  const { host, home } = otherMac(t)
  const result = await runScript(host, 'printf "%s|%s|%s" "$HOME" "$1" "$2"', ["it's", 'two words'])
  assert.equal(result.status, 0)
  assert.equal(result.stdout, `${home}|it's|two words`)
  assert.equal(await folderExists(host, home), true)
  assert.equal(await folderExists(host, join(home, 'missing')), false)
})

test('a host with the pinned runtime is ready without installing anything', async (t) => {
  const { host, home } = otherMac(t)
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const runtime = join(home, '.radius', 'agent-runtimes', 'claude-code', '0.3.312', `darwin-${arch}`, 'package')
  mkdirSync(runtime, { recursive: true })
  writeFileSync(join(runtime, 'claude'), '#!/bin/sh\n')
  chmodSync(join(runtime, 'claude'), 0o755)
  const ready = await prepareHost(host, { version: '0.3.312', executable: 'package/claude', downloads: {} })
  assert.deepEqual(ready, { home, arch, installed: false })
})

test('a host without the runtime and without a download for it fails with a reason, and is tried again next time', async (t) => {
  const { host, home } = otherMac(t)
  const plan = { version: '0.3.312', executable: 'package/claude', downloads: {} }
  await assert.rejects(() => prepareHost(host, plan), /Could not get mini ready for Claude Code 0\.3\.312: Radius has no Claude Code 0\.3\.312 download for this Mac/)
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const runtime = join(home, '.radius', 'agent-runtimes', 'claude-code', '0.3.312', `darwin-${arch}`, 'package')
  mkdirSync(runtime, { recursive: true })
  writeFileSync(join(runtime, 'claude'), '#!/bin/sh\n')
  chmodSync(join(runtime, 'claude'), 0o755)
  assert.equal((await prepareHost(host, plan)).installed, false)
})

test('a transcript and its subagent folder move to the other Mac and back, into the folder Claude Code reads', async (t) => {
  const { host, home, root } = otherMac(t)
  const id = '11111111-2222-4333-8444-555555555555'
  const localHome = join(root, 'local-claude')
  const localProject = join(localHome, 'projects', claudeProjectFolder('/Users/me/my app'))
  mkdirSync(join(localProject, id, 'subagents'), { recursive: true })
  writeFileSync(join(localProject, `${id}.jsonl`), '{"n":1}\n')
  writeFileSync(join(localProject, id, 'subagents', 'agent-a.jsonl'), '{"sub":1}\n')
  // An older copy in another project folder must not be the one that moves.
  const stale = join(localHome, 'projects', '-elsewhere')
  mkdirSync(stale, { recursive: true })
  writeFileSync(join(stale, `${id}.jsonl`), '{"stale":1}\n')
  utimesSync(join(stale, `${id}.jsonl`), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000))

  await copyTranscript(id, { place: null, claudeHome: localHome, cwd: '/Users/me/my app' }, { place: host, cwd: '/Users/dev/app' })
  const remoteProject = join(home, '.claude', 'projects', '-Users-m6-app')
  assert.equal(readFileSync(join(remoteProject, `${id}.jsonl`), 'utf8'), '{"n":1}\n')
  assert.equal(readFileSync(join(remoteProject, id, 'subagents', 'agent-a.jsonl'), 'utf8'), '{"sub":1}\n')

  // The session ran there and grew; bring it back to a different local folder.
  writeFileSync(join(remoteProject, `${id}.jsonl`), '{"n":1}\n{"n":2}\n')
  await copyTranscript(id, { place: host, cwd: '/Users/dev/app' }, { place: null, claudeHome: localHome, cwd: '/Users/me/back' })
  assert.equal(readFileSync(join(localHome, 'projects', '-Users-me-back', `${id}.jsonl`), 'utf8'), '{"n":1}\n{"n":2}\n')

  await assert.rejects(
    () => copyTranscript('99999999-2222-4333-8444-555555555555', { place: host, cwd: '/x' }, { place: null, claudeHome: localHome, cwd: '/y' }),
    /Could not read the conversation where it was running: no transcript for session/,
  )
  await assert.rejects(() => copyTranscript('../../etc', { place: null, cwd: '/x' }, { place: host, cwd: '/y' }), /not a Claude session id/)
})

test('mirroring a folder copies new and newer files, keeps files that are newer at the destination, and deletes nothing', async (t) => {
  const { host, home, root } = otherMac(t)
  const local = join(root, 'memory')
  const remote = join(home, '.radius', 'remote-claude', 'memory', 'p')
  mkdirSync(local)
  writeFileSync(join(local, 'MEMORY.md'), 'index v1\n')
  writeFileSync(join(local, 'fact.md'), 'local fact\n')
  await mirrorFolder({ place: null, folder: local }, { place: host, folder: remote })
  assert.equal(readFileSync(join(remote, 'MEMORY.md'), 'utf8'), 'index v1\n')

  // The other Mac writes a new note and updates the index; this Mac's fact.md is edited later still.
  writeFileSync(join(remote, 'new-note.md'), 'written there\n')
  writeFileSync(join(remote, 'MEMORY.md'), 'index v2\n')
  const past = new Date(Date.now() - 120_000)
  utimesSync(join(local, 'MEMORY.md'), past, past)
  utimesSync(join(remote, 'fact.md'), past, past)
  writeFileSync(join(local, 'fact.md'), 'edited here later\n')
  writeFileSync(join(local, 'only-here.md'), 'stays\n')
  await mirrorFolder({ place: host, folder: remote }, { place: null, folder: local })
  assert.equal(readFileSync(join(local, 'new-note.md'), 'utf8'), 'written there\n')
  assert.equal(readFileSync(join(local, 'MEMORY.md'), 'utf8'), 'index v2\n')
  assert.equal(readFileSync(join(local, 'fact.md'), 'utf8'), 'edited here later\n')
  assert.equal(existsSync(join(local, 'only-here.md')), true)

  // A folder that does not exist yet is an empty copy, not an error.
  await mirrorFolder({ place: null, folder: join(root, 'no-such-folder') }, { place: host, folder: join(home, 'empty-target') })
  assert.equal(existsSync(join(home, 'empty-target')), true)
})
