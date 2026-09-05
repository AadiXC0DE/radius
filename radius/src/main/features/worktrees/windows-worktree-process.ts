import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer, type Socket } from 'node:net'
import path from 'node:path'

import { windowsWorktreeJobSource } from './windows-worktree-job-source'

type ProcessOptions = Pick<SpawnOptions, 'cwd' | 'env'>
type OwnedWindowsProcess = { stop(timeoutMs: number): Promise<boolean> }

const ownedProcesses = new WeakMap<ChildProcess, OwnedWindowsProcess>()

export function windowsWorktreeCommandLine(command: string, args: readonly string[]): string {
  const quote = (value: string) => `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1')}"`
  if (path.win32.basename(command).toLowerCase() === 'cmd.exe' &&
    args.length === 4 && args[0] === '/d' && args[1] === '/s' && args[2] === '/c') {
    return `${quote(command)} /d /s /c "${args[3]}"`
  }
  return [command, ...args].map(quote).join(' ')
}

export function spawnWindowsWorktreeProcess(command: string, args: readonly string[], options: ProcessOptions): ChildProcess {
  const pipeName = `radius-worktree-${randomUUID()}`
  const systemRoot = process.env.SystemRoot || 'C:\\Windows'
  const application = command.toLowerCase() === 'cmd.exe' ? path.win32.join(systemRoot, 'System32', 'cmd.exe') : command
  let connection: Socket | null = null
  let stopping = false
  let verifiedEmpty = false
  let supervisorClosed = false
  let settled = false
  let complete: (stopped: boolean) => void = () => {}
  const completion = new Promise<boolean>((resolve) => { complete = resolve })
  const server = createServer((socket) => {
    if (connection || settled) {
      socket.destroy()
      return
    }
    connection = socket
    clearTimeout(startupTimer)
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      buffer += chunk
      if (buffer.length > 128) return finish(false)
      if (buffer.includes('\n')) {
        if (buffer.trim() !== 'job-empty') return finish(false)
        verifiedEmpty = true
        if (supervisorClosed) finish(true)
      }
    })
    socket.on('error', () => finish(false))
    socket.on('close', () => {
      if (!verifiedEmpty) finish(false)
    })
    socket.write(stopping ? 'stop\n' : [
      'start', Buffer.from(application).toString('base64'),
      Buffer.from(windowsWorktreeCommandLine(application, args)).toString('base64'), '',
    ].join('\n'))
  })
  server.listen(`\\\\.\\pipe\\${pipeName}`)
  const bootstrap = [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false',
    'Add-Type -TypeDefinition ([Console]::In.ReadToEnd())',
    `[Environment]::Exit([RadiusWorktreeJob]::Run('${pipeName}'))`,
  ].join('; ')
  let child: ChildProcess
  try {
    child = spawn(path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(bootstrap, 'utf16le').toString('base64'),
    ], { ...options, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  } catch (error) {
    server.close()
    throw error
  }
  const finish = (stopped: boolean) => {
    if (settled) return
    settled = true
    clearTimeout(startupTimer)
    server.close()
    connection?.destroy()
    if (!stopped && !supervisorClosed) child.kill()
    complete(stopped)
  }
  const startupTimer = setTimeout(() => finish(false), 15_000)
  server.on('error', () => finish(false))
  child.once('error', () => finish(false))
  child.once('close', () => {
    supervisorClosed = true
    if (verifiedEmpty || !connection) finish(verifiedEmpty)
  })
  child.stdin?.on('error', () => finish(false))
  child.stdin?.end(windowsWorktreeJobSource)
  ownedProcesses.set(child, {
    stop: async (timeoutMs) => {
      stopping = true
      if (!settled && connection && !connection.destroyed && !verifiedEmpty &&
        child.exitCode === null && child.signalCode === null) connection.write('stop\n')
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        return await Promise.race([
          completion,
          new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs) }),
        ])
      } finally {
        clearTimeout(timer)
      }
    },
  })
  return child
}

export function terminateWindowsWorktreeProcess(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  return ownedProcesses.get(child)?.stop(timeoutMs) ?? Promise.resolve(false)
}
