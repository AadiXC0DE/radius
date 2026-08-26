import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  connectGitHubWithCli,
  resolveGitHubCliRuntime,
} from '../../src/main/features/worktrees/github-cli-auth.ts'

function createFakeGitHubCli(directory: string): string {
  const executablePath = path.join(directory, 'gh')
  writeFileSync(executablePath, `#!/bin/sh
printf '%s|GH_TOKEN=%s|GITHUB_TOKEN=%s\\n' "$*" "\${GH_TOKEN:-unset}" "\${GITHUB_TOKEN:-unset}" >> "$RADIUS_GH_TEST_LOG"
case "$1 $2" in
  "auth status")
    exit "\${RADIUS_GH_STATUS_EXIT:-1}"
    ;;
  "auth login")
    IFS= read -r confirmation
    [ -z "$confirmation" ] || exit 42
    printf 'Open this URL to continue in your web browser: https://github.com/login/device\\n'
    exit 0
    ;;
  "auth setup-git")
    exit 0
    ;;
esac
exit 1
`, 'utf8')
  chmodSync(executablePath, 0o755)
  return executablePath
}

test('GitHub CLI login runs hidden, clears token overrides, and opens the device page', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'radius-gh-auth-'))
  const logPath = path.join(directory, 'calls.log')
  try {
    createFakeGitHubCli(directory)
    const runtime = await resolveGitHubCliRuntime({
      ...process.env,
      PATH: directory,
      GH_TOKEN: 'expired-token',
      GITHUB_TOKEN: 'another-expired-token',
      RADIUS_GH_TEST_LOG: logPath,
    })
    assert.ok(runtime)

    const openedUrls: string[] = []
    const result = await connectGitHubWithCli({
      cwd: directory,
      hostname: 'github.com',
      onVerificationUrl: (url) => openedUrls.push(url),
      runtime,
    })

    assert.deepEqual(result, { status: 'connected' })
    assert.deepEqual(openedUrls, ['https://github.com/login/device'])
    const calls = readFileSync(logPath, 'utf8').trim().split('\n')
    assert.equal(calls.length, 3)
    assert.match(calls[0], /^auth status /)
    assert.match(calls[1], /^auth login /)
    assert.match(calls[1], /--web/)
    assert.match(calls[1], /--clipboard/)
    assert.match(calls[2], /^auth setup-git /)
    for (const call of calls) {
      assert.match(call, /GH_TOKEN=unset/)
      assert.match(call, /GITHUB_TOKEN=unset/)
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('GitHub CLI login skips browser authorization when stored auth is valid', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'radius-gh-auth-existing-'))
  const logPath = path.join(directory, 'calls.log')
  try {
    createFakeGitHubCli(directory)
    const runtime = await resolveGitHubCliRuntime({
      ...process.env,
      PATH: directory,
      RADIUS_GH_STATUS_EXIT: '0',
      RADIUS_GH_TEST_LOG: logPath,
    })
    assert.ok(runtime)

    const openedUrls: string[] = []
    const result = await connectGitHubWithCli({
      cwd: directory,
      hostname: 'github.com',
      onVerificationUrl: (url) => openedUrls.push(url),
      runtime,
    })

    assert.deepEqual(result, { status: 'connected' })
    assert.deepEqual(openedUrls, [])
    const calls = readFileSync(logPath, 'utf8').trim().split('\n')
    assert.equal(calls.length, 2)
    assert.match(calls[0], /^auth status /)
    assert.match(calls[1], /^auth setup-git /)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('GitHub CLI availability uses the supplied PATH', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'radius-gh-auth-missing-'))
  try {
    assert.equal(await resolveGitHubCliRuntime({ PATH: directory }), null)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('GitHub CLI availability can be disabled for the recovery-flow dev command', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'radius-gh-auth-disabled-'))
  try {
    createFakeGitHubCli(directory)
    assert.equal(await resolveGitHubCliRuntime({
      PATH: directory,
      RADIUS_GITHUB_CLI_TEST_MODE: 'missing',
    }), null)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
