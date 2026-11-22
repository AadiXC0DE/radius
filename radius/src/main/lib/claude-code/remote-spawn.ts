import { spawn } from 'node:child_process'
import { PassThrough } from 'node:stream'
import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk'

import { identityGuard, IDENTITY_CHANGED_STATUS, shellQuote } from '@main/lib/remote-macs/host.ts'

/**
 * Run the Claude Code process on another Mac while this Radius keeps the chat.
 * The Agent SDK talks to the process over stdin/stdout only, so streaming,
 * permission prompts and the in-process tools keep working here; file and
 * shell tools run where the process runs.
 *
 * The other Mac runs the Claude Code this Radius pins, from Radius's own
 * runtime folder there (`~/.radius/agent-runtimes/claude-code/<version>/…`,
 * where Radius on that Mac installs it). The SDK here and the process there
 * must be the same release; a `claude` found on PATH is never used.
 */
export interface ClaudeCodePinnedRuntime {
  /** The version in Radius's agent runtime manifest (the Agent SDK package version). */
  version: string
  /** The executable inside an installed runtime, e.g. `package/claude`. */
  executable: string
}

export interface ClaudeCodeRemoteSpawnConfig {
  /** How the other Mac is reached, for messages: an ssh destination or `amika:<rig>`. */
  target: string
  /**
   * The Mac that was added. When set, the launcher there refuses to start
   * unless it is that Mac, and nothing secret is sent before it has said so.
   */
  machineId?: string
  /**
   * The program and arguments that run one command line there (the command
   * line is appended). Defaults to plain ssh to `target`.
   */
  connection?: { program: string; args: string[] }
  /** Working directory on the other Mac. Defaults to the same path as here. */
  cwd?: string
  /** The runtime this Radius pins; looked up in Radius's runtime folder on the other Mac. */
  pinned?: ClaudeCodePinnedRuntime
  /** An explicit executable on the other Mac. Overrides the pinned runtime; for experiments only. */
  executable?: string
  /** Extra environment for the remote process only (for example its sign-in). */
  env?: Record<string, string>
  /** Folders that were copied to the other Mac, and where: arguments naming them are rewritten. */
  folders?: ReadonlyArray<{ local: string; remote: string }>
  /** Settings merged over the session's flag settings for the remote process. */
  settings?: Record<string, unknown>
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u

/**
 * Settings Radius applies to every Claude Code process it starts. They are
 * preferences, not credentials or paths, so they hold on another Mac too.
 */
const RADIUS_PROCESS_SETTINGS = new Set([
  'CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS',
  'CLAUDE_CODE_ENABLE_TODO_TOOLS',
])

/**
 * What goes with the process to another Mac: what the SDK itself sets, and
 * Radius's own process settings. Everything else in the local environment
 * (credentials, paths, config folders) stays here.
 */
function forwardsToRemote(name: string): boolean {
  return name === 'CLAUDE_CODE_ENTRYPOINT'
    || name === 'CLAUDE_AGENT_SDK_VERSION'
    || name.startsWith('CLAUDE_CODE_SDK_')
    || RADIUS_PROCESS_SETTINGS.has(name)
}

/** The flag-driven form: one target for every session of this app launch. */
export function claudeCodeRemoteSpawnConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ClaudeCodeRemoteSpawnConfig | null {
  const target = env.RADIUS_CLAUDE_REMOTE_TARGET?.trim()
  if (!target) return null
  const cwd = env.RADIUS_CLAUDE_REMOTE_CWD?.trim()
  const executable = env.RADIUS_CLAUDE_REMOTE_EXECUTABLE?.trim()
  const token = env.RADIUS_CLAUDE_REMOTE_OAUTH_TOKEN?.trim()
  return {
    target,
    ...(cwd ? { cwd } : {}),
    ...(executable ? { executable } : {}),
    ...(token ? { env: { CLAUDE_CODE_OAUTH_TOKEN: token } } : {}),
  }
}

export { shellQuote }

function assertTarget(target: string): void {
  // ssh would read a leading dash as an option; whitespace has no place in a destination.
  if (!target || target.startsWith('-') || /\s/u.test(target)) {
    throw new Error(`"${target}" is not an ssh destination`)
  }
}

function withinFolder(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`)
}

/** A local path as the other Mac knows it, or null when it was not copied there. */
export function remotePathFor(
  localPath: string,
  folders: ReadonlyArray<{ local: string; remote: string }>,
): string | null {
  // The most specific folder wins, so a copied subfolder is not shadowed by its parent.
  const match = [...folders]
    .sort((a, b) => b.local.length - a.local.length)
    .find((folder) => withinFolder(localPath, folder.local))
  return match ? `${match.remote}${localPath.slice(match.local.length)}` : null
}

const FOLDER_FLAGS = ['--add-dir', '--plugin-dir-no-mcp', '--plugin-dir'] as const

/**
 * Arguments as the other Mac should see them. Folders that exist there under
 * another path are rewritten; any other local folder is dropped, since it does
 * not exist there. Flag settings are merged with the remote-only ones.
 */
export function remoteClaudeArgs(
  args: readonly string[],
  folders: ReadonlyArray<{ local: string; remote: string }>,
  settings: Record<string, unknown> = {},
): { args: string[]; dropped: string[] } {
  const kept: string[] = []
  const dropped: string[] = []
  let settingsSeen = false
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? ''
    if (arg === '--settings' && Object.keys(settings).length > 0) {
      const value = args[index + 1] ?? '{}'
      index += 1
      settingsSeen = true
      let parsed: Record<string, unknown> | null = null
      try {
        const candidate: unknown = JSON.parse(value)
        if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) parsed = candidate as Record<string, unknown>
      } catch {
        // Not inline JSON (a settings file path): leave it alone.
      }
      kept.push('--settings', parsed ? JSON.stringify({ ...parsed, ...settings }) : value)
      continue
    }
    const flag = FOLDER_FLAGS.find((name) => arg === name || arg.startsWith(`${name}=`))
    if (!flag) {
      kept.push(arg)
      continue
    }
    const inline = arg.startsWith(`${flag}=`)
    const folder = inline ? arg.slice(flag.length + 1) : args[index + 1] ?? ''
    if (!inline) index += 1
    const mapped = remotePathFor(folder, folders)
    if (mapped === null) dropped.push(`${flag}=${folder}`)
    else kept.push(`${flag}=${mapped}`)
  }
  if (!settingsSeen && Object.keys(settings).length > 0) kept.push('--settings', JSON.stringify(settings))
  return { args: kept, dropped }
}

/**
 * What the launcher prints on stderr once it is running on the right Mac and
 * about to read its environment. Nothing is written to its stdin before this.
 */
export const REMOTE_READY_MARKER = 'radius-remote-ready'

/**
 * Runs on the other Mac. Announces itself, then reads `NAME=value` lines from
 * stdin up to a blank line and exports them, so a sign-in token never appears
 * in a command line on either Mac; the rest of stdin goes to Claude Code
 * untouched. For a saved Mac the identity check comes first (see launcherScript).
 */
const REMOTE_SCRIPT = [
  'cwd=$1; exe=$2; version=$3; relative=$4; shift 4;',
  `echo ${REMOTE_READY_MARKER} >&2;`,
  'while IFS= read -r line; do [ -n "$line" ] || break; export "$line"; done;',
  'if [ -n "$cwd" ]; then cd -- "$cwd" || { echo "radius-remote-claude: no such folder on this Mac: $cwd" >&2; exit 78; }; fi;',
  'if [ -n "$exe" ]; then exec "$exe" "$@"; fi;',
  'if [ -z "$version" ]; then echo "radius-remote-claude: no pinned Claude Code version was given" >&2; exit 127; fi;',
  'case "$(uname -m)" in arm64) arch=arm64 ;; x86_64) arch=x64 ;; *) arch=$(uname -m) ;; esac;',
  'pinned="${RADIUS_AGENT_RUNTIME_ROOT:-$HOME/.radius/agent-runtimes}/claude-code/$version/darwin-$arch/$relative";',
  'if [ -x "$pinned" ]; then exec "$pinned" "$@"; fi;',
  'echo "radius-remote-claude: Radius\'s Claude Code $version is not installed on this Mac (looked for $pinned). Install or update Radius there." >&2;',
  'exit 127',
].join(' ')

function launcherScript(config: ClaudeCodeRemoteSpawnConfig): string {
  return config.machineId ? `${identityGuard(config.machineId)} ${REMOTE_SCRIPT}` : REMOTE_SCRIPT
}

/** Versions and relative paths become part of a path on the other Mac; keep them to plain path characters. */
function assertPinned(pinned: ClaudeCodePinnedRuntime): void {
  if (!/^[0-9A-Za-z][0-9A-Za-z.+-]*$/u.test(pinned.version)) {
    throw new Error(`"${pinned.version}" is not a runtime version`)
  }
  const segments = pinned.executable.split('/')
  if (segments.some((segment) => !/^[0-9A-Za-z_][0-9A-Za-z._-]*$/u.test(segment))) {
    throw new Error(`"${pinned.executable}" is not a path inside a runtime`)
  }
}

export interface RemoteClaudeCommand {
  program: string
  args: string[]
  /** Written to the process's stdin before anything else. */
  preamble: string
  /** Local folders that were not passed on. */
  dropped: string[]
}

export function buildRemoteClaudeCommand(
  options: Pick<SpawnOptions, 'args' | 'cwd' | 'env'>,
  config: ClaudeCodeRemoteSpawnConfig,
  localEnv: NodeJS.ProcessEnv = process.env,
): RemoteClaudeCommand {
  if (!config.connection) assertTarget(config.target)
  if (config.pinned) assertPinned(config.pinned)
  const remoteCwd = config.cwd ?? options.cwd ?? ''
  const folders = [
    ...(config.folders ?? []),
    // The working directory is not copied: it is the folder the session works in over there.
    ...(options.cwd && remoteCwd ? [{ local: options.cwd, remote: remoteCwd }] : []),
  ]
  const mapped = remoteClaudeArgs(options.args, folders, config.settings)
  const remoteCommand = [
    'sh', '-c', shellQuote(launcherScript(config)), 'radius-remote-claude',
    shellQuote(remoteCwd), shellQuote(config.executable ?? ''),
    shellQuote(config.pinned?.version ?? ''), shellQuote(config.pinned?.executable ?? ''),
    ...mapped.args.map(shellQuote),
  ].join(' ')

  const environment: Record<string, string> = {}
  for (const [name, value] of Object.entries(options.env)) {
    if (typeof value === 'string' && forwardsToRemote(name)) environment[name] = value
  }
  Object.assign(environment, config.env ?? {})
  const lines = Object.entries(environment)
    .filter(([name, value]) => ENV_NAME.test(name) && value !== '' && !/[\r\n]/u.test(value))
    .map(([name, value]) => `${name}=${value}`)

  const connection = config.connection ?? {
    program: localEnv.RADIUS_SSH?.trim() || 'ssh',
    args: [
      '-T',
      '-o', 'BatchMode=yes',
      '-o', 'ConnectTimeout=10',
      '-o', 'ServerAliveInterval=15',
      '-o', 'ServerAliveCountMax=4',
      config.target,
    ],
  }
  return {
    program: connection.program,
    args: [...connection.args, remoteCommand],
    preamble: `${lines.map((line) => `${line}\n`).join('')}\n`,
    dropped: mapped.dropped,
  }
}

export interface RemoteClaudeSpawnerHooks {
  /** One line of ssh or remote stderr. */
  onStderr?: (line: string) => void
  onDropped?: (folders: string[]) => void
}

export function createRemoteClaudeSpawner(
  config: ClaudeCodeRemoteSpawnConfig,
  hooks: RemoteClaudeSpawnerHooks = {},
): (options: SpawnOptions) => SpawnedProcess {
  return (options) => {
    const command = buildRemoteClaudeCommand(options, config)
    if (command.dropped.length > 0) hooks.onDropped?.(command.dropped)
    const child = spawn(command.program, command.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      signal: options.signal,
    })
    // What the SDK writes is held here until the launcher has proved where it is
    // running; only then do the environment (with any sign-in) and the SDK's
    // messages go to the other Mac, in that order.
    const gate = new PassThrough()
    let ready = false
    const open = (): void => {
      if (ready) return
      ready = true
      child.stdin.write(command.preamble)
      gate.pipe(child.stdin)
    }
    // A dead connection surfaces as the process exiting; an EPIPE here must not crash the app.
    child.stdin.on('error', () => {})
    gate.on('error', () => {})

    // Nothing else reads stderr; left alone, a full pipe would stall the process.
    let pending = ''
    const line = (text: string): void => {
      const trimmed = text.trimEnd()
      if (trimmed.trim() === REMOTE_READY_MARKER) return open()
      if (trimmed.trim()) hooks.onStderr?.(trimmed)
    }
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const entry of lines) line(entry)
    })
    child.stderr.on('end', () => {
      if (pending) line(pending)
    })
    child.on('exit', (code) => {
      if (code === IDENTITY_CHANGED_STATUS) {
        hooks.onStderr?.(`A different Mac now answers at ${config.target}. Nothing was sent to it.`)
      }
    })

    type ExitListener = (code: number | null, signal: NodeJS.Signals | null) => void
    type ErrorListener = (error: Error) => void
    // The SDK listens on the process for its exit and errors: those are the ssh child's.
    const forward = (method: 'on' | 'once' | 'off'): SpawnedProcess['on'] => {
      function register(event: 'exit', listener: ExitListener): void
      function register(event: 'error', listener: ErrorListener): void
      function register(event: 'exit' | 'error', listener: ExitListener | ErrorListener): void {
        if (event === 'exit') child[method]('exit', listener as ExitListener)
        else child[method]('error', listener as ErrorListener)
      }
      return register
    }
    const spawned: SpawnedProcess = {
      stdin: gate,
      stdout: child.stdout,
      get killed() { return child.killed },
      get exitCode() { return child.exitCode },
      get signalCode() { return child.signalCode },
      kill: (signal) => child.kill(signal),
      on: forward('on'),
      once: forward('once'),
      off: forward('off'),
    }
    return spawned
  }
}
