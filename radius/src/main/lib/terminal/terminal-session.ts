import { BrowserWindow, webContents, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { spawn as spawnPty, type IDisposable, type IPty } from 'node-pty'

import type {
  BrowserShellTerminalResizeRequest,
  BrowserShellTerminalRunProjectScriptRequest,
  BrowserShellTerminalSnapshot,
  BrowserShellTerminalStartRequest,
  BrowserShellTerminalState,
  BrowserShellTerminalWriteRequest,
} from '@shared/terminal/contracts'
import {
  terminalDataChannel,
  terminalStateChannel,
} from '@shared/terminal/contracts'
import {
  getProjectSettingsEnvironment,
  getProjectSettingsSnapshot,
} from '@main/features/project-settings/project-settings-service'
import { resolveSourceProjectPathForWorkspace } from '@main/features/worktrees/worktree-service'
import { updateRadiusWorktreeSetupStatus } from '@main/features/worktrees/worktree-service'
import {
  createCwdIntegrationCommand,
  TerminalCommandOscTracker,
  TerminalCwdOscTracker,
  TerminalProjectScriptOscTracker,
  TerminalStartupIntegrationOutputFilter,
  TerminalTitleOscTracker,
} from './terminal-cwd-integration.ts'

const DEFAULT_COLS = 120
const DEFAULT_ROWS = 18
const MAX_REPLAY_CHARS = 1_000_000

export const DEFAULT_TERMINAL_INSTANCE_ID = 'default'

const terminalEventSubscribers = new Map<string, Set<WebContents>>()

function createTerminalId(): string {
  return `term-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function resolveShell(): { command: string; args: string[] } {
  if (process.platform === 'win32') {
    return {
      command: process.env.ComSpec || 'cmd.exe',
      args: [],
    }
  }

  const preferred = process.env.SHELL || (existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/sh')
  const shellName = basename(preferred)
  if (shellName === 'bash' || shellName === 'zsh') {
    return { command: preferred, args: ['-il'] }
  }
  return { command: preferred, args: ['-i'] }
}

function broadcast<T>(channel: string, payload: T): void {
  const discoveredTargets = webContents.getAllWebContents()
  const targets = new Set(discoveredTargets)
  const windows = BrowserWindow.getAllWindows()
  for (const window of windows) {
    if (window.isDestroyed()) continue
    targets.add(window.webContents)
  }
  const subscribers = terminalEventSubscribers.get(channel)
  if (subscribers) {
    for (const target of subscribers) targets.add(target)
  }

  for (const target of targets) {
    if (target.isDestroyed()) {
      subscribers?.delete(target)
      continue
    }
    target.send(channel, payload)
  }
  if (subscribers?.size === 0) terminalEventSubscribers.delete(channel)
}

export function subscribeTerminalEvent(channel: string, target: WebContents): void {
  if (target.isDestroyed()) return
  let subscribers = terminalEventSubscribers.get(channel)
  if (!subscribers) {
    subscribers = new Set()
    terminalEventSubscribers.set(channel, subscribers)
  }
  if (subscribers.has(target)) return
  subscribers.add(target)
  target.once('destroyed', () => {
    unsubscribeTerminalEvent(channel, target)
  })
}

export function unsubscribeTerminalEvent(channel: string, target: WebContents): void {
  const subscribers = terminalEventSubscribers.get(channel)
  if (!subscribers) return
  subscribers.delete(target)
  if (subscribers.size === 0) terminalEventSubscribers.delete(channel)
}

function clampCols(value: number | undefined): number {
  return Math.max(20, Math.floor(value ?? DEFAULT_COLS))
}

function clampRows(value: number | undefined): number {
  return Math.max(4, Math.floor(value ?? DEFAULT_ROWS))
}

export class BrowserShellTerminalSession {
  private pty: IPty | null = null
  private dataDisposable: IDisposable | null = null
  private exitDisposable: IDisposable | null = null
  private readonly commandOscTracker = new TerminalCommandOscTracker()
  private readonly cwdOscTracker = new TerminalCwdOscTracker()
  private readonly titleOscTracker = new TerminalTitleOscTracker()
  private readonly projectScriptOscTracker = new TerminalProjectScriptOscTracker()
  private readonly startupIntegrationFilter = new TerminalStartupIntegrationOutputFilter()
  private replayData = ''
  private snapshot: BrowserShellTerminalSnapshot
  private readonly environment: Record<string, string>
  private readonly initialCommand: string | null

  constructor(request: BrowserShellTerminalStartRequest, projectPath: string) {
    const now = Date.now()
    const shell = resolveShell()
    this.environment = { ...(request.environment ?? {}) }
    this.initialCommand = request.initialCommand?.trim() || null
    this.snapshot = {
      id: createTerminalId(),
      terminalInstanceId: request.terminalInstanceId?.trim() || DEFAULT_TERMINAL_INSTANCE_ID,
      conversationId: request.conversationId,
      scopeId: request.scopeId,
      projectPath,
      cwd: projectPath,
      shell: shell.command,
      state: 'starting',
      commandRunning: false,
      createdAt: now,
      updatedAt: now,
      cols: clampCols(request.cols),
      rows: clampRows(request.rows),
    }
  }

  start(): BrowserShellTerminalSnapshot {
    if (this.pty) return this.getSnapshot()
    const shell = resolveShell()
    const sourceProjectPath = resolveSourceProjectPathForWorkspace(this.snapshot.projectPath)
    const projectSettings = getProjectSettingsSnapshot(sourceProjectPath).effective
    const pty = spawnPty(shell.command, shell.args, {
      name: 'xterm-256color',
      cols: this.snapshot.cols,
      rows: this.snapshot.rows,
      cwd: this.snapshot.cwd,
      env: {
        ...process.env,
        ...getProjectSettingsEnvironment(sourceProjectPath),
        ...this.environment,
        COLORTERM: process.env.COLORTERM || 'truecolor',
        FORCE_COLOR: process.env.FORCE_COLOR || '1',
        PWD: this.snapshot.cwd,
        RADIUS_DEFAULT_BRANCH: projectSettings.git.baseRef,
        RADIUS_PROJECT_ROOT: sourceProjectPath,
        RADIUS_WORKSPACE_NAME: this.snapshot.projectPath.split('/').filter(Boolean).at(-1) ?? 'Project',
        RADIUS_WORKSPACE_PATH: this.snapshot.projectPath,
        TERM: 'xterm-256color',
      },
    })

    this.pty = pty
    this.snapshot.shell = shell.command
    this.snapshot.pid = pty.pid
    const cwdIntegrationCommand = createCwdIntegrationCommand(shell.command)
    this.setState('running')

    this.dataDisposable = pty.onData((data) => this.pushData(data))
    if (cwdIntegrationCommand) {
      this.startupIntegrationFilter.start()
      pty.write(cwdIntegrationCommand)
    }
    if (this.initialCommand) {
      pty.write(`${this.initialCommand}\r`)
    }
    this.exitDisposable = pty.onExit(({ exitCode, signal }) => {
      if (this.snapshot.projectScript?.status === 'running') {
        this.completeProjectScript(this.snapshot.projectScript.commandId, null, 'interrupted')
      }
      this.snapshot.exitCode = exitCode
      this.snapshot.signal = signal ?? null
      this.snapshot.exitedAt = Date.now()
      this.snapshot.commandRunning = false
      this.snapshot.commandName = undefined
      this.snapshot.title = undefined
      this.disposePtyListeners()
      this.pty = null
      this.setState(this.snapshot.state === 'failed' ? 'failed' : 'exited')
    })

    return this.getSnapshot()
  }

  write(request: BrowserShellTerminalWriteRequest): BrowserShellTerminalSnapshot {
    if (!this.pty || this.snapshot.state !== 'running') {
      throw new Error('Terminal is not running.')
    }
    if (!request.data) return this.getSnapshot()
    this.pty.write(request.data)
    return this.getSnapshot()
  }

  runProjectScript(
    request: BrowserShellTerminalRunProjectScriptRequest,
    script: { command: string; label: string },
  ): BrowserShellTerminalSnapshot {
    if (!this.pty || this.snapshot.state !== 'running') {
      throw new Error('Terminal is not running.')
    }
    if (this.snapshot.projectScript?.status === 'running') {
      throw new Error(`${this.snapshot.projectScript.label} is already running.`)
    }
    const commandId = randomUUID()
    this.snapshot.projectScript = {
      commandId,
      kind: request.kind,
      label: script.label,
      ...(request.scriptId ? { scriptId: request.scriptId } : {}),
      startedAt: Date.now(),
      status: 'running',
    }
    this.snapshot.updatedAt = Date.now()
    if (request.kind === 'setup') {
      updateRadiusWorktreeSetupStatus({ projectPath: this.snapshot.projectPath, status: 'running' })
    }
    broadcast(terminalStateChannel(this.snapshot.id), this.getSnapshot())
    const command = [
      `printf '\\n\\033[1;36mRadius · ${script.label.replace(/'/g, "'\\''")}\\033[0m\\n'`,
      `(`,
      script.command,
      `)`,
      '__radius_project_script_status=$?',
      `printf '\\033]777;radius-project-script:${commandId}:%s\\007' "$__radius_project_script_status"`,
      'unset __radius_project_script_status',
    ].join('\n')
    this.pty.write(`${command}\r`)
    return this.getSnapshot()
  }

  resize(request: BrowserShellTerminalResizeRequest): BrowserShellTerminalSnapshot {
    const cols = clampCols(request.cols)
    const rows = clampRows(request.rows)
    this.snapshot.cols = cols
    this.snapshot.rows = rows
    this.snapshot.updatedAt = Date.now()
    if (this.pty && this.snapshot.state === 'running') {
      this.pty.resize(cols, rows)
    }
    broadcast(terminalStateChannel(this.snapshot.id), this.getSnapshot())
    return this.getSnapshot()
  }

  stop(): BrowserShellTerminalSnapshot {
    if (!this.pty || this.snapshot.state === 'exited' || this.snapshot.state === 'failed') {
      return this.getSnapshot()
    }
    this.snapshot.commandRunning = false
    this.snapshot.commandName = undefined
    this.snapshot.title = undefined
    this.setState('stopping')
    try {
      if (process.platform === 'win32') {
        this.pty.kill()
      } else {
        this.pty.kill('SIGHUP')
      }
    } catch (error) {
      try {
        this.pty.kill()
      } catch {
        this.snapshot.error = error instanceof Error ? error.message : String(error)
        this.setState('failed')
      }
    }
    return this.getSnapshot()
  }

  getSnapshot(): BrowserShellTerminalSnapshot {
    return { ...this.snapshot }
  }

  getReplayData(): string {
    return this.replayData
  }

  private setState(state: BrowserShellTerminalState): void {
    this.snapshot.state = state
    this.snapshot.updatedAt = Date.now()
    broadcast(terminalStateChannel(this.snapshot.id), this.getSnapshot())
  }

  private setCommandRunning(commandRunning: boolean, commandName: string | null = null): void {
    const nextCommandName = commandRunning ? commandName ?? undefined : undefined
    const nextTitle = commandRunning ? this.snapshot.title : undefined
    if (
      this.snapshot.commandRunning === commandRunning &&
      this.snapshot.commandName === nextCommandName &&
      this.snapshot.title === nextTitle
    ) return

    this.snapshot.commandRunning = commandRunning
    this.snapshot.commandName = nextCommandName
    this.snapshot.title = nextTitle
    this.snapshot.updatedAt = Date.now()
    broadcast(terminalStateChannel(this.snapshot.id), this.getSnapshot())
  }

  private pushData(data: string): void {
    const dataWithoutCommandOsc = this.commandOscTracker.consume(data, (running, commandName) => {
      this.setCommandRunning(running, commandName)
    })
    const dataWithoutProjectScriptOsc = this.projectScriptOscTracker.consume(
      dataWithoutCommandOsc,
      (commandId, exitCode) => this.completeProjectScript(commandId, exitCode),
    )
    this.cwdOscTracker.consume(dataWithoutProjectScriptOsc, (cwd) => this.updateCwd(cwd))
    this.titleOscTracker.consume(dataWithoutProjectScriptOsc, (title) => this.updateTitle(title))
    const visibleData = this.startupIntegrationFilter.removeSetupOutput(dataWithoutProjectScriptOsc)
    if (!visibleData) return

    this.appendReplayData(visibleData)
    this.snapshot.updatedAt = Date.now()
    broadcast(terminalDataChannel(this.snapshot.id), {
      terminalId: this.snapshot.id,
      data: visibleData,
    })
  }

  private completeProjectScript(
    commandId: string,
    exitCode: number | null,
    forcedStatus?: 'interrupted',
  ): void {
    const current = this.snapshot.projectScript
    if (!current || current.commandId !== commandId || current.status !== 'running') return
    const status = forcedStatus ?? (exitCode === 0 ? 'succeeded' : 'failed')
    this.snapshot.projectScript = {
      ...current,
      completedAt: Date.now(),
      exitCode,
      status,
    }
    this.snapshot.updatedAt = Date.now()
    if (current.kind === 'setup') {
      updateRadiusWorktreeSetupStatus({
        error: status === 'failed' ? `${current.label} exited with code ${String(exitCode)}.` : null,
        exitCode,
        projectPath: this.snapshot.projectPath,
        status,
      })
    }
    broadcast(terminalStateChannel(this.snapshot.id), this.getSnapshot())
  }

  private appendReplayData(data: string): void {
    this.replayData += data
    if (this.replayData.length > MAX_REPLAY_CHARS) {
      this.replayData = this.replayData.slice(this.replayData.length - MAX_REPLAY_CHARS)
    }
  }

  private updateTitle(rawTitle: string): void {
    // Titles describe the foreground app (OSC 0/2); ignoring them at the
    // prompt keeps a stale title from outliving its command.
    if (!this.snapshot.commandRunning) return

    const title = rawTitle.trim() || undefined
    if (title === this.snapshot.title) return

    this.snapshot.title = title
    this.snapshot.updatedAt = Date.now()
    broadcast(terminalStateChannel(this.snapshot.id), this.getSnapshot())
  }

  private updateCwd(cwd: string): void {
    if (!cwd || cwd === this.snapshot.cwd) return

    this.snapshot.cwd = cwd
    this.snapshot.updatedAt = Date.now()
    broadcast(terminalStateChannel(this.snapshot.id), this.getSnapshot())
  }

  private disposePtyListeners(): void {
    this.dataDisposable?.dispose()
    this.exitDisposable?.dispose()
    this.dataDisposable = null
    this.exitDisposable = null
  }
}
