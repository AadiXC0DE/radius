import { spawn, type ChildProcess } from 'node:child_process'

const SETUP_TERMINATION_GRACE_MS = 1_000
const SETUP_FORCE_KILL_WAIT_MS = 1_000

function childHasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

function waitForChildClose(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (childHasExited(child)) return Promise.resolve(true)
  return new Promise((resolve) => {
    let settled = false
    const finish = (closed: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.off('close', onClose)
      child.off('error', onError)
      resolve(closed)
    }
    const onClose = () => finish(true)
    const onError = () => finish(childHasExited(child))
    const timer = setTimeout(() => finish(childHasExited(child)), timeoutMs)
    child.once('close', onClose)
    child.once('error', onError)
  })
}

async function taskkillProcessTree(pid: number, force: boolean): Promise<void> {
  await new Promise<void>((resolve) => {
    const killer = spawn('taskkill', [
      '/PID',
      String(pid),
      '/T',
      ...(force ? ['/F'] : []),
    ], { stdio: 'ignore' })
    killer.once('error', () => resolve())
    killer.once('close', () => resolve())
  })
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
  const pid = child.pid
  if (!pid) return childHasExited(child)
  const graceMs = options.graceMs ?? SETUP_TERMINATION_GRACE_MS
  const forceWaitMs = options.forceWaitMs ?? SETUP_FORCE_KILL_WAIT_MS

  if (process.platform !== 'win32') {
    // The process-group leader can exit while background descendants remain.
    // Always check the group itself instead of treating the shell exit as proof
    // that the complete setup tree has stopped.
    if (!posixProcessGroupExists(pid)) return true
    signalPosixProcessGroup(child, 'SIGTERM')
    if (await waitForPosixProcessGroupExit(pid, graceMs)) return true
    signalPosixProcessGroup(child, 'SIGKILL')
    return await waitForPosixProcessGroupExit(pid, forceWaitMs)
  }

  if (childHasExited(child)) return true
  const gracefulClose = waitForChildClose(child, graceMs)
  await taskkillProcessTree(pid, false)
  if (await gracefulClose) return true
  const forcedClose = waitForChildClose(child, forceWaitMs)
  await taskkillProcessTree(pid, true)
  return await forcedClose
}
