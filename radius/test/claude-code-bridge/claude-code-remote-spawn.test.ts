import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  buildRemoteClaudeCommand,
  claudeCodeRemoteSpawnConfigFromEnv,
  createRemoteClaudeSpawner,
  remoteClaudeArgs,
  remotePathFor,
} from '../../src/main/lib/claude-code/remote-spawn.ts'

test('the flag is off unless a target is set, and the token goes only to the remote environment', () => {
  assert.equal(claudeCodeRemoteSpawnConfigFromEnv({}), null)
  assert.deepEqual(
    claudeCodeRemoteSpawnConfigFromEnv({
      RADIUS_CLAUDE_REMOTE_TARGET: ' mini ',
      RADIUS_CLAUDE_REMOTE_CWD: '/Users/dev/app',
      RADIUS_CLAUDE_REMOTE_OAUTH_TOKEN: 'secret',
    }),
    { target: 'mini', cwd: '/Users/dev/app', env: { CLAUDE_CODE_OAUTH_TOKEN: 'secret' } },
  )
})

test('copied folders are rewritten to where they are on the other Mac; any other local folder is dropped', () => {
  const folders = [
    { local: '/Users/me/app', remote: '/Users/dev/app' },
    { local: '/Users/me/Library/Radius/chat-attachments', remote: '/Users/dev/.radius/remote-claude/attachments' },
    { local: '/Users/me/.radius/skills/plug', remote: '/Users/dev/.radius/remote-claude/plugins/plug-1a2b' },
  ]
  const mapped = remoteClaudeArgs(
    ['--verbose', '--add-dir=/Users/me/app', '--add-dir', '/Users/me/app/packages/x', '--add-dir=/Users/me/other',
      '--add-dir=/Users/me/Library/Radius/chat-attachments', '--plugin-dir-no-mcp=/Users/me/.radius/skills/plug',
      '--plugin-dir=/Users/me/.radius/skills/unknown', '--settings', '{"fastMode":false}', '--resume=abc'],
    folders,
    { autoMemoryDirectory: '/Users/dev/.radius/remote-claude/memory/x' },
  )
  assert.deepEqual(mapped.args, [
    '--verbose', '--add-dir=/Users/dev/app', '--add-dir=/Users/dev/app/packages/x',
    '--add-dir=/Users/dev/.radius/remote-claude/attachments',
    '--plugin-dir-no-mcp=/Users/dev/.radius/remote-claude/plugins/plug-1a2b',
    '--settings', '{"fastMode":false,"autoMemoryDirectory":"/Users/dev/.radius/remote-claude/memory/x"}',
    '--resume=abc',
  ])
  assert.deepEqual(mapped.dropped, ['--add-dir=/Users/me/other', '--plugin-dir=/Users/me/.radius/skills/unknown'])
  // Remote-only settings are added when the session passed none.
  assert.deepEqual(remoteClaudeArgs(['--verbose'], [], { a: 1 }).args, ['--verbose', '--settings', '{"a":1}'])
  assert.equal(remotePathFor('/Users/me/app-other/file', folders), null)
})

test('the ssh command carries no secret and no local environment; both travel on stdin or stay here', () => {
  const command = buildRemoteClaudeCommand(
    {
      args: ['--output-format', 'stream-json', "--append=it's"],
      cwd: '/Users/me/app',
      env: {
        CLAUDE_CODE_ENTRYPOINT: 'sdk-ts',
        CLAUDE_CODE_SDK_READS_SESSION_STATE: '1',
        // Radius's own process settings go along; unrelated CLAUDE_ variables do not.
        CLAUDE_CODE_ENABLE_TODO_TOOLS: '1',
        CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
        CLAUDE_CODE_USE_BEDROCK: '1',
        CLAUDE_CONFIG_DIR: '/Users/me/.claude',
        HOME: '/Users/me',
        ANTHROPIC_API_KEY: 'local-key',
      },
    },
    { target: 'mini', cwd: '/Users/dev/app', env: { CLAUDE_CODE_OAUTH_TOKEN: 'tok en$1', BAD: 'two\nlines' } },
    {},
  )
  assert.equal(command.program, 'ssh')
  assert.equal(command.args.at(-2), 'mini')
  const remote = command.args.at(-1)!
  assert.ok(!remote.includes('tok en'))
  assert.ok(!command.args.join(' ').includes('local-key'))
  assert.ok(remote.endsWith(`'/Users/dev/app' '' '' '' '--output-format' 'stream-json' '--append=it'\\''s'`))
  assert.equal(
    command.preamble,
    'CLAUDE_CODE_ENTRYPOINT=sdk-ts\nCLAUDE_CODE_SDK_READS_SESSION_STATE=1\nCLAUDE_CODE_ENABLE_TODO_TOOLS=1\nCLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1\nCLAUDE_CODE_OAUTH_TOKEN=tok en$1\n\n',
  )
  assert.throws(() => buildRemoteClaudeCommand({ args: [], env: {} }, { target: '-oProxyCommand=x' }, {}), /not an ssh destination/)
  assert.throws(
    () => buildRemoteClaudeCommand({ args: [], env: {} }, { target: 'mini', pinned: { version: '1; rm -rf ~', executable: 'package/claude' } }, {}),
    /not a runtime version/,
  )
  assert.throws(
    () => buildRemoteClaudeCommand({ args: [], env: {} }, { target: 'mini', pinned: { version: '0.3.312', executable: '../../bin/sh' } }, {}),
    /not a path inside a runtime/,
  )
})

/** A stand-in for ssh that runs the remote command line on this Mac, as sshd would hand it to a shell. */
function fakeSsh(directory: string): string {
  const path = join(directory, 'fake-ssh')
  writeFileSync(path, '#!/bin/sh\nfor last; do :; done\nexec /bin/sh -c "$last"\n')
  chmodSync(path, 0o755)
  return path
}

function collect(stream: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve) => {
    let text = ''
    stream.on('data', (chunk) => { text += String(chunk) })
    stream.on('end', () => resolve(text))
  })
}

test('end to end: the remote side exports the preamble, changes folder, and hands the rest of stdin to Claude Code', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'radius-remote-spawn-'))
  const previous = process.env.RADIUS_SSH
  try {
    const claude = join(directory, 'claude')
    writeFileSync(claude, [
      '#!/bin/sh',
      'printf "cwd=%s\\n" "$(pwd -P)"',
      'printf "token=%s\\n" "$CLAUDE_CODE_OAUTH_TOKEN"',
      'printf "entry=%s\\n" "$CLAUDE_CODE_ENTRYPOINT"',
      'for a; do printf "arg=%s\\n" "$a"; done',
      'printf "stdin="; cat',
      '',
    ].join('\n'))
    chmodSync(claude, 0o755)
    process.env.RADIUS_SSH = fakeSsh(directory)
    const stderr: string[] = []
    const spawnRemote = createRemoteClaudeSpawner(
      { target: 'mini', cwd: directory, executable: claude, env: { CLAUDE_CODE_OAUTH_TOKEN: 'tok en$1' } },
      { onStderr: (line) => stderr.push(line) },
    )
    const child = spawnRemote({
      command: '/local/claude',
      args: ['--input-format', "it's", '--add-dir=/elsewhere'],
      cwd: '/Users/me/app',
      env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-ts', HOME: '/Users/me' },
      signal: new AbortController().signal,
    })
    const output = collect(child.stdout)
    child.stdin.end('{"type":"user"}\n')
    const code = await new Promise((resolve) => child.once('exit', resolve))
    const lines = (await output).split('\n')
    assert.equal(code, 0)
    assert.ok(lines[0]!.endsWith(directory.replace(/^\/var\//u, '/private/var/')) || lines[0] === `cwd=${directory}`)
    assert.deepEqual(lines.slice(1), [
      'token=tok en$1', 'entry=sdk-ts', 'arg=--input-format', "arg=it's", 'stdin={"type":"user"}', '',
    ])
    assert.deepEqual(stderr, [])
  } finally {
    if (previous === undefined) delete process.env.RADIUS_SSH
    else process.env.RADIUS_SSH = previous
    rmSync(directory, { recursive: true, force: true })
  }
})

test('end to end: a missing remote folder fails with a message, not a silent hang', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'radius-remote-spawn-'))
  const previous = process.env.RADIUS_SSH
  try {
    process.env.RADIUS_SSH = fakeSsh(directory)
    const stderr: string[] = []
    const child = createRemoteClaudeSpawner(
      { target: 'mini', cwd: join(directory, 'missing') },
      { onStderr: (line) => stderr.push(line) },
    )({ command: 'claude', args: [], env: {}, signal: new AbortController().signal })
    child.stdin.end()
    const code = await new Promise((resolve) => child.once('exit', resolve))
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(code, 78)
    assert.ok(stderr.some((line) => line.includes('no such folder on this Mac')))
  } finally {
    if (previous === undefined) delete process.env.RADIUS_SSH
    else process.env.RADIUS_SSH = previous
    rmSync(directory, { recursive: true, force: true })
  }
})

/** Runs the remote launcher against a stand-in home folder and returns what it printed. */
async function launchWithHome(
  home: string,
  config: Parameters<typeof createRemoteClaudeSpawner>[0],
): Promise<{ code: unknown; stdout: string; stderr: string[] }> {
  const stderr: string[] = []
  // The remote script reads HOME on "the other Mac"; the stand-in ssh passes this process's environment through.
  const previousHome = process.env.HOME
  process.env.HOME = home
  try {
    const child = createRemoteClaudeSpawner(config, { onStderr: (line) => stderr.push(line) })(
      { command: '/local/claude', args: ['--verbose'], env: {}, signal: new AbortController().signal },
    )
    const output = collect(child.stdout)
    child.stdin.end()
    const code = await new Promise((resolve) => child.once('exit', resolve))
    const stdout = await output
    await new Promise((resolve) => setTimeout(resolve, 50))
    return { code, stdout, stderr }
  } finally {
    if (previousHome === undefined) delete process.env.HOME
    else process.env.HOME = previousHome
  }
}

test('end to end: the other Mac runs the pinned runtime from Radius\'s folder and never a claude from PATH', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'radius-remote-spawn-'))
  const previous = process.env.RADIUS_SSH
  const previousPath = process.env.PATH
  try {
    process.env.RADIUS_SSH = fakeSsh(directory)
    // A different claude is on PATH, as Homebrew's is on a real Mac.
    const pathBin = join(directory, 'bin')
    mkdirSync(pathBin)
    writeFileSync(join(pathBin, 'claude'), '#!/bin/sh\necho from-path\n')
    chmodSync(join(pathBin, 'claude'), 0o755)
    process.env.PATH = `${pathBin}:${previousPath}`
    const pinned = { version: '0.3.312', executable: 'package/claude' }

    const missing = await launchWithHome(directory, { target: 'mini', cwd: directory, pinned })
    assert.equal(missing.code, 127)
    assert.equal(missing.stdout, '')
    assert.ok(missing.stderr.some((line) => line.includes("Radius's Claude Code 0.3.312 is not installed on this Mac")))

    const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
    const runtime = join(directory, '.radius', 'agent-runtimes', 'claude-code', '0.3.312', `darwin-${arch}`, 'package')
    mkdirSync(runtime, { recursive: true })
    writeFileSync(join(runtime, 'claude'), '#!/bin/sh\necho from-pinned "$@"\n')
    chmodSync(join(runtime, 'claude'), 0o755)
    // An older runtime beside it must not be picked up.
    const older = join(directory, '.radius', 'agent-runtimes', 'claude-code', '0.3.308', `darwin-${arch}`, 'package')
    mkdirSync(older, { recursive: true })
    writeFileSync(join(older, 'claude'), '#!/bin/sh\necho from-older\n')
    chmodSync(join(older, 'claude'), 0o755)

    const found = await launchWithHome(directory, { target: 'mini', cwd: directory, pinned })
    assert.equal(found.code, 0)
    assert.equal(found.stdout, 'from-pinned --verbose\n')
  } finally {
    if (previous === undefined) delete process.env.RADIUS_SSH
    else process.env.RADIUS_SSH = previous
    process.env.PATH = previousPath
    rmSync(directory, { recursive: true, force: true })
  }
})

test('end to end: a different Mac at a saved Mac\'s address is sent nothing: no sign-in, no messages, and Claude Code never starts', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'radius-remote-spawn-'))
  const previous = process.env.RADIUS_SSH
  try {
    // The stand-in ssh records everything written to the remote command's stdin.
    const ssh = join(directory, 'recording-ssh')
    // Like ssh, it ends when the remote command ends, whether or not its own stdin has closed.
    writeFileSync(ssh, `#!/usr/bin/env node
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const child = spawn('/bin/sh', ['-c', process.argv.at(-1)], { stdio: ['pipe', 'inherit', 'inherit'] })
child.stdin.on('error', () => {})
process.stdin.on('data', (chunk) => { fs.appendFileSync(${JSON.stringify(join(directory, 'stdin.log'))}, chunk); child.stdin.write(chunk) })
process.stdin.on('end', () => child.stdin.end())
child.on('exit', (code) => process.exit(code ?? 1))
`)
    chmodSync(ssh, 0o755)
    process.env.RADIUS_SSH = ssh
    const claude = join(directory, 'claude')
    writeFileSync(claude, `#!/bin/sh\necho started > ${JSON.stringify(join(directory, 'claude-ran'))}\ncat >/dev/null\n`)
    chmodSync(claude, 0o755)
    const stderr: string[] = []
    const child = createRemoteClaudeSpawner(
      { target: 'mini', machineId: `m_${'0'.repeat(32)}`, cwd: directory, executable: claude, env: { CLAUDE_CODE_OAUTH_TOKEN: 'the-secret-token' } },
      { onStderr: (line) => stderr.push(line) },
    )({ command: '/local/claude', args: [], env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-ts' }, signal: new AbortController().signal })
    child.stdin.write('{"type":"user","message":"private conversation"}\n')
    const code = await new Promise((resolve) => child.once('exit', resolve))
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(code, 67)
    assert.equal(existsSync(join(directory, 'claude-ran')), false)
    const sent = existsSync(join(directory, 'stdin.log')) ? readFileSync(join(directory, 'stdin.log'), 'utf8') : ''
    assert.equal(sent, '', 'nothing reached the other side')
    assert.ok(stderr.some((line) => line.includes('A different Mac now answers at mini. Nothing was sent to it.')))
  } finally {
    if (previous === undefined) delete process.env.RADIUS_SSH
    else process.env.RADIUS_SSH = previous
    rmSync(directory, { recursive: true, force: true })
  }
})

