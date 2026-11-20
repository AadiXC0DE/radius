import { spawn, type ChildProcess } from 'node:child_process'
import { listRemoteMachines, remoteCommandFor } from '@sandbox-technologies/radius-cli/machines'

import type { AgentRuntimeDownloadPlan } from '@main/lib/agent-runtime/binary-installer.ts'

/**
 * Another Mac a Claude Code session can run on. Reaching it is the CLI's job
 * (`radius machine add`, ssh or Amika); this module runs command lines there
 * and moves files between the two Macs through that same connection.
 */
export interface RemoteHost {
  /** What the person and the model call it. */
  name: string
  /** An ssh destination or `amika:<rig>`. */
  target: string
}

const HOST_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/u

export function shellQuote(value: string): string {
  return `'${value.replace(/'/gu, `'\\''`)}'`
}

/** `sh -c <script> <name> <args…>` as one line for the other Mac's login shell. */
export function remoteScriptLine(script: string, name: string, args: readonly string[]): string {
  return ['sh', '-c', shellQuote(script), name, ...args.map(shellQuote)].join(' ')
}

/**
 * Macs added with `radius machine add`, plus `RADIUS_CLAUDE_REMOTE_HOSTS`
 * (`name=target,…` or bare ssh destinations) for Macs that are reachable but
 * not paired yet.
 */
export function listRemoteHosts(env: NodeJS.ProcessEnv = process.env): RemoteHost[] {
  const hosts = new Map<string, RemoteHost>()
  try {
    for (const machine of listRemoteMachines()) hosts.set(machine.name, { name: machine.name, target: machine.target })
  } catch {
    // An unreadable registry means no added Macs, not a failed turn.
  }
  for (const entry of (env.RADIUS_CLAUDE_REMOTE_HOSTS ?? '').split(',')) {
    const trimmed = entry.trim()
    if (!trimmed) continue
    const separator = trimmed.indexOf('=')
    const name = separator > 0 ? trimmed.slice(0, separator).trim() : trimmed
    const target = separator > 0 ? trimmed.slice(separator + 1).trim() : trimmed
    if (HOST_NAME.test(name) && target) hosts.set(name, { name, target })
  }
  return [...hosts.values()]
}

export function findRemoteHost(name: string, env: NodeJS.ProcessEnv = process.env): RemoteHost | null {
  return listRemoteHosts(env).find((host) => host.name === name) ?? null
}

/** The program and arguments that run `commandLine` on the host; never stops to ask a question. */
export function hostCommand(host: RemoteHost, commandLine: string): { program: string; args: string[] } {
  const connection = remoteCommandFor(host.target)
  return { program: connection.program, args: [...connection.args, commandLine] }
}

export interface HostRunResult {
  status: number | null
  stdout: string
  stderr: string
}

/** Where a command runs: another Mac, or this one (`null`). */
export type Place = RemoteHost | null

function spawnAt(place: Place, script: string, name: string, args: readonly string[]): ChildProcess {
  if (place === null) {
    return spawn('/bin/sh', ['-c', script, name, ...args], { stdio: ['pipe', 'pipe', 'pipe'] })
  }
  const command = hostCommand(place, remoteScriptLine(script, name, args))
  return spawn(command.program, command.args, { stdio: ['pipe', 'pipe', 'pipe'] })
}

function collect(child: ChildProcess, timeoutMs: number): Promise<HostRunResult> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (status: number | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ status, stdout, stderr })
    }
    const timer = setTimeout(() => {
      stderr += '\nradius: timed out'
      child.kill('SIGKILL')
      finish(null)
    }, timeoutMs)
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
    child.on('error', (error) => {
      stderr += String(error)
      finish(null)
    })
    child.on('close', (status) => finish(status))
  })
}

/** Run a small POSIX script at a place and collect what it printed. */
export async function runScript(
  place: Place,
  script: string,
  args: readonly string[] = [],
  options: { timeoutMs?: number; input?: string } = {},
): Promise<HostRunResult> {
  const child = spawnAt(place, script, 'radius-remote', args)
  child.stdin?.on('error', () => {})
  child.stdin?.end(options.input ?? '')
  return await collect(child, options.timeoutMs ?? 30_000)
}

function lastLine(text: string): string {
  return text.trim().split('\n').filter(Boolean).at(-1) ?? ''
}

function failure(what: string, result: HostRunResult): Error {
  return new Error(`${what}: ${lastLine(result.stderr) || `exit ${result.status ?? 'unknown'}`}`)
}

/**
 * Stream one script's stdout into another's stdin: the way files move between
 * the two Macs (tar on both ends), with nothing written in between.
 */
export async function pipeScripts(
  from: { place: Place; script: string; args: readonly string[] },
  to: { place: Place; script: string; args: readonly string[] },
  options: { timeoutMs?: number } = {},
): Promise<{ from: HostRunResult; to: HostRunResult }> {
  const source = spawnAt(from.place, from.script, 'radius-remote', from.args)
  const sink = spawnAt(to.place, to.script, 'radius-remote', to.args)
  source.stdin?.end()
  sink.stdin?.on('error', () => {})
  if (source.stdout && sink.stdin) source.stdout.pipe(sink.stdin)
  const timeoutMs = options.timeoutMs ?? 120_000
  // The source's stdout is consumed by the pipe; only its stderr and status are collected.
  const sourceDone = new Promise<HostRunResult>((resolve) => {
    let stderr = ''
    const timer = setTimeout(() => source.kill('SIGKILL'), timeoutMs)
    source.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
    source.on('error', (error) => { stderr += String(error) })
    source.on('close', (status) => {
      clearTimeout(timer)
      resolve({ status, stdout: '', stderr })
    })
  })
  const [fromResult, toResult] = await Promise.all([sourceDone, collect(sink, timeoutMs)])
  return { from: fromResult, to: toResult }
}

// --- the pinned runtime on the other Mac --------------------------------------

export interface PreparedHost {
  /** The other Mac's home folder. */
  home: string
  /** `arm64` or `x64`. */
  arch: string
  /** Whether this call installed the runtime (false when it was already there). */
  installed: boolean
}

/**
 * Reports the home folder and architecture, and makes sure the pinned Claude
 * Code runtime is in Radius's runtime folder, installing it the way Radius
 * does on first use: the pinned download, its checksum, the executable's
 * checksum and its signing team are all verified before anything is moved
 * into place.
 */
const PREPARE_SCRIPT = [
  'set -u;',
  'version=$1; relative=$2; team=$3;',
  'case "$(uname -s)-$(uname -m)" in',
  '  Darwin-arm64) arch=arm64; url=$4; integrity=$5; file_integrity=$6 ;;',
  '  Darwin-x86_64) arch=x64; url=$7; integrity=$8; file_integrity=$9 ;;',
  '  *) echo "this is not a Mac Radius supports: $(uname -s) $(uname -m)" >&2; exit 64 ;;',
  'esac;',
  'echo "home=$HOME"; echo "arch=$arch";',
  'root="${RADIUS_AGENT_RUNTIME_ROOT:-$HOME/.radius/agent-runtimes}";',
  'dir="$root/claude-code/$version/darwin-$arch";',
  'if [ -x "$dir/$relative" ]; then echo "runtime=present"; exit 0; fi;',
  'if [ -z "$url" ]; then echo "Radius has no Claude Code $version download for this Mac" >&2; exit 64; fi;',
  'if [ -e "$dir" ]; then echo "an incomplete Claude Code $version is at $dir; remove that folder and try again" >&2; exit 66; fi;',
  'mkdir -p "$root/claude-code/$version" || exit 66;',
  'work=$(mktemp -d "$root/.remote-install-XXXXXX") || exit 66;',
  'trap \'rm -rf "$work"\' EXIT;',
  'sri() { printf "sha512-%s" "$(/usr/bin/openssl dgst -sha512 -binary "$1" | /usr/bin/openssl base64 -A)"; };',
  '/usr/bin/curl --fail --location --silent --show-error --retry 2 --proto "=https" --output "$work/runtime.tgz" "$url" || { echo "could not download Claude Code $version" >&2; exit 65; };',
  '[ "$(sri "$work/runtime.tgz")" = "$integrity" ] || { echo "the Claude Code $version download does not match its pinned checksum" >&2; exit 65; };',
  'mkdir "$work/extract" && /usr/bin/tar -xzf "$work/runtime.tgz" -C "$work/extract" --no-same-owner || { echo "could not unpack Claude Code $version" >&2; exit 65; };',
  '[ -f "$work/extract/$relative" ] && [ ! -L "$work/extract/$relative" ] || { echo "the Claude Code $version download has no executable" >&2; exit 65; };',
  '[ "$(sri "$work/extract/$relative")" = "$file_integrity" ] || { echo "the Claude Code $version executable does not match its pinned checksum" >&2; exit 65; };',
  'chmod 755 "$work/extract/$relative";',
  'if [ -n "$team" ]; then',
  '  /usr/bin/codesign --verify --strict "$work/extract/$relative" >/dev/null 2>&1 || { echo "the Claude Code $version executable is not validly signed" >&2; exit 65; };',
  '  /usr/bin/codesign -dv --verbose=4 "$work/extract/$relative" 2>&1 | grep -q "^TeamIdentifier=$team\\$" || { echo "the Claude Code $version executable is signed by an unexpected team" >&2; exit 65; };',
  'fi;',
  'printf \'{\\n  "schemaVersion": 1,\\n  "agentId": "claude-code",\\n  "version": "%s",\\n  "target": "darwin-%s",\\n  "integrity": "%s",\\n  "source": "%s",\\n  "installedAt": "%s"\\n}\\n\' "$version" "$arch" "$integrity" "$url" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$work/extract/.radius-runtime.json";',
  'chmod 600 "$work/extract/.radius-runtime.json";',
  'if mv "$work/extract" "$dir" 2>/dev/null; then echo "runtime=installed"; exit 0; fi;',
  // Another session finished the same install first.
  'if [ -x "$dir/$relative" ]; then echo "runtime=present"; exit 0; fi;',
  'echo "could not put Claude Code $version in place at $dir" >&2; exit 66',
].join('\n')

export interface PinnedRuntimePlan {
  version: string
  /** The executable inside an installed runtime, e.g. `package/claude`. */
  executable: string
  /** Downloads by architecture (`arm64`, `x64`); a missing one cannot be installed there. */
  downloads: Partial<Record<'arm64' | 'x64', AgentRuntimeDownloadPlan>>
}

const prepared = new Map<string, Promise<PreparedHost>>()

/** Forget what is known about hosts (tests). */
export function resetPreparedHosts(): void {
  prepared.clear()
}

export async function prepareHost(host: RemoteHost, plan: PinnedRuntimePlan): Promise<PreparedHost> {
  const key = `${host.target}\0${plan.version}`
  const existing = prepared.get(key)
  if (existing) return await existing
  const attempt = (async (): Promise<PreparedHost> => {
    const arm = plan.downloads.arm64
    const intel = plan.downloads.x64
    const team = arm?.teamIdentifier ?? intel?.teamIdentifier ?? ''
    const result = await runScript(host, PREPARE_SCRIPT, [
      plan.version, plan.executable, team,
      arm?.url ?? '', arm?.integrity ?? '', arm?.executableIntegrity ?? '',
      intel?.url ?? '', intel?.integrity ?? '', intel?.executableIntegrity ?? '',
    ], { timeoutMs: 10 * 60_000 })
    const value = (name: string): string => new RegExp(`^${name}=(.*)$`, 'mu').exec(result.stdout)?.[1]?.trim() ?? ''
    if (result.status !== 0 || !value('home') || !value('runtime')) {
      throw failure(`Could not get ${host.name} ready for Claude Code ${plan.version}`, result)
    }
    return { home: value('home'), arch: value('arch'), installed: value('runtime') === 'installed' }
  })()
  prepared.set(key, attempt)
  try {
    return await attempt
  } catch (error) {
    // A failure is not a fact about the host: the next session tries again.
    prepared.delete(key)
    throw error
  }
}

// --- moving files ---------------------------------------------------------------

/** Claude Code's folder name for a working directory under `projects/`. */
export function claudeProjectFolder(cwd: string): string {
  const folder = cwd.replace(/[^A-Za-z0-9]/gu, '-')
  // Longer names are shortened by Claude Code with a hash this cannot reproduce; a session is
  // still found there, because resuming by id also searches the other project folders.
  return folder.length > 200 ? `${folder.slice(0, 200)}-radius` : folder
}

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u

/** `$1` Claude's config folder ('' = ~/.claude), `$2` session id: writes the transcript and its subagent folder as tar. */
const EXPORT_TRANSCRIPT = [
  'home=${1:-$HOME/.claude}; id=$2;',
  'newest=$(ls -t "$home"/projects/*/"$id".jsonl 2>/dev/null | head -1);',
  'if [ -z "$newest" ]; then echo "no transcript for session $id" >&2; exit 3; fi;',
  'dir=$(dirname "$newest"); cd "$dir" || exit 3;',
  'if [ -d "$id" ]; then exec tar -cf - "$id.jsonl" "$id"; else exec tar -cf - "$id.jsonl"; fi',
].join(' ')

/** `$1` Claude's config folder ('' = ~/.claude), `$2` project folder name: unpacks a transcript there. */
const IMPORT_TRANSCRIPT = [
  'home=${1:-$HOME/.claude}; dir="$home/projects/$2";',
  'mkdir -p "$dir" && exec tar -xf - -C "$dir"',
].join(' ')

export interface ClaudePlace {
  place: Place
  /** Claude's config folder at that place; undefined means its default (`~/.claude`). */
  claudeHome?: string
  cwd: string
}

/** Copy a session's transcript to where it will be resumed. The source copy is left as it is. */
export async function copyTranscript(sessionId: string, from: ClaudePlace, to: ClaudePlace): Promise<void> {
  if (!SESSION_ID.test(sessionId)) throw new Error(`"${sessionId}" is not a Claude session id`)
  const result = await pipeScripts(
    { place: from.place, script: EXPORT_TRANSCRIPT, args: [from.claudeHome ?? '', sessionId] },
    { place: to.place, script: IMPORT_TRANSCRIPT, args: [to.claudeHome ?? '', claudeProjectFolder(to.cwd)] },
  )
  if (result.from.status !== 0) throw failure('Could not read the conversation where it was running', result.from)
  if (result.to.status !== 0) throw failure('Could not write the conversation where it will run', result.to)
}

/** `$1` folder: writes its contents as tar, or an empty archive when it does not exist. */
const EXPORT_FOLDER = 'if [ -d "$1" ]; then cd "$1" && exec tar -cf - .; else exec tar -cf - -T /dev/null; fi'

/** `$1` folder: unpacks into it, never replacing a file that is newer there. */
const IMPORT_FOLDER = 'mkdir -p "$1" && exec tar -xf - --keep-newer-files -C "$1"'

/**
 * Bring `to` up to date with `from`: new and newer files are copied, nothing
 * is deleted, and a file that is newer at the destination is kept.
 */
export async function mirrorFolder(
  from: { place: Place; folder: string },
  to: { place: Place; folder: string },
): Promise<void> {
  const result = await pipeScripts(
    { place: from.place, script: EXPORT_FOLDER, args: [from.folder] },
    { place: to.place, script: IMPORT_FOLDER, args: [to.folder] },
  )
  if (result.from.status !== 0) throw failure(`Could not read ${from.folder}`, result.from)
  if (result.to.status !== 0) throw failure(`Could not write ${to.folder}`, result.to)
}

/** Whether a folder exists at a place. */
export async function folderExists(place: Place, folder: string): Promise<boolean> {
  const result = await runScript(place, '[ -d "$1" ]', [folder], { timeoutMs: 20_000 })
  return result.status === 0
}
