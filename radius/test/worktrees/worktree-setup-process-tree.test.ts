import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import test from 'node:test'

import { terminateSetupProcessTree } from '../../src/main/features/worktrees/worktree-setup-process-tree.ts'

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function descendantPid(child: ReturnType<typeof spawn>): Promise<number> {
  return await new Promise((resolve, reject) => {
    let output = ''
    const timer = setTimeout(() => reject(new Error('Timed out waiting for setup descendant PID')), 2_000)
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk) => {
      output += chunk
      const line = output.split('\n')[0]?.trim()
      if (!/^\d+$/.test(line)) return
      clearTimeout(timer)
      resolve(Number(line))
    })
  })
}

async function childClosed(child: ReturnType<typeof spawn>): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', () => resolve())
  })
}

test('setup interruption terminates descendants that ignore the graceful signal', {
  skip: process.platform === 'win32',
}, async () => {
  const descendantProgram = "process.on('SIGTERM', () => {}); console.log(process.pid); setInterval(() => {}, 1000)"
  const command = `${shellQuote(process.execPath)} -e ${shellQuote(descendantProgram)} & wait`
  const child = spawn('/bin/sh', ['-c', command], {
    detached: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const descendant = await descendantPid(child)

  try {
    assert.equal(processExists(descendant), true)
    assert.equal(await terminateSetupProcessTree(child, { graceMs: 100, forceWaitMs: 1_000 }), true)
    assert.equal(processExists(descendant), false)
  } finally {
    if (child.pid) {
      try { process.kill(-child.pid, 'SIGKILL') } catch { /* already stopped */ }
    }
    try { process.kill(descendant, 'SIGKILL') } catch { /* already stopped */ }
  }
})

test('setup interruption terminates a background descendant after its shell exits', {
  skip: process.platform === 'win32',
}, async () => {
  const descendantProgram = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"
  const command = `${shellQuote(process.execPath)} -e ${shellQuote(descendantProgram)} >/dev/null 2>&1 & echo $!`
  const child = spawn('/bin/sh', ['-c', command], {
    detached: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const descendant = await descendantPid(child)
  await childClosed(child)

  try {
    assert.equal(child.exitCode, 0)
    assert.equal(processExists(descendant), true)
    assert.equal(await terminateSetupProcessTree(child, { graceMs: 100, forceWaitMs: 1_000 }), true)
    assert.equal(processExists(descendant), false)
  } finally {
    if (child.pid) {
      try { process.kill(-child.pid, 'SIGKILL') } catch { /* already stopped */ }
    }
    try { process.kill(descendant, 'SIGKILL') } catch { /* already stopped */ }
  }
})
