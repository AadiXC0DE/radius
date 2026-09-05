import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'

import { spawnWindowsWorktreeProcess, terminateWindowsWorktreeProcess } from './windows-worktree-process'

const SETUP_TERMINATION_GRACE_MS = 1_000
const SETUP_FORCE_KILL_WAIT_MS = 1_000
const WINDOWS_SUPERVISOR_STARTUP_GRACE_MS = 15_000
const WINDOWS_JOB_SHUTDOWN_WAIT_MS = 5_000

function childHasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

export function spawnWorktreeProcess(command: string, args: readonly string[], options: Pick<SpawnOptions, 'cwd' | 'env'>): ChildProcess {
  return process.platform === 'win32'
    ? spawnWindowsWorktreeProcess(command, args, options)
    : spawn(command, args, { ...options, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
}

function signalPosixProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  const pid = child.pid
  if (!pid) return
  try {
    process.kill(-pid, signal)
  } catch {
    try {
      child.kill(signal)
    } catch {
      // The setup process has already exited.
    }
  }
}

function posixProcessGroupExists(pid: number): boolean {
  try {
    process.kill(-pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

async function waitForPosixProcessGroupExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (posixProcessGroupExists(pid)) {
    if (Date.now() >= deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return true
}

export async function terminateSetupProcessTree(
  child: ChildProcess,
  options: { forceWaitMs?: number; graceMs?: number } = {},
): Promise<boolean> {
  if (process.platform === 'win32') {
    return terminateWindowsWorktreeProcess(child,
      (options.graceMs ?? WINDOWS_SUPERVISOR_STARTUP_GRACE_MS) +
      (options.forceWaitMs ?? WINDOWS_JOB_SHUTDOWN_WAIT_MS))
  }
  const graceMs = options.graceMs ?? SETUP_TERMINATION_GRACE_MS
  const forceWaitMs = options.forceWaitMs ?? SETUP_FORCE_KILL_WAIT_MS
  const pid = child.pid
  if (!pid) return childHasExited(child)

  // The process-group leader can exit while background descendants remain.
  // Always check the group itself instead of treating the shell exit as proof
  // that the complete setup tree has stopped.
  if (!posixProcessGroupExists(pid)) return true
  signalPosixProcessGroup(child, 'SIGTERM')
  if (await waitForPosixProcessGroupExit(pid, graceMs)) return true
  signalPosixProcessGroup(child, 'SIGKILL')
  return await waitForPosixProcessGroupExit(pid, forceWaitMs)
}
