import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { resetLoginShellEnvCache } from '../../src/main/lib/process-env.ts'
import { buildClaudeCodeEnv } from '../../src/main/lib/claude-code/user-config.ts'
import { resolveCodexAppServerEnv } from '../../src/main/lib/codex/user-config.ts'

/**
 * Both harnesses hand their env to a child process *instead of* `process.env`,
 * so a PATH that only reflects launchd's `/usr/bin:/bin:/usr/sbin:/sbin` makes
 * every `node`, `pnpm`, `eslint`, `vitest`, and `gh` call the agent shells out
 * to fail with "command not found".
 */
const TOOLCHAIN_BIN = '/fake/toolchain/bin'

async function writeFakeLoginShell(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'radius-harness-env-'))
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
    `PATH="${TOOLCHAIN_BIN}:$PATH"`,
    'export PATH',
    'exec /bin/sh -c "$cmd"',
    '',
  ].join('\n'))
  await chmod(shellPath, 0o755)
  return shellPath
}

async function withFakeLoginShell<T>(
  extraEnv: Record<string, string>,
  run: () => Promise<T>,
): Promise<T> {
  const shellPath = await writeFakeLoginShell()
  const overrides: Record<string, string> = {
    ...extraEnv,
    SHELL: shellPath,
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  }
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

test('Claude Code env carries the login shell PATH to the CLI', {
  skip: process.platform === 'win32' ? 'POSIX shell probe' : false,
}, async () => {
  const env = await withFakeLoginShell({}, () => buildClaudeCodeEnv({ cwd: '/tmp/project' }))

  assert.ok(
    env.PATH?.split(':').includes(TOOLCHAIN_BIN),
    `expected the shell toolchain on PATH, got ${env.PATH}`,
  )
})

test('Codex app-server env carries the login shell PATH to CodexCommandExec', {
  skip: process.platform === 'win32' ? 'POSIX shell probe' : false,
}, async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'radius-harness-codex-home-'))
  const env = await withFakeLoginShell(
    { BROWSER_SHELL_USER_CODEX_HOME: codexHome },
    () => resolveCodexAppServerEnv({ cwd: '/tmp/project' }),
  )

  assert.ok(
    env.PATH?.split(':').includes(TOOLCHAIN_BIN),
    `expected the shell toolchain on PATH, got ${env.PATH}`,
  )
  assert.equal(env.CODEX_WORKING_DIR, '/tmp/project')
})
