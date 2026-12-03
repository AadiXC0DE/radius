import { spawn } from 'node:child_process'
import type { EventEmitter } from 'node:events'
import type { Readable, Writable } from 'node:stream'
import { addRemoteMachine, isMachineName, listRemoteMachines, listSshHosts, remoteCommandFor } from '@sandbox-technologies/radius-cli/machines'

import type { AgentRuntimeDownloadPlan } from '@main/lib/agent-runtime/binary-installer.ts'

/**
 * Another Mac an agent's session can run on. Reaching it is the CLI's job
 * (`radius machine add`, ssh or Amika); this module runs command lines there
 * and moves files between the two Macs through that same connection.
 */
export interface RemoteHost {
  /** What the person and the model call it. */
  name: string
  /** An ssh destination or `amika:<rig>`. */
  target: string
  /**
   * The Mac that was added under this name. When set, nothing runs on, and
   * nothing is sent to, whatever answers at `target` unless it is this Mac: an
   * ssh alias or rig name can come to point at a different one.
   */
  machineId?: string
  /** The account sessions run under there, when the Mac was added with `radius machine add`, or the ssh config's `User`. */
  user?: string
  /** The Mac's own name (added Macs) or the ssh config's `HostName`, to tell Macs apart by. */
  hostname?: string
  /**
   * A host from the person's ssh config that has not been added yet. The first
   * move there adds it (`addHostForMoves`), so later moves check it is still
   * the same Mac.
   */
  fromSshConfig?: true
  /** Optional clean UI display label (e.g. `Cloud Mac`) when different from the immutable `name`. */
  displayName?: string
  /** Set when this host is a Radius-managed Cloud Mac (`cloud:<vmId>`). */
  cloudVmId?: string
  /** Last known Cloud Mac lifecycle state (e.g. `running`, `stopped`, `starting`). */
  cloudVmState?: string
}

export interface ScriptChildHandle extends EventEmitter {
  stdin: Writable | null
  stdout: Readable | null
  stderr: Readable | null
  kill(signal?: NodeJS.Signals | number): boolean
}

export interface EnsureCloudHostOptions {
  /** When true, always provision a fresh Cloud Mac even if one already exists. */
  createNew?: boolean
  /** Target a specific existing Cloud Mac VM by ID (wakes if stopped and waits until ready). */
  vmId?: string
  /** Optional friendly name when creating a new Cloud Mac. */
  name?: string
  /** Optional live stage progress callback surfaced while creating/waking/booting. */
  onProgress?: (stage: string) => void
}

export interface CloudHostBridge {
  listCloudHosts(): RemoteHost[]
  isCloudMacsEnabled?(): boolean
  ensureCloudHost?(options?: EnsureCloudHostOptions): Promise<RemoteHost>
  spawnCloudScript(vmId: string, script: string, name: string, args: readonly string[]): ScriptChildHandle
  cloudHostCommand(vmId: string, commandLine: string): { program: string; args: string[] }
  onConversationHostChanged?(conversationId: string, host: RemoteHost | null, localCwd?: string | null): void
  syncWorkspaceBeforeTurn?(args: { cwd: string; claudeHome?: string }): Promise<void>
  syncWorkspaceAfterTurn?(args: {
    cwd: string
    claudeHome?: string
    sessionId: string
    slugName: string
    status: 'busy' | 'idle' | 'stopped' | 'completed'
    lastTurnSummary?: string | null
  }): Promise<void>
  materializeSessionForResume?(args: { sessionId: string; cwd: string; claudeHome?: string }): Promise<void>
}

let activeCloudHostBridge: CloudHostBridge | null = null

export function registerCloudHostBridge(bridge: CloudHostBridge | null): void {
  activeCloudHostBridge = bridge
}

export function hasCloudHostBridge(): boolean {
  return activeCloudHostBridge !== null
}

export function notifyCloudHostConversationChanged(
  conversationId: string,
  host: RemoteHost | null,
  localCwd?: string | null,
): void {
  activeCloudHostBridge?.onConversationHostChanged?.(conversationId, host, localCwd)
}

export async function syncCloudWorkspaceBeforeTurn(args: { cwd: string; claudeHome?: string }): Promise<void> {
  await activeCloudHostBridge?.syncWorkspaceBeforeTurn?.(args)
}

export async function syncCloudWorkspaceAfterTurn(args: {
  cwd: string
  claudeHome?: string
  sessionId: string
  slugName: string
  status: 'busy' | 'idle' | 'stopped' | 'completed'
  lastTurnSummary?: string | null
}): Promise<void> {
  await activeCloudHostBridge?.syncWorkspaceAfterTurn?.(args)
}

export async function materializeCloudSessionForResume(args: {
  sessionId: string
  cwd: string
  claudeHome?: string
}): Promise<void> {
  await activeCloudHostBridge?.materializeSessionForResume?.(args)
}

const HOST_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/u
export const CLOUD_VM_TARGET_PREFIX = 'cloud:'
/** Machine name the model can pass to reuse/wake a Cloud Mac or spin up a new one on demand. */
export const CLOUD_MAC_AUTO_NAME = 'Cloud Mac'
/** Machine name the model can pass to explicitly provision a fresh Cloud Mac on demand. */
export const NEW_CLOUD_MAC_NAME = 'New Cloud Mac'

export function isCloudMacsAvailable(): boolean {
  return Boolean(activeCloudHostBridge?.isCloudMacsEnabled?.() && activeCloudHostBridge?.ensureCloudHost)
}

/** Recognizes generic Cloud Mac aliases the model may pass to `switch_workspace`. */
export function parseCloudMacAlias(name: string): { createNew: boolean } | null {
  const normalized = name.trim().toLowerCase().replace(/[\s_-]+/gu, ' ')
  if (normalized === 'cloud mac' || normalized === 'cloud') return { createNew: false }
  if (normalized === 'new cloud mac' || normalized === 'new cloud') return { createNew: true }
  return null
}

/** Ensures a Cloud Mac exists, is awake, and is ready to accept commands. */
export async function ensureCloudHostForMove(options: EnsureCloudHostOptions = {}): Promise<RemoteHost> {
  if (!activeCloudHostBridge?.ensureCloudHost || !activeCloudHostBridge.isCloudMacsEnabled?.()) {
    throw new Error('Cloud Macs are not enabled. Enable Cloud Macs in Radius Settings to spin one up on demand.')
  }
  return await activeCloudHostBridge.ensureCloudHost(options)
}

export function isCloudVmTarget(target: string): boolean {
  return target.startsWith(CLOUD_VM_TARGET_PREFIX) && target.length > CLOUD_VM_TARGET_PREFIX.length
}

export function parseCloudVmTarget(target: string): string | null {
  if (!isCloudVmTarget(target)) return null
  const vmId = target.slice(CLOUD_VM_TARGET_PREFIX.length).trim()
  return /^vm_[0-9a-f]{24,32}$/.test(vmId) ? vmId : null
}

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
export function listRemoteHosts(env: NodeJS.ProcessEnv = process.env, options: { sshConfig?: boolean } = {}): RemoteHost[] {
  const hosts = new Map<string, RemoteHost>()
  const addedTargets = new Set<string>()
  try {
    for (const machine of listRemoteMachines()) {
      addedTargets.add(machine.target)
      hosts.set(machine.name, {
        name: machine.name,
        target: machine.target,
        machineId: machine.machineId,
        ...(machine.user ? { user: machine.user } : {}),
        ...(machine.hostname ? { hostname: machine.hostname } : {}),
      })
    }
  } catch {
    // An unreadable registry means no added Macs, not a failed turn.
  }
  if (options.sshConfig) {
    for (const host of sshConfigCandidates()) {
      if (addedTargets.has(host.target) || hosts.has(host.name)) continue
      hosts.set(host.name, host)
    }
  }
  if (activeCloudHostBridge) {
    try {
      for (const cloudHost of activeCloudHostBridge.listCloudHosts()) {
        if (!hosts.has(cloudHost.name)) hosts.set(cloudHost.name, cloudHost)
      }
    } catch {
      // Cloud host listing failure must not break local/SSH remote Macs.
    }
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

const LEGACY_CLOUD_SUFFIX_RE = /^(.+?)\s+\(([0-9a-f]{4})\)$/iu

/**
 * Matches an exact host name first, then falls back to `target`, `cloudVmId`,
 * unambiguous `displayName`, or legacy disambiguated Cloud Mac names (`Cloud Mac (4a9c)`).
 */
export function matchRemoteHost(hosts: readonly RemoteHost[], name: string): RemoteHost | null {
  const exact = hosts.find((host) => host.name === name)
    ?? hosts.find((host) => host.target === name || (host.cloudVmId !== undefined && host.cloudVmId === name))
  if (exact) return exact

  const displayMatches = hosts.filter((host) => host.displayName === name)
  if (displayMatches.length === 1 && displayMatches[0]) return displayMatches[0]

  const suffixMatch = LEGACY_CLOUD_SUFFIX_RE.exec(name.trim())
  const matchedBase = suffixMatch?.[1]
  const matchedSuffix = suffixMatch?.[2]
  if (matchedBase && matchedSuffix) {
    const baseName = matchedBase.trim().toLowerCase()
    const hexSuffix = matchedSuffix.toLowerCase()
    const suffixMatches = hosts.filter(
      (host) => host.cloudVmId !== undefined && host.cloudVmId.toLowerCase().endsWith(hexSuffix),
    )
    if (suffixMatches.length === 1 && suffixMatches[0]) return suffixMatches[0]
    const baseAndSuffix = suffixMatches.find((host) => {
      const hostBase = host.name.replace(LEGACY_CLOUD_SUFFIX_RE, '$1').trim().toLowerCase()
      return hostBase === baseName
    })
    if (baseAndSuffix) return baseAndSuffix
  }

  return null
}

/** With `sshConfig`, a host from the ssh config that is not added yet is found too (see `addHostForMoves`). */
export function findRemoteHost(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  options: { sshConfig?: boolean } = {},
): RemoteHost | null {
  return matchRemoteHost(listRemoteHosts(env, options), name)
}

/**
 * Hosts in the person's ssh config that could be one of their Macs and are not
 * added yet. Never connects to anything: the config is all that is read.
 * Leaves out Amika's generated `*.amika` aliases (Amika rigs are added as
 * `amika:<rig>`) and names a session could not be moved to.
 */
function sshConfigCandidates(): RemoteHost[] {
  let listed: ReturnType<typeof listSshHosts>
  try {
    listed = listSshHosts()
  } catch {
    return []
  }
  return listed
    .filter((host) => host.addedAs === null && HOST_NAME.test(host.alias) && !host.alias.endsWith('.amika'))
    .map((host) => ({
      name: host.alias,
      target: host.alias,
      ...(host.user ? { user: host.user } : {}),
      ...(host.hostname ? { hostname: host.hostname } : {}),
      fromSshConfig: true as const,
    }))
}

/**
 * The host a move may go to: an added Mac as it is, and a host from the ssh
 * config added first, without needing Radius there (a session brings its own
 * pinned runtime). From then on it is an added Mac, checked to be the same Mac
 * on every move. A failure is a sentence for the model to pass on, with the
 * command the person runs when ssh needs them (a password, a new host key).
 */
export async function addHostForMoves(
  host: RemoteHost,
  add: typeof addRemoteMachine = addRemoteMachine,
): Promise<RemoteHost> {
  if (!host.fromSshConfig) return host
  // Saved under the alias the model was shown when that is a machine name
  // (ssh aliases may have capitals or be longer); otherwise the CLI makes one.
  const alias = host.name.toLowerCase()
  const name = isMachineName(alias) && !listRemoteMachines().some((machine) => machine.name === alias) ? alias : undefined
  const result = await add({ target: host.target, ...(name ? { name } : {}), withoutRadius: true })
  if (!result.ok) {
    const steps = [result.hint, result.command ? `Ask the person to run this in a terminal, then try again: ${result.command}` : null]
    throw new Error([`Could not add ${host.name}: ${result.message}.`, ...steps].filter(Boolean).join(' '))
  }
  const machine = result.machine
  return {
    name: machine.name,
    target: machine.target,
    machineId: machine.machineId,
    ...(machine.user ? { user: machine.user } : {}),
    ...(machine.hostname ? { hostname: machine.hostname } : {}),
  }
}

/** The program and arguments that run `commandLine` on the host; never stops to ask a question. */
export function hostCommand(host: RemoteHost, commandLine: string): { program: string; args: string[] } {
  const cloudVmId = host.cloudVmId ?? parseCloudVmTarget(host.target)
  if (cloudVmId && activeCloudHostBridge) {
    return activeCloudHostBridge.cloudHostCommand(cloudVmId, commandLine)
  }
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

const MACHINE_ID = /^m_[0-9a-f]{32}$/u
/** What a script exits with when the Mac it ran on is not the one that was added. */
export const IDENTITY_CHANGED_STATUS = 67

/**
 * Prints the id the Radius CLI reports for this user on this Mac, derived the
 * same way (`machineId()` in the CLI): from the hardware id and the uid, or the
 * stored id where the hardware id cannot be read.
 */
export const MACHINE_ID_SCRIPT = [
  'radius_uuid=$(/usr/sbin/ioreg -rd1 -c IOPlatformExpertDevice 2>/dev/null | sed -n \'s/.*"IOPlatformUUID" = "\\(.*\\)".*/\\1/p\');',
  'if [ -n "$radius_uuid" ]; then printf "m_%s\\n" "$(printf "radius-machine:%s:%s" "$radius_uuid" "$(id -u)" | /usr/bin/shasum -a 256 | cut -c1-32)";',
  'else cat "${RADIUS_HOME:-$HOME/.radius}/machine-id" 2>/dev/null; fi',
].join(' ')

/**
 * Shell that refuses to go on unless it is running on the Mac with this id.
 * It goes in front of every script sent to a saved Mac, so the check and the
 * work happen on the same connection.
 */
export function identityGuard(machineId: string): string {
  if (!MACHINE_ID.test(machineId)) throw new Error(`"${machineId}" is not a machine id`)
  return [
    `radius_actual=$(${MACHINE_ID_SCRIPT});`,
    `if [ "$radius_actual" != '${machineId}' ]; then echo "radius: a different Mac now answers here; it is not the Mac that was added" >&2; exit ${IDENTITY_CHANGED_STATUS}; fi;`,
  ].join(' ')
}

/**
 * What a script on a saved Mac prints on stderr once it has established that
 * it is running on that Mac. Nothing is written to its stdin before this: a
 * different Mac at the same address is sent no file, transcript or input.
 */
const HOST_READY_MARKER = 'radius-host-ready'

function spawnAt(place: Place, script: string, name: string, args: readonly string[]): ScriptChildHandle {
  if (place === null) {
    return spawn('/bin/sh', ['-c', script, name, ...args], { stdio: ['pipe', 'pipe', 'pipe'] })
  }
  const cloudVmId = place.cloudVmId ?? parseCloudVmTarget(place.target)
  if (cloudVmId && activeCloudHostBridge) {
    return activeCloudHostBridge.spawnCloudScript(cloudVmId, script, name, args)
  }
  const guarded = place.machineId
    ? `${identityGuard(place.machineId)} echo ${HOST_READY_MARKER} >&2; ${script}`
    : script
  const command = hostCommand(place, remoteScriptLine(guarded, name, args))
  return spawn(command.program, command.args, { stdio: ['pipe', 'pipe', 'pipe'] })
}

/**
 * Starts a script at a place and leaves it running, for a caller that talks to
 * it over its pipes. `ready` is when it may be written to: at once for this Mac
 * or an unsaved host; for a saved Mac, when it has reported being that Mac
 * (false if it ended without saying so).
 */
export function startScript(place: Place, script: string, name: string, args: readonly string[]): { child: ScriptChildHandle; ready: Promise<boolean> } {
  const child = spawnAt(place, script, name, args)
  child.stdin?.on('error', () => {})
  return { child, ready: mayWrite(child, place) }
}

/** Why a script at a place did not do its work, as a sentence: `what`, and what it said. */
export function scriptFailure(place: Place, what: string, result: HostRunResult): Error {
  return failureAt(place, what, { ...result, stderr: withoutReadyMarker(result.stderr) })
}

/** Whatever a script said on stderr, without the line that only says it may be written to. */
function withoutReadyMarker(stderr: string): string {
  return stderr.split('\n').filter((line) => line.trim() !== HOST_READY_MARKER).join('\n')
}

/**
 * Resolves true once a process may be written to: at once for this Mac or an
 * unsaved host, and for a saved Mac when it has reported being that Mac.
 * Resolves false if it ends without saying so.
 */
function mayWrite(child: ScriptChildHandle, place: Place): Promise<boolean> {
  if (!place?.machineId) return Promise.resolve(true)
  return new Promise((resolve) => {
    let seen = ''
    const onData = (chunk: string | Buffer): void => {
      seen += String(chunk)
      if (seen.split('\n').some((line) => line.trim() === HOST_READY_MARKER)) {
        child.stderr?.off('data', onData)
        resolve(true)
      }
    }
    child.stderr?.on('data', onData)
    child.once('close', () => resolve(false))
    child.once('error', () => resolve(false))
  })
}

function collect(child: ScriptChildHandle, timeoutMs: number): Promise<HostRunResult> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (status: number | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ status, stdout, stderr: withoutReadyMarker(stderr) })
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
  const done = collect(child, options.timeoutMs ?? 30_000)
  // Input is held back until a saved Mac has shown it is the one that was added.
  void mayWrite(child, place).then((ready) => {
    if (ready) child.stdin?.end(options.input ?? '')
    else child.stdin?.destroy()
  })
  return await done
}

function lastLine(text: string): string {
  return text.trim().split('\n').filter(Boolean).at(-1) ?? ''
}

function failure(what: string, result: HostRunResult): Error {
  return new Error(`${what}: ${lastLine(result.stderr) || `exit ${result.status ?? 'unknown'}`}`)
}

/** The error for a script that found itself on a different Mac than the one that was added. */
function identityChanged(host: RemoteHost): Error {
  return new Error(`A different Mac now answers at ${host.target}. Remove ${host.name} and add it again if that is expected.`)
}

function failureAt(place: Place, what: string, result: HostRunResult): Error {
  return place && result.status === IDENTITY_CHANGED_STATUS ? identityChanged(place) : failure(what, result)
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
  const timeoutMs = options.timeoutMs ?? 120_000
  // The receiving side starts first, and nothing is read or sent until it has
  // shown it is the Mac that was added: a different Mac receives no data at all.
  const sink = spawnAt(to.place, to.script, 'radius-remote', to.args)
  sink.stdin?.on('error', () => {})
  const sinkDone = collect(sink, timeoutMs)
  if (!await mayWrite(sink, to.place)) {
    sink.stdin?.destroy()
    return { from: { status: 0, stdout: '', stderr: '' }, to: await sinkDone }
  }
  const source = spawnAt(from.place, from.script, 'radius-remote', from.args)
  source.stdin?.on('error', () => {})
  source.stdin?.end()
  if (source.stdout && sink.stdin) source.stdout.pipe(sink.stdin)
  // The source's stdout is consumed by the pipe; only its stderr and status are collected.
  const sourceDone = new Promise<HostRunResult>((resolve) => {
    let stderr = ''
    const timer = setTimeout(() => source.kill('SIGKILL'), timeoutMs)
    source.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
    source.on('error', (error) => { stderr += String(error) })
    source.on('close', (status) => {
      clearTimeout(timer)
      resolve({ status, stdout: '', stderr: withoutReadyMarker(stderr) })
    })
  })
  const [fromResult, toResult] = await Promise.all([sourceDone, sinkDone])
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
 * Reports the home folder and architecture, and makes sure an agent's pinned
 * runtime (`$1`, called `$2` in messages) is in Radius's runtime folder,
 * installing it the way Radius does on first use: the pinned download, its
 * checksum, the executable's checksum and its signing team are all verified
 * before anything is moved into place. A runtime that is already there is
 * checked against the same pinned checksum and signing team when `$5` is 1.
 */
const PREPARE_SCRIPT = [
  'set -u;',
  'agent=$1; label=$2; version=$3; team=$4; verify=$5; shift 5;',
  'case "$(uname -s)-$(uname -m)" in',
  '  Darwin-arm64) arch=arm64; url=$1; integrity=$2; file_integrity=$3; relative=$4 ;;',
  '  Darwin-x86_64) arch=x64; url=$5; integrity=$6; file_integrity=$7; relative=$8 ;;',
  '  *) echo "this is not a Mac Radius supports: $(uname -s) $(uname -m)" >&2; exit 64 ;;',
  'esac;',
  'echo "home=$HOME"; echo "arch=$arch";',
  'root="${RADIUS_AGENT_RUNTIME_ROOT:-$HOME/.radius/agent-runtimes}";',
  'parent="$root/$agent/$version"; dir="$parent/darwin-$arch";',
  'sri() { printf "sha512-%s" "$(/usr/bin/openssl dgst -sha512 -binary "$1" | /usr/bin/openssl base64 -A)"; };',
  // The executable is the pinned one: its checksum, and who signed it.
  'pinned_executable() {',
  '  [ "$(sri "$1")" = "$file_integrity" ] || { echo "the $label $version executable does not match its pinned checksum" >&2; return 1; };',
  '  if [ -n "$team" ]; then',
  '    /usr/bin/codesign --verify --strict "$1" >/dev/null 2>&1 || { echo "the $label $version executable is not validly signed" >&2; return 1; };',
  '    /usr/bin/codesign -dv --verbose=4 "$1" 2>&1 | grep -q "^TeamIdentifier=$team\\$" || { echo "the $label $version executable is signed by an unexpected team" >&2; return 1; };',
  '  fi;',
  '};',
  'present() {',
  '  if [ "$verify" = 1 ] && [ -n "$file_integrity" ]; then',
  '    pinned_executable "$dir/$relative" || { echo "the $label $version at $dir is not the pinned release; remove that folder and try again" >&2; exit 68; };',
  '    echo "verified=1";',
  '  fi;',
  '  echo "runtime=present"; exit 0;',
  '};',
  'if [ -x "$dir/$relative" ]; then present; fi;',
  'if [ -z "$url" ]; then echo "Radius has no $label $version download for this Mac" >&2; exit 64; fi;',
  'mkdir -p "$parent" || exit 66;',
  // One install at a time per release: a second Radius waits for the first instead of installing beside it.
  'lock="$parent/.install-darwin-$arch.lock"; tries=0;',
  'until mkdir "$lock" 2>/dev/null; do',
  '  if [ -x "$dir/$relative" ]; then present; fi;',
  '  if [ -n "$(find "$lock" -maxdepth 0 -mmin +30 2>/dev/null)" ]; then rmdir "$lock" 2>/dev/null; continue; fi;',
  '  tries=$((tries + 1));',
  '  if [ "$tries" -gt 150 ]; then echo "another install of $label $version has been running there for too long; remove $lock if none is" >&2; exit 66; fi;',
  '  sleep 2;',
  'done;',
  'work="";',
  'trap \'rm -rf "$work"; rmdir "$lock" 2>/dev/null\' EXIT;',
  // It may have been installed while this waited for the lock.
  'if [ -x "$dir/$relative" ]; then present; fi;',
  'if [ -e "$dir" ]; then echo "an incomplete $label $version is at $dir; remove that folder and try again" >&2; exit 66; fi;',
  'work=$(mktemp -d "$root/.remote-install-XXXXXX") || exit 66;',
  '/usr/bin/curl --fail --location --silent --show-error --retry 2 --proto "=https" --output "$work/runtime.tgz" "$url" || { echo "could not download $label $version" >&2; exit 65; };',
  '[ "$(sri "$work/runtime.tgz")" = "$integrity" ] || { echo "the $label $version download does not match its pinned checksum" >&2; exit 65; };',
  'mkdir "$work/extract" && /usr/bin/tar -xzf "$work/runtime.tgz" -C "$work/extract" --no-same-owner || { echo "could not unpack $label $version" >&2; exit 65; };',
  '[ -f "$work/extract/$relative" ] && [ ! -L "$work/extract/$relative" ] || { echo "the $label $version download has no executable" >&2; exit 65; };',
  'chmod 755 "$work/extract/$relative";',
  'pinned_executable "$work/extract/$relative" || exit 65;',
  'printf \'{\\n  "schemaVersion": 1,\\n  "agentId": "%s",\\n  "version": "%s",\\n  "target": "darwin-%s",\\n  "integrity": "%s",\\n  "source": "%s",\\n  "installedAt": "%s"\\n}\\n\' "$agent" "$version" "$arch" "$integrity" "$url" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$work/extract/.radius-runtime.json";',
  'chmod 600 "$work/extract/.radius-runtime.json";',
  // The lock is held and the folder was just seen absent, so this cannot move into an existing one.
  'mv "$work/extract" "$dir" || { echo "could not put $label $version in place at $dir" >&2; exit 66; };',
  'echo "verified=1"; echo "runtime=installed"',
].join('\n')

export interface PinnedRuntimePlan {
  /** The runtime's folder under Radius's runtime folder, as in the runtime manifest: `claude-code`, `codex`. */
  agentId: string
  /** What messages call it: "Claude Code", "Codex". */
  label: string
  version: string
  /**
   * The executable inside an installed runtime, e.g. `package/claude`. A
   * download names its own, since a runtime may keep it under a folder that
   * differs by architecture; this one is used where there is no download.
   */
  executable: string
  /** Downloads by architecture (`arm64`, `x64`); a missing one cannot be installed there. */
  downloads: Partial<Record<'arm64' | 'x64', AgentRuntimeDownloadPlan>>
}

/** Checks of the same host that are running right now share one result. */
const preparing = new Map<string, Promise<PreparedHost>>()
/**
 * When each host's runtime was last checked against the pinned checksum and
 * signing team. Hashing it costs about a second there, so it is repeated at
 * most this often per host, as the local installer does for its own.
 */
const verifiedAt = new Map<string, number>()
const RUNTIME_VERIFICATION_TTL_MS = 60 * 60 * 1000

/** Forget what is known about hosts (tests). */
export function resetPreparedHosts(): void {
  preparing.clear()
  verifiedAt.clear()
}

/**
 * Makes sure the Mac at `host` is the one that was added and has the pinned
 * runtime, on every call: nothing about a host is assumed from an earlier one
 * except a recent checksum of its runtime.
 */
export async function prepareHost(host: RemoteHost, plan: PinnedRuntimePlan): Promise<PreparedHost> {
  if (!/^[a-z][a-z0-9-]*$/u.test(plan.agentId)) throw new Error(`"${plan.agentId}" is not a runtime name`)
  const key = `${host.target}\0${host.machineId ?? ''}\0${plan.agentId}\0${plan.version}`
  const running = preparing.get(key)
  if (running) return await running
  const attempt = (async (): Promise<PreparedHost> => {
    const arm = plan.downloads.arm64
    const intel = plan.downloads.x64
    const team = arm?.teamIdentifier ?? intel?.teamIdentifier ?? ''
    const verify = Date.now() - (verifiedAt.get(key) ?? 0) > RUNTIME_VERIFICATION_TTL_MS
    const result = await runScript(host, PREPARE_SCRIPT, [
      plan.agentId, plan.label, plan.version, team, verify ? '1' : '0',
      arm?.url ?? '', arm?.integrity ?? '', arm?.executableIntegrity ?? '', arm?.executablePath ?? plan.executable,
      intel?.url ?? '', intel?.integrity ?? '', intel?.executableIntegrity ?? '', intel?.executablePath ?? plan.executable,
    ], { timeoutMs: 15 * 60_000 })
    const value = (name: string): string => new RegExp(`^${name}=(.*)$`, 'mu').exec(result.stdout)?.[1]?.trim() ?? ''
    if (result.status !== 0 || !value('home') || !value('runtime')) {
      throw failureAt(host, `Could not get ${host.name} ready for ${plan.label} ${plan.version}`, result)
    }
    if (value('verified') === '1') verifiedAt.set(key, Date.now())
    return { home: value('home'), arch: value('arch'), installed: value('runtime') === 'installed' }
  })()
  preparing.set(key, attempt)
  try {
    return await attempt
  } finally {
    preparing.delete(key)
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
  if (result.from.status !== 0) throw failureAt(from.place, 'Could not read the conversation where it was running', result.from)
  if (result.to.status !== 0) throw failureAt(to.place, 'Could not write the conversation where it will run', result.to)
}

/** `$1` file: its size in bytes. */
const FILE_SIZE = '[ -f "$1" ] && wc -c < "$1"'

/** `$1` file: its bytes. */
const EXPORT_FILE = 'exec cat -- "$1"'

/**
 * `$1` file, `$2` its size: written beside its final place first and moved
 * there only when all of it arrived, so a copy cut short leaves what was there.
 */
const IMPORT_FILE = [
  'dir=$(dirname "$1"); mkdir -p "$dir" || exit 1;',
  'tmp=$(mktemp "$dir/.radius-copy-XXXXXX") || exit 1;',
  'cat > "$tmp" && [ "$(wc -c < "$tmp" | tr -d " ")" = "$2" ] && mv -f "$tmp" "$1" && exit 0;',
  'rm -f "$tmp"; echo "the copy was cut short" >&2; exit 1',
].join(' ')

/**
 * Copy one file from a place to a place, whole or not at all. The file at the
 * destination is replaced; the source is left as it is.
 */
export async function copyFile(
  from: { place: Place; path: string },
  to: { place: Place; path: string },
  what = 'the file',
): Promise<void> {
  const sized = await runScript(from.place, FILE_SIZE, [from.path])
  const size = sized.stdout.trim()
  if (sized.status !== 0 || !/^\d+$/u.test(size)) throw failureAt(from.place, `Could not read ${what} where it was`, sized)
  const result = await pipeScripts(
    { place: from.place, script: EXPORT_FILE, args: [from.path] },
    { place: to.place, script: IMPORT_FILE, args: [to.path, size] },
  )
  if (result.from.status !== 0) throw failureAt(from.place, `Could not read ${what} where it was`, result.from)
  if (result.to.status !== 0) throw failureAt(to.place, `Could not write ${what} where it goes`, result.to)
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
  if (result.from.status !== 0) throw failureAt(from.place, `Could not read ${from.folder}`, result.from)
  if (result.to.status !== 0) throw failureAt(to.place, `Could not write ${to.folder}`, result.to)
}

/** Whether a folder exists at a place. */
export async function folderExists(place: Place, folder: string): Promise<boolean> {
  const result = await runScript(place, '[ -d "$1" ]', [folder], { timeoutMs: 20_000 })
  return result.status === 0
}

/** The most folders listed from one folder: enough to choose from, and a bound on what is read. */
export const FOLDERS_IN_LIMIT = 1_000
/** The most entries of a folder that are looked at for folders: a folder of a million files is not walked to its end. */
export const FOLDERS_IN_EXAMINED_LIMIT = 20_000

/**
 * `$1` a folder, `~` or `~/…` for one in the home folder, nothing for the home
 * folder itself; `$2` the most folders to print, `$3` the most entries to look
 * at. Prints a marker, the folder as it is really named (links followed), then
 * the folders in it, hidden ones left out, each followed by a NUL: a name may
 * hold anything else, a line break or the marker's own text included. Exits 3
 * when it is not a folder that can be opened.
 *
 * What a login prints comes before the first NUL, so the first field that is
 * the marker is ours, whatever a folder after it is called.
 */
const FOLDERS_IN_MARKER = 'radius-folders-in'
const FOLDERS_IN_SCRIPT = [
  'dir=${1:-$HOME};',
  'case "$dir" in "~") dir=$HOME ;; "~/"*) dir=$HOME/${dir#"~/"} ;; esac;',
  'cd -P -- "$dir" 2>/dev/null || exit 3;',
  `printf "\\0%s\\0%s\\0" ${FOLDERS_IN_MARKER} "$PWD";`,
  'listed=0; examined=0;',
  'for entry in *; do',
  '  examined=$((examined + 1)); [ "$examined" -gt "$3" ] && break;',
  '  [ -d "$entry" ] || continue;',
  '  printf "%s\\0" "$entry";',
  '  listed=$((listed + 1)); [ "$listed" -ge "$2" ] && break;',
  'done;',
  'exit 0',
].join(' ')

/**
 * The folders in a folder at a place, with the folder as it is really named
 * there. Null when it is not a folder that can be opened. A folder with more
 * than `FOLDERS_IN_LIMIT` folders in it is answered with that many: the rest
 * are reached by their path.
 */
export async function foldersIn(place: Place, folder: string): Promise<{ folder: string; names: string[] } | null> {
  const result = await runScript(place, FOLDERS_IN_SCRIPT, [folder, String(FOLDERS_IN_LIMIT), String(FOLDERS_IN_EXAMINED_LIMIT)], { timeoutMs: 20_000 })
  if (result.status === 3) return null
  const fields = result.stdout.split('\0')
  const marker = fields.indexOf(FOLDERS_IN_MARKER)
  const first = marker < 0 ? '' : fields[marker + 1] ?? ''
  if (result.status !== 0 || !first.startsWith('/')) throw failureAt(place, `Could not read the folders${place ? ` on ${place.name}` : ''}`, result)
  return {
    folder: first,
    names: fields.slice(marker + 2)
      .filter((name) => name !== '')
      .slice(0, FOLDERS_IN_LIMIT)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })),
  }
}

/**
 * `$1` a path, `$2` the home folder: prints the closest folder at or above the
 * path that exists (the home folder when that would be `/` or `/Users`), then
 * the folders inside it, one per line.
 */
const FOLDERS_NEAR_SCRIPT = [
  'dir=$1;',
  'while [ "$dir" != / ] && [ ! -d "$dir" ]; do dir=$(dirname "$dir"); done;',
  'case "$dir" in /|/Users) dir=$2 ;; esac;',
  'printf "%s\\n" "$dir";',
  'cd "$dir" 2>/dev/null || exit 0;',
  'ls -1p 2>/dev/null | sed -n \'s,/$,,p\' | head -n "$3"',
].join(' ')

const FOLDERS_NEAR_LIMIT = 40

/**
 * What is around a path that is not a folder: the closest folder that does
 * exist, and the names of the folders in it (hidden ones left out, at most
 * 40). Null when the place could not be asked.
 */
export async function foldersNear(place: Place, folder: string, home: string): Promise<{ folder: string; names: string[] } | null> {
  const result = await runScript(place, FOLDERS_NEAR_SCRIPT, [folder, home, String(FOLDERS_NEAR_LIMIT)], { timeoutMs: 20_000 })
  if (result.status !== 0) return null
  const [nearest, ...names] = result.stdout.split('\n').map((line) => line.trim()).filter(Boolean)
  return nearest ? { folder: nearest, names } : null
}

/** `$1` Claude's config folder ('' = ~/.claude), `$2` session id, then folders: prints every `<folder>/<name>` the transcript mentions. */
const ATTACHMENTS_IN_TRANSCRIPT = [
  'home=${1:-$HOME/.claude}; id=$2; shift 2;',
  'newest=$(ls -t "$home"/projects/*/"$id".jsonl 2>/dev/null | head -1);',
  '[ -n "$newest" ] || exit 0;',
  'for root in "$@"; do grep -oF -e "$root/" "$newest" >/dev/null 2>&1 || continue;',
  // Fixed-string search for the folder, then the name that follows it on each match.
  '  LC_ALL=C awk -v root="$root/" \'{ line=$0; while ((i = index(line, root)) > 0) { rest = substr(line, i + length(root)); if (match(rest, /^[A-Za-z0-9][A-Za-z0-9._-]*/)) print substr(rest, 1, RLENGTH); line = rest } }\' "$newest";',
  'done | sort -u',
].join(' ')

const ATTACHMENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u

/** A folder name that is safe to join onto an attachment root: one plain path segment. */
export function isAttachmentFolderName(name: string): boolean {
  return ATTACHMENT_NAME.test(name) && name !== '.' && name !== '..'
}

/**
 * The attachment folders a session's transcript refers to, by name, looking
 * for any of the given attachment roots (the one on this Mac, and the copies
 * on other Macs earlier turns ran on).
 */
export async function attachmentNamesInTranscript(
  sessionId: string,
  at: ClaudePlace,
  roots: readonly string[],
): Promise<string[]> {
  if (!SESSION_ID.test(sessionId)) throw new Error(`"${sessionId}" is not a Claude session id`)
  if (roots.length === 0) return []
  const result = await runScript(at.place, ATTACHMENTS_IN_TRANSCRIPT, [at.claudeHome ?? '', sessionId, ...roots], { timeoutMs: 60_000 })
  if (result.status !== 0) throw failureAt(at.place, 'Could not read the conversation where it was running', result)
  return result.stdout.split('\n').map((line) => line.trim()).filter(isAttachmentFolderName)
}

