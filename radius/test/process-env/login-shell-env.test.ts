import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  getShellEnhancedProcessEnv,
  mergePathValues,
  parseLoginShellEnvOutput,
  resetLoginShellEnvCache,
} from '../../src/main/lib/process-env.ts'

const SENTINEL = '__RADIUS_LOGIN_SHELL_ENV__'

/**
 * A stand-in for the user's login shell. It chatters on stdout the way a real
 * rc file does, prepends toolchain directories the GUI process could never
 * know about, records whether it was invoked interactively, and then runs the
 * probe command it was handed.
 */
async function writeFakeShell(options: { shellName: string; extraPath: string }): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'radius-login-shell-'))
  const shellPath = join(directory, options.shellName)
  await writeFile(shellPath, [
    '#!/bin/sh',
    'echo "Last login: some time ago"',
    'interactive=',
    'cmd=',
    'while [ $# -gt 0 ]; do',
    '  case "$1" in',
    '    -i) interactive=1 ;;',
    '    -c) shift; cmd="$1" ;;',
    '  esac',
    '  shift',
    'done',
    `PATH="${options.extraPath}:$PATH"`,
    'export PATH',
    'if [ -n "$interactive" ]; then',
    '  RADIUS_TEST_INTERACTIVE=1',
    '  export RADIUS_TEST_INTERACTIVE',
    'fi',
    'exec /bin/sh -c "$cmd"',
    '',
  ].join('\n'))
  await chmod(shellPath, 0o755)
  return shellPath
}

async function withEnv<T>(
  overrides: Record<string, string>,
  run: () => Promise<T>,
): Promise<T> {
  const previous = new Map<string, string | undefined>()
  for (const [key, value] of Object.entries(overrides)) {
    previous.set(key, process.env[key])
    process.env[key] = value
  }
  resetLoginShellEnvCache()
  try {
    return await run()
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    resetLoginShellEnvCache()
  }
}

test('mergePathValues keeps first occurrence and drops duplicates and blanks', () => {
  assert.equal(
    mergePathValues('/a:/b', '/b:/c', '', undefined, '/a:/d'),
    '/a:/b:/c:/d',
  )
  assert.equal(mergePathValues(undefined, null), '')
})

test('parseLoginShellEnvOutput ignores rc chatter printed before the payload', () => {
  const parsed = parseLoginShellEnvOutput(
    `nvm: version bump available\n${SENTINEL}PATH=/from/shell\0HOME=/users/x\0`,
  )
  assert.deepEqual(parsed, { PATH: '/from/shell', HOME: '/users/x' })
})

test('parseLoginShellEnvOutput returns null when the probe produced no payload', () => {
  assert.equal(parseLoginShellEnvOutput('command not found\n'), null)
  assert.equal(parseLoginShellEnvOutput(`${SENTINEL}`), null)
})

test('login shell PATH survives the merge instead of being clobbered by process.env', {
  skip: process.platform === 'win32' ? 'POSIX shell probe' : false,
}, async () => {
  const shellPath = await writeFakeShell({
    shellName: 'zsh',
    extraPath: '/fake/nvm/bin:/fake/pnpm/bin',
  })

  const env = await withEnv(
    { SHELL: shellPath, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    () => getShellEnhancedProcessEnv(),
  )

  const entries = env.PATH?.split(':') ?? []
  // The regression: process.env spread last used to overwrite PATH wholesale,
  // so a GUI launch kept launchd's bare PATH and agents lost every toolchain.
  assert.ok(entries.includes('/fake/nvm/bin'), `expected nvm bin in ${env.PATH}`)
  assert.ok(entries.includes('/fake/pnpm/bin'), `expected pnpm bin in ${env.PATH}`)
  assert.ok(entries.indexOf('/fake/nvm/bin') < entries.indexOf('/usr/bin'))
  // Union, not replace: the process PATH is still reachable.
  assert.ok(entries.includes('/usr/sbin'), `expected process PATH kept in ${env.PATH}`)
  // rc banner text must not leak into any resolved variable.
  assert.ok(!Object.values(env).some((value) => value?.includes('Last login')))
})

test('login shell probe runs interactively so rc-installed toolchains are visible', {
  skip: process.platform === 'win32' ? 'POSIX shell probe' : false,
}, async () => {
  const shellPath = await writeFakeShell({ shellName: 'zsh', extraPath: '/fake/rc/bin' })

  const env = await withEnv(
    { SHELL: shellPath, PATH: '/usr/bin:/bin' },
    () => getShellEnhancedProcessEnv(),
  )

  // zsh sources .zshrc — where nvm and pnpm install themselves — only for
  // interactive shells, so `-i` is what makes node and pnpm resolvable.
  assert.equal(env.RADIUS_TEST_INTERACTIVE, '1')
})

test('an explicit env opts out of the probe and is returned verbatim', {
  skip: process.platform === 'win32' ? 'POSIX shell probe' : false,
}, async () => {
  const shellPath = await writeFakeShell({ shellName: 'zsh', extraPath: '/fake/nvm/bin' })

  const env = await withEnv(
    { SHELL: shellPath, PATH: '/usr/bin:/bin' },
    () => getShellEnhancedProcessEnv({ PATH: '/fixture/bin', FIXTURE: '1' }),
  )

  assert.deepEqual(env, { PATH: '/fixture/bin', FIXTURE: '1' })
})

test('a startup file that backgrounds a daemon does not defeat the probe', {
  skip: process.platform === 'win32' ? 'POSIX shell probe' : false,
}, async () => {
  // ssh-agent / powerlevel10k-gitstatusd pattern: the rc file backgrounds a
  // long-lived process that inherits stdout, so the pipe stays open and
  // `close` is deferred until well past the probe timeout. The env payload is
  // fully written before the shell exits, so the probe must settle on `exit`.
  const directory = await mkdtemp(join(tmpdir(), 'radius-login-shell-daemon-'))
  const shellPath = join(directory, 'zsh')
  await writeFile(shellPath, [
    '#!/bin/sh',
    'cmd=',
    'while [ $# -gt 0 ]; do',
    '  case "$1" in',
    '    -c) shift; cmd="$1" ;;',
    '  esac',
    '  shift',
    'done',
    'sleep 20 &',
    'PATH="/fake/daemon/bin:$PATH"',
    'export PATH',
    'exec /bin/sh -c "$cmd"',
    '',
  ].join('\n'))
  await chmod(shellPath, 0o755)

  const startedAt = Date.now()
  const env = await withEnv(
    { SHELL: shellPath, PATH: '/usr/bin:/bin' },
    () => getShellEnhancedProcessEnv(),
  )
  const elapsed = Date.now() - startedAt

  assert.ok(
    env.PATH?.split(':').includes('/fake/daemon/bin'),
    `expected the shell toolchain despite the held pipe, got ${env.PATH}`,
  )
  // Well under the 5s probe timeout and the 20s daemon lifetime: proves we
  // settled on exit+drain, not on close or the timeout.
  assert.ok(elapsed < 3000, `probe took ${elapsed}ms — settled via timeout, not exit`)
})

test('a failed probe still falls back to the Homebrew floor', {
  skip: process.platform === 'win32' ? 'POSIX shell probe' : false,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-login-shell-missing-'))

  const env = await withEnv(
    { SHELL: join(directory, 'zsh'), PATH: '/usr/bin:/bin' },
    () => getShellEnhancedProcessEnv(),
  )

  const entries = env.PATH?.split(':') ?? []
  assert.ok(entries.includes('/usr/bin'), `expected process PATH kept in ${env.PATH}`)
  assert.ok(entries.includes('/opt/homebrew/bin'), `expected Homebrew floor in ${env.PATH}`)
})
