import { spawn } from 'node:child_process'
import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk'

/**
 * SPIKE: run the Claude Code process on another Mac over ssh while this Radius
 * keeps the chat. The Agent SDK talks to the process over stdin/stdout only, so
 * streaming, permission prompts and the in-process browser tools keep working
 * here; file and shell tools run where the process runs.
 *
 * The other Mac runs the Claude Code this Radius pins, from Radius's own
 * runtime folder there (`~/.radius/agent-runtimes/claude-code/<version>/…`,
 * where Radius on that Mac installs it). The SDK here and the process there
 * must be the same release; a `claude` found on PATH is never used.
 *
 * Enabled by `RADIUS_CLAUDE_REMOTE_TARGET`. Not handled yet: moving a
 * transcript between Macs, Amika targets, skills (plugin folders are local),
 * and every Radius panel that reads the project from this Mac's disk.
 */
export interface ClaudeCodePinnedRuntime {
  /** The version in Radius's agent runtime manifest (the Agent SDK package version). */
  version: string
  /** The executable inside an installed runtime, e.g. `package/claude`. */
  executable: string
}

export interface ClaudeCodeRemoteSpawnConfig {
  /** An ssh destination: a Host from ssh config, `user@host`, or `ssh://…`. */
  target: string
  /** Working directory on the other Mac. Defaults to the same path as here. */
  cwd?: string
  /** The runtime this Radius pins; looked up in Radius's runtime folder on the other Mac. */
  pinned?: ClaudeCodePinnedRuntime
  /** An explicit executable on the other Mac. Overrides the pinned runtime; for experiments only. */
  executable?: string
  /** Extra environment for the remote process only (for example its sign-in token). */
  env?: Record<string, string>
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u

/** What the SDK itself sets for the process; everything else in the local environment stays here. */
function forwardsToRemote(name: string): boolean {
  return name === 'CLAUDE_CODE_ENTRYPOINT'
    || name === 'CLAUDE_AGENT_SDK_VERSION'
    || name.startsWith('CLAUDE_CODE_SDK_')
}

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

export function shellQuote(value: string): string {
  return `'${value.replace(/'/gu, `'\\''`)}'`
}

function assertTarget(target: string): void {
  // ssh would read a leading dash as an option; whitespace has no place in a destination.
  if (!target || target.startsWith('-') || /\s/u.test(target)) {
    throw new Error(`"${target}" is not an ssh destination`)
  }
}

function withinFolder(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`)
}

/**
 * Arguments as the other Mac should see them. Folders under the local working
 * directory move to the remote one; any other local folder is dropped, since
 * it does not exist there.
 */
export function remoteClaudeArgs(
  args: readonly string[],
  localCwd: string | undefined,
  remoteCwd: string | undefined,
): { args: string[]; dropped: string[] } {
  const kept: string[] = []
  const dropped: string[] = []
  const mapFolder = (folder: string): string | null => {
    if (!localCwd || !remoteCwd || localCwd === remoteCwd) return folder
    if (!withinFolder(folder, localCwd)) return null
    return `${remoteCwd}${folder.slice(localCwd.length)}`
  }
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? ''
    const flag = ['--add-dir', '--plugin-dir'].find((name) => arg === name || arg.startsWith(`${name}=`))
    if (!flag) {
      kept.push(arg)
      continue
    }
    const inline = arg.startsWith(`${flag}=`)
    const folder = inline ? arg.slice(flag.length + 1) : args[index + 1] ?? ''
    if (!inline) index += 1
    const mapped = flag === '--add-dir' ? mapFolder(folder) : null
    if (mapped === null) dropped.push(`${flag}=${folder}`)
    else kept.push(`${flag}=${mapped}`)
  }
  return { args: kept, dropped }
}

/**
 * Runs on the other Mac. Reads `NAME=value` lines from stdin up to a blank
 * line and exports them, so a sign-in token never appears in a command line on
 * either Mac; the rest of stdin goes to Claude Code untouched.
 */
const REMOTE_SCRIPT = [
  'cwd=$1; exe=$2; version=$3; relative=$4; shift 4;',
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
  assertTarget(config.target)
  if (config.pinned) assertPinned(config.pinned)
  const remoteCwd = config.cwd ?? options.cwd ?? ''
  const mapped = remoteClaudeArgs(options.args, options.cwd, remoteCwd || undefined)
  const remoteCommand = [
    'sh', '-c', shellQuote(REMOTE_SCRIPT), 'radius-remote-claude',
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

  return {
    program: localEnv.RADIUS_SSH?.trim() || 'ssh',
    args: [
      '-T',
      '-o', 'BatchMode=yes',
      '-o', 'ConnectTimeout=10',
      '-o', 'ServerAliveInterval=15',
      '-o', 'ServerAliveCountMax=4',
      config.target,
      remoteCommand,
    ],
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
    // Nothing else reads stderr; left alone, a full pipe would stall the process.
    let pending = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) if (line.trim()) hooks.onStderr?.(line.trimEnd())
    })
    child.stderr.on('end', () => {
      if (pending.trim()) hooks.onStderr?.(pending.trimEnd())
    })
    // A dead connection surfaces as the process exiting; an EPIPE here must not crash the app.
    child.stdin.on('error', () => {})
    child.stdin.write(command.preamble)
    return child
  }
}
