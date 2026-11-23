import assert from 'node:assert/strict'
import { ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { spawnWorktreeProcess, terminateSetupProcessTree } from '../../src/main/features/worktrees/worktree-setup-process-tree.ts'
import { terminateWindowsWorktreeProcess, windowsWorktreeCommandLine } from '../../src/main/features/worktrees/windows-worktree-process.ts'

test('an exited Windows shell without job ownership is not proof of cleanup', async () => {
  const child = new ChildProcess()
  child.exitCode = 0
  assert.equal(await terminateWindowsWorktreeProcess(child, 10), false)
})

test('Windows command lines preserve cmd quoting and literal executable arguments', () => {
  assert.equal(windowsWorktreeCommandLine('C:\\Windows\\System32\\cmd.exe', ['/d', '/s', '/c', '"C:\\Program Files\\node.exe" "C:\\archive script.cjs"']),
    '"C:\\Windows\\System32\\cmd.exe" /d /s /c ""C:\\Program Files\\node.exe" "C:\\archive script.cjs""')
  assert.equal(windowsWorktreeCommandLine('node.exe', ['hello world', '', 'a"b', 'C:\\path\\']),
    '"node.exe" "hello world" "" "a\\"b" "C:\\path\\\\"')
})

async function waitUntil(condition: () => boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for the Windows process fixture.')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

function processExists(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch { return false }
}

for (const mode of ['normal-exit', 'interrupt', 'supervisor-crash'] as const) {
  test(`Windows job owns background descendants across ${mode}`, { skip: process.platform !== 'win32', timeout: 30_000 }, async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'radius windows job '))
    const pidFile = path.join(directory, 'descendant.pid')
    const rootScript = path.join(directory, 'archive script.cjs')
    writeFileSync(rootScript, [
      "const { spawn } = require('node:child_process');",
      "const { writeFileSync } = require('node:fs');",
      "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });",
      `writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));`,
      'child.unref();',
      ...(mode === 'normal-exit' ? [] : ['setInterval(() => {}, 1000);']),
    ].join('\n'))
    const child = spawnWorktreeProcess(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${process.execPath}" "${rootScript}"`], {
      cwd: directory, env: process.env,
    })
    let stderr = ''
    child.stdout?.resume()
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
    const closed = once(child, 'close')
    let descendant: number | undefined
    try {
      await waitUntil(() => existsSync(pidFile) || child.exitCode !== null)
      assert.equal(existsSync(pidFile), true, stderr)
      const descendantPid = Number(readFileSync(pidFile, 'utf8'))
      descendant = descendantPid
      if (mode === 'interrupt') {
        assert.equal(await terminateSetupProcessTree(child), true, stderr)
      } else if (mode === 'supervisor-crash') {
        child.kill()
      }
      const [code] = await closed
      if (mode === 'normal-exit') assert.equal(code, 0, stderr)
      assert.equal(await terminateSetupProcessTree(child), mode !== 'supervisor-crash', stderr)
      await waitUntil(() => !processExists(descendantPid), 5_000)
      assert.equal(processExists(descendantPid), false)
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill()
      if (descendant && processExists(descendant)) process.kill(descendant)
      rmSync(directory, { recursive: true, force: true })
    }
  })
}

test('Windows job cancellation during startup never launches the command', { skip: process.platform !== 'win32', timeout: 30_000 }, async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'radius windows cancelled '))
  const marker = path.join(directory, 'ran.txt')
  const child = spawnWorktreeProcess(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`], {
    cwd: directory, env: process.env,
  })
  child.stdout?.resume()
  child.stderr?.resume()
  try {
    assert.equal(await terminateSetupProcessTree(child), true)
    assert.equal(existsSync(marker), false)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('Windows supervisor preserves working directory, environment, output and exit status', { skip: process.platform !== 'win32', timeout: 30_000 }, async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'radius windows arguments '))
  const child = spawnWorktreeProcess(process.execPath, ['-e', 'console.log(JSON.stringify([process.cwd(), process.env.RADIUS_JOB_TEST, process.argv[1]])); console.error("stderr"); process.exitCode = 7', 'quote" and slash\\'], {
    cwd: directory, env: { ...process.env, RADIUS_JOB_TEST: 'héllo' },
  })
  let stdout = ''
  let stderr = ''
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
  try {
    const [code] = await once(child, 'close')
    assert.equal(code, 7, stderr)
    assert.deepEqual(JSON.parse(stdout.trim()), [directory, 'héllo', 'quote" and slash\\'])
    assert.match(stderr, /stderr/)
    assert.equal(await terminateSetupProcessTree(child), true)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('Windows jobs stop when their owning app process crashes', { skip: process.platform !== 'win32', timeout: 30_000 }, async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'radius windows owner crash '))
  const treeFile = path.join(directory, 'tree.json')
  const supervisorFile = path.join(directory, 'supervisor.pid')
  const ownerScript = path.join(directory, 'owner.mjs')
  const helperUrl = new URL('../../src/main/features/worktrees/worktree-setup-process-tree.ts', import.meta.url).href
  const rootCode = [
    "const { spawn } = require('node:child_process');",
    "const { writeFileSync } = require('node:fs');",
    "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });",
    `writeFileSync(${JSON.stringify(treeFile)}, JSON.stringify([process.pid, child.pid]));`,
    'setInterval(() => {}, 1000);',
  ].join('\n')
  writeFileSync(ownerScript, [
    `import { spawnWorktreeProcess } from ${JSON.stringify(helperUrl)};`,
    "import { writeFileSync } from 'node:fs';",
    // Not the fixture directory: Windows cannot remove a process's working directory.
    `const child = spawnWorktreeProcess(process.execPath, ['-e', ${JSON.stringify(rootCode)}], { cwd: ${JSON.stringify(tmpdir())}, env: process.env });`,
    `writeFileSync(${JSON.stringify(supervisorFile)}, String(child.pid));`,
    'child.stdout.resume(); child.stderr.pipe(process.stderr);',
  ].join('\n'))
  const owner = spawn(process.execPath, [...process.execArgv, ownerScript], { stdio: ['ignore', 'ignore', 'pipe'] })
  let stderr = ''
  owner.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
  const closed = once(owner, 'close')
  const ownedPids: number[] = []
  try {
    await waitUntil(() => existsSync(treeFile) || owner.exitCode !== null)
    assert.equal(existsSync(treeFile), true, stderr)
    ownedPids.push(Number(readFileSync(supervisorFile, 'utf8')), ...JSON.parse(readFileSync(treeFile, 'utf8')))
    owner.kill()
    await closed
    await waitUntil(() => ownedPids.every((pid) => !processExists(pid)), 10_000)
  } finally {
    if (owner.exitCode === null && owner.signalCode === null) owner.kill()
    for (const pid of ownedPids) {
      if (processExists(pid)) process.kill(pid)
    }
    // Windows can retain the directory handle briefly after process exit.
    // Keep the liveness assertion above; retry only fixture removal, boundedly.
    rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})
