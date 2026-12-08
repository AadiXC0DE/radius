import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createHash } from 'node:crypto'
import {
  addHostForMoves,
  attachmentNamesInTranscript,
  claudeProjectFolder,
  copyFile,
  copyTranscript,
  MACHINE_ID_SCRIPT,
  findRemoteHost,
  folderExists,
  foldersNear,
  listRemoteHosts,
  mirrorFolder,
  prepareHost,
  resetPreparedHosts,
  runScript,
  type RemoteHost,
} from '../../src/main/lib/remote-macs/host.ts'

// The stand-in "other Mac" below is this Mac, so this Mac's own id (cached by
// the CLI on first use) must differ from what the other Mac reports.
process.env.RADIUS_MACHINE_ID = `m_${'b'.repeat(32)}`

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
  const env = { RADIUS_CLAUDE_REMOTE_HOSTS: 'mini, studio=dev@studio.local ,bad name=x, =y' }
  assert.deepEqual(listRemoteHosts(env), [
    { name: 'mini', target: 'mini' },
    { name: 'studio', target: 'dev@studio.local' },
  ])
  assert.deepEqual(findRemoteHost('studio', env), { name: 'studio', target: 'dev@studio.local' })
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

test('one file is copied whole between this Mac and the other, replacing what was there', async (t) => {
  const { host, home, root } = otherMac(t)
  const here = join(root, 'history.jsonl')
  writeFileSync(here, '{"turn":1}\n{"turn":2}\n')
  const there = join(home, 'codex', 'sessions', '2026', '11', '21', 'history.jsonl')
  await copyFile({ place: null, path: here }, { place: host, path: there })
  assert.equal(readFileSync(there, 'utf8'), '{"turn":1}\n{"turn":2}\n')

  // And back, over an older copy: the newer one wins, and no temporary file is left beside it.
  writeFileSync(there, '{"turn":1}\n{"turn":2}\n{"turn":3}\n')
  await copyFile({ place: host, path: there }, { place: null, path: here })
  assert.equal(readFileSync(here, 'utf8'), '{"turn":1}\n{"turn":2}\n{"turn":3}\n')
  assert.deepEqual(readdirSync(root).filter((name) => name.startsWith('.radius-copy-')), [])

  // A file that is not there is said, and nothing is written.
  const nowhere = join(home, 'elsewhere', 'history.jsonl')
  await assert.rejects(
    () => copyFile({ place: null, path: join(root, 'missing.jsonl') }, { place: host, path: nowhere }, 'the conversation'),
    /Could not read the conversation where it was/,
  )
  assert.equal(existsSync(nowhere), false)
})

test('around a folder that is not there: the closest one that exists and the folders in it', async (t) => {
  const { host, home } = otherMac(t)
  mkdirSync(join(home, 'code', 'app one'), { recursive: true })
  mkdirSync(join(home, 'code', 'app-2'))
  mkdirSync(join(home, 'code', '.hidden'))
  writeFileSync(join(home, 'code', 'notes.txt'), 'a file, not a folder')
  assert.deepEqual(await foldersNear(host, join(home, 'code', 'nope', 'deeper'), home), { folder: join(home, 'code'), names: ['app one', 'app-2'] })
  // Another Mac's home folder says nothing useful above it: the answer is this account's home.
  const elsewhere = await foldersNear(host, '/Users/someone-else-entirely/project', home)
  assert.equal(elsewhere?.folder, home)
  assert.ok(elsewhere?.names.includes('code'))
})

test('a host with the pinned runtime is ready without installing anything', async (t) => {
  const { host, home } = otherMac(t)
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const runtime = join(home, '.radius', 'agent-runtimes', 'claude-code', '0.3.312', `darwin-${arch}`, 'package')
  mkdirSync(runtime, { recursive: true })
  writeFileSync(join(runtime, 'claude'), '#!/bin/sh\n')
  chmodSync(join(runtime, 'claude'), 0o755)
  const ready = await prepareHost(host, { agentId: 'claude-code', label: 'Claude Code', version: '0.3.312', executable: 'package/claude', downloads: {} })
  assert.deepEqual(ready, { home, arch, installed: false })
})

test('a host without the runtime and without a download for it fails with a reason, and is tried again next time', async (t) => {
  const { host, home } = otherMac(t)
  const plan = { agentId: 'claude-code', label: 'Claude Code', version: '0.3.312', executable: 'package/claude', downloads: {} }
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
  const remoteProject = join(home, '.claude', 'projects', '-Users-dev-app')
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

/** The id this Mac's Radius CLI reports, as the stand-in "other Mac" is this Mac. */
async function thisMacId(): Promise<string> {
  const result = await runScript(null, MACHINE_ID_SCRIPT)
  assert.match(result.stdout.trim(), /^m_[0-9a-f]{32}$/, 'this Mac has a derivable id')
  return result.stdout.trim()
}

test('a saved Mac is checked on every script: a different Mac at the same address gets nothing', async (t) => {
  const { host, home, root } = otherMac(t)
  const same: RemoteHost = { ...host, machineId: await thisMacId() }
  const changed: RemoteHost = { ...host, machineId: `m_${'0'.repeat(32)}` }

  assert.equal((await runScript(same, 'echo ran')).stdout.trim(), 'ran')
  const refused = await runScript(changed, 'echo ran; touch "$HOME/touched"')
  assert.equal(refused.status, 67)
  assert.equal(refused.stdout, '')
  assert.equal(existsSync(join(home, 'touched')), false)

  // Files and transcripts are not delivered either, and the reason names the Mac to re-add.
  const local = join(root, 'memory')
  mkdirSync(local)
  writeFileSync(join(local, 'MEMORY.md'), 'private\n')
  await assert.rejects(
    () => mirrorFolder({ place: null, folder: local }, { place: changed, folder: join(home, 'copied') }),
    /A different Mac now answers at mini\. Remove mini and add it again/,
  )
  assert.equal(existsSync(join(home, 'copied')), false)
  await assert.rejects(
    () => prepareHost(changed, { agentId: 'claude-code', label: 'Claude Code', version: '0.3.312', executable: 'package/claude', downloads: {} }),
    /A different Mac now answers at mini/,
  )
  // An id is embedded in the script, so anything that is not an id never gets that far.
  await assert.rejects(() => runScript({ ...host, machineId: "m_'; rm -rf ~; '" }, 'true'), /not a machine id/)
})

test('each agent has its own runtime folder, and an executable path that may differ by kind of Mac', async (t) => {
  const { host, home } = otherMac(t)
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const triple = arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin'
  const download = (path: string) => ({ version: '0.171.0', target: `darwin-${arch}`, url: '', integrity: '', executablePath: path, executableIntegrity: '' })
  const plan = {
    agentId: 'codex', label: 'Codex', version: '0.171.0',
    // What a Mac with no download would be given; this one has a download that names its own.
    executable: 'package/vendor/other/bin/codex',
    downloads: { [arch]: download(`package/vendor/${triple}/bin/codex`) },
  }
  // Nothing there yet, and nothing to download it from: said with the agent's own name.
  await assert.rejects(() => prepareHost(host, plan), /Could not get mini ready for Codex 0\.171\.0.*Radius has no Codex 0\.171\.0 download for this Mac/s)

  const executable = join(home, '.radius/agent-runtimes/codex/0.171.0', `darwin-${arch}`, 'package/vendor', triple, 'bin/codex')
  mkdirSync(join(executable, '..'), { recursive: true })
  writeFileSync(executable, '#!/bin/sh\n')
  chmodSync(executable, 0o755)
  resetPreparedHosts()
  assert.deepEqual(await prepareHost(host, plan), { home, arch, installed: false })
  // Claude Code's runtime is looked for in its own folder, not this one.
  await assert.rejects(
    () => prepareHost(host, { agentId: 'claude-code', label: 'Claude Code', version: '0.171.0', executable: `package/vendor/${triple}/bin/codex`, downloads: {} }),
    /Could not get mini ready for Claude Code 0\.171\.0/,
  )
  await assert.rejects(() => prepareHost(host, { ...plan, agentId: '../codex' }), /not a runtime name/)
})

test('a runtime that is already there is held to the pinned checksum, not just to being executable', async (t) => {
  const { host, home } = otherMac(t)
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const runtime = join(home, '.radius', 'agent-runtimes', 'claude-code', '0.3.312', `darwin-${arch}`, 'package')
  mkdirSync(runtime, { recursive: true })
  const genuine = '#!/bin/sh\necho genuine\n'
  writeFileSync(join(runtime, 'claude'), genuine)
  chmodSync(join(runtime, 'claude'), 0o755)
  const integrity = `sha512-${createHash('sha512').update(genuine).digest('base64')}`
  const download = { version: '0.3.312', target: `darwin-${arch}`, url: 'https://registry.npmjs.org/x.tgz', integrity: 'sha512-AAAA', executablePath: 'package/claude', executableIntegrity: integrity }
  const plan = { agentId: 'claude-code', label: 'Claude Code', version: '0.3.312', executable: 'package/claude', downloads: { [arch]: download } }
  assert.equal((await prepareHost(host, plan)).installed, false)

  // Replaced by something else with the same name: refused, and nothing is deleted or reinstalled over it.
  writeFileSync(join(runtime, 'claude'), '#!/bin/sh\necho replaced\n')
  resetPreparedHosts()
  await assert.rejects(() => prepareHost(host, plan), /Claude Code 0\.3\.312 at .* is not the pinned release; remove that folder and try again/)
  assert.equal(readFileSync(join(runtime, 'claude'), 'utf8'), '#!/bin/sh\necho replaced\n')
})

test('the attachment folders a transcript refers to are found by name, for every root they were ever under', async (t) => {
  const { host, home } = otherMac(t)
  const id = '11111111-2222-4333-8444-555555555555'
  const project = join(home, '.claude', 'projects', '-Users-dev-app')
  mkdirSync(project, { recursive: true })
  const localRoot = '/Users/me/Library/Application Support/Radius/chat-attachments'
  const remoteRoot = `${home}/.radius/remote-claude/attachments`
  writeFileSync(join(project, `${id}.jsonl`), [
    JSON.stringify({ type: 'user', message: { content: `see ${localRoot}/att-1/report.pdf and ${localRoot}/att-2/data.csv` } }),
    JSON.stringify({ type: 'user', message: { content: `also ${remoteRoot}/att-3/notes.txt, ${remoteRoot}/att-1/again.txt, ${localRoot}/../Cookies` } }),
    '',
  ].join('\n'))
  const names = await attachmentNamesInTranscript(id, { place: host, cwd: '/Users/dev/app' }, [localRoot, remoteRoot])
  assert.deepEqual(names.sort(), ['att-1', 'att-2', 'att-3'])
  assert.deepEqual(await attachmentNamesInTranscript('99999999-2222-4333-8444-555555555555', { place: host, cwd: '/x' }, [localRoot]), [])
})

test('a transfer waits for the saved Mac to identify itself: a different Mac is sent no bytes of it', async (t) => {
  const { host, home, root } = otherMac(t)
  // A stand-in ssh that records every byte written towards the other Mac.
  const ssh = join(root, 'recording-ssh')
  writeFileSync(ssh, `#!/usr/bin/env node
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const child = spawn('/bin/sh', ['-c', process.argv.at(-1)], { stdio: ['pipe', 'inherit', 'inherit'], env: { ...process.env, HOME: ${JSON.stringify(home)} } })
child.stdin.on('error', () => {})
process.stdin.on('data', (chunk) => { fs.appendFileSync(${JSON.stringify(join(root, 'sent.log'))}, chunk); child.stdin.write(chunk) })
process.stdin.on('end', () => child.stdin.end())
child.on('exit', (code) => process.exit(code ?? 1))
`)
  chmodSync(ssh, 0o755)
  process.env.RADIUS_SSH = ssh
  const sent = (): number => (existsSync(join(root, 'sent.log')) ? readFileSync(join(root, 'sent.log')).length : 0)
  const local = join(root, 'memory')
  mkdirSync(local)
  writeFileSync(join(local, 'MEMORY.md'), 'private notes\n')

  await assert.rejects(
    () => mirrorFolder({ place: null, folder: local }, { place: { ...host, machineId: `m_${'0'.repeat(32)}` }, folder: join(home, 'copied') }),
    /A different Mac now answers at mini/,
  )
  assert.equal(sent(), 0, 'not one byte of the folder left this Mac')
  assert.equal(existsSync(join(home, 'copied')), false)
  const refused = await runScript({ ...host, machineId: `m_${'0'.repeat(32)}` }, 'cat > "$HOME/input"', [], { input: 'private input' })
  assert.equal(refused.status, 67)
  assert.equal(sent(), 0)

  // The Mac that was added receives it, and the ready line is not mistaken for something the script said.
  const same = { ...host, machineId: await thisMacId() }
  await mirrorFolder({ place: null, folder: local }, { place: same, folder: join(home, 'copied') })
  assert.equal(readFileSync(join(home, 'copied', 'MEMORY.md'), 'utf8'), 'private notes\n')
  assert.ok(sent() > 0)
  const said = await runScript(same, 'echo to-stderr >&2; cat', [], { input: 'hello' })
  assert.deepEqual([said.status, said.stdout, said.stderr.trim()], [0, 'hello', 'to-stderr'])
})


/** A scratch HOME whose ssh config names these hosts; `listSshHosts` reads it through `homedir()`. */
function sshConfigHome(t: test.TestContext, root: string, config: string): void {
  const home = join(root, 'this-mac-home')
  mkdirSync(join(home, '.ssh'), { recursive: true })
  writeFileSync(join(home, '.ssh', 'config'), config)
  const previous = process.env.HOME
  process.env.HOME = home
  t.after(() => {
    if (previous === undefined) delete process.env.HOME
    else process.env.HOME = previous
  })
}

test('hosts in the ssh config are offered for moves but not otherwise, without Amika aliases or Git forges', (t) => {
  const { root } = otherMac(t)
  sshConfigHome(t, root, [
    'Host workstation-default',
    '  HostName 192.0.2.10',
    '  User runner',
    'Host github.com',
    '  User git',
    'Host rig.1234.app-amika-dev.amika',
    '  User admin',
    'Host *.example',
    '  User nobody',
    '',
  ].join('\n'))
  assert.deepEqual(listRemoteHosts({}), [])
  assert.deepEqual(listRemoteHosts({}, { sshConfig: true }), [
    { name: 'workstation-default', target: 'workstation-default', user: 'runner', hostname: '192.0.2.10', fromSshConfig: true },
  ])
  assert.equal(findRemoteHost('workstation-default', {}), null)
  assert.equal(findRemoteHost('workstation-default', {}, { sshConfig: true })?.fromSshConfig, true)
})

test('the first move to an ssh config host adds it with plain ssh, no Radius there, and later moves check it is the same Mac', async (t) => {
  const { root, home } = otherMac(t)
  sshConfigHome(t, root, 'Host spare\n  User someone\n')
  // A Mac with nothing installed: the Radius CLI is not found there (this Mac's own Radius would answer otherwise).
  const bareSsh = join(root, 'fake-ssh-bare')
  writeFileSync(bareSsh, `#!/bin/sh\nfor last; do :; done\ncase "$last" in *'machine'*'hello'*) echo radius-not-installed >&2; exit 127 ;; esac\nHOME=${JSON.stringify(home)} exec /bin/sh -c "$last"\n`)
  chmodSync(bareSsh, 0o755)
  process.env.RADIUS_SSH = bareSsh
  const found = findRemoteHost('spare', {}, { sshConfig: true })
  assert.ok(found?.fromSshConfig)
  // The stand-in has no `radius` command, so this is the Radius-missing path.
  const added = await addHostForMoves(found)
  assert.equal(added.fromSshConfig, undefined)
  assert.equal(added.name, 'spare')
  assert.match(added.machineId ?? '', /^m_[0-9a-f]{32}$/u)
  // It is an added Mac now, saved with what ssh reported, and no longer offered from the ssh config.
  const registry = JSON.parse(readFileSync(join(process.env.RADIUS_HOME as string, 'machines.json'), 'utf8')) as { machines: Array<Record<string, unknown>> }
  assert.deepEqual(registry.machines.map((machine) => [machine.name, machine.target, machine.machineId, machine.cliVersion]), [['spare', 'spare', added.machineId, '']])
  assert.deepEqual(listRemoteHosts({}, { sshConfig: true }).map((host) => [host.name, host.fromSshConfig ?? false]), [['spare', false]])
  // An added Mac goes through as it is.
  assert.equal(await addHostForMoves(added), added)
  // The saved identity guards every script run there.
  const ran = await runScript(findRemoteHost('spare', {})!, 'echo ok', [])
  assert.equal(ran.stdout.trim().split('\n').at(-1), 'ok')
})

test('an ssh config host that cannot be added comes back as a sentence with the command for the person', async () => {
  const host: RemoteHost = { name: 'studio', target: 'studio', fromSshConfig: true }
  await assert.rejects(
    addHostForMoves(host, async (options) => {
      assert.deepEqual(options, { target: 'studio', name: 'studio', withoutRadius: true })
      return { ok: false, kind: 'needs_login', message: 'studio needs a password', hint: null, command: 'radius machine add studio --without-radius', installable: false }
    }),
    /Could not add studio: studio needs a password\. Ask the person to run this in a terminal, then try again: radius machine add studio --without-radius/u,
  )
})

test('an ssh alias that cannot be a machine name is saved under one the CLI makes, and the move uses that name', async () => {
  const seen: Array<Record<string, unknown>> = []
  const add = (async (options: Record<string, unknown>) => {
    seen.push(options)
    return { ok: true, alreadyAdded: false, installedVersion: null, machine: { name: 'studio-2', target: String(options.target), machineId: `m_${'c'.repeat(32)}`, hostname: 'Studio.local', user: 'me', arch: 'arm64' } }
  }) as never
  // Capitals are lowered; longer than 32 characters leaves the naming to the CLI.
  await addHostForMoves({ name: 'Studio', target: 'Studio', fromSshConfig: true }, add)
  const added = await addHostForMoves({ name: `studio-${'x'.repeat(30)}`, target: 'long', fromSshConfig: true }, add)
  assert.deepEqual(seen, [
    { target: 'Studio', name: 'studio', withoutRadius: true },
    { target: 'long', withoutRadius: true },
  ])
  assert.equal(added.name, 'studio-2')
})
