import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { promisify } from 'node:util'
import type { Options } from '@anthropic-ai/claude-agent-sdk'

import {
  resolveAgentRuntimeDownloadPlan,
  type AgentRuntimeDownloadPlan,
} from '@main/lib/agent-runtime/binary-installer.ts'
import { attachmentScratchRoot } from '@main/lib/chat/file-attachment-processing.ts'

import { pinnedClaudeCodeRuntime } from './binary.ts'
import { REMOTE_AUTH_MISSING_MESSAGE, resolveRemoteClaudeAuth, type RemoteClaudeAuth } from './remote-auth.ts'
import {
  claudeProjectFolder,
  copyTranscript,
  findRemoteHost,
  folderExists,
  hostCommand,
  listRemoteHosts,
  mirrorFolder,
  prepareHost,
  type ClaudePlace,
  type PinnedRuntimePlan,
  type PreparedHost,
  type RemoteHost,
} from './remote-host.ts'
import { remotePathFor, type ClaudeCodeRemoteSpawnConfig } from './remote-spawn.ts'

const execFileAsync = promisify(execFile)

/**
 * Where a Claude Code session currently runs when that is not this Mac. This
 * is the harness's own bookkeeping, like the session id it resumes with: the
 * chat and its project know nothing about machines.
 */
export interface SessionLocation {
  /** A name from `listRemoteHosts()`. */
  host: string
  /** The working directory on that Mac. */
  cwd: string
}

export function sameLocation(a: SessionLocation | null, b: SessionLocation | null): boolean {
  return (a === null && b === null) || (a !== null && b !== null && a.host === b.host && a.cwd === b.cwd)
}

export function describeLocation(location: SessionLocation | null, localCwd: string): string {
  return location ? `${location.host}:${location.cwd}` : `this Mac:${localCwd}`
}

/** What a running remote session needs again after it started: for per-turn copies and for moving on. */
export interface RemoteSessionState {
  host: RemoteHost
  location: SessionLocation
  /** Local folders that exist on the other Mac, and where. */
  folders: Array<{ local: string; remote: string }>
  /** The Claude memory folder for this project here, and its copy there. */
  memory: { local: string; remote: string }
}

/** Everything that touches the network or the keychain, replaceable in tests. */
export interface RemoteSessionDependencies {
  env?: NodeJS.ProcessEnv
  listHosts?: () => RemoteHost[]
  prepareHost?: (host: RemoteHost, plan: PinnedRuntimePlan) => Promise<PreparedHost>
  resolveAuth?: (sessionEnv: NodeJS.ProcessEnv) => Promise<RemoteClaudeAuth | null>
  mirrorFolder?: typeof mirrorFolder
  copyTranscript?: typeof copyTranscript
  folderExists?: typeof folderExists
  pinnedPlan?: () => PinnedRuntimePlan
  connectionFor?: (host: RemoteHost) => { program: string; args: string[] }
  attachmentRoot?: () => string
  memoryRoot?: (cwd: string) => Promise<string>
}

function defaultPinnedPlan(): PinnedRuntimePlan {
  const pinned = pinnedClaudeCodeRuntime()
  const downloads: PinnedRuntimePlan['downloads'] = {}
  for (const arch of ['arm64', 'x64'] as const) {
    try {
      const plan: AgentRuntimeDownloadPlan = resolveAgentRuntimeDownloadPlan({ agentId: 'claude-code', platform: 'darwin', arch })
      downloads[arch] = plan
    } catch {
      // No pinned download for that architecture: a Mac of that kind needs Radius installed.
    }
  }
  return { version: pinned.version, executable: pinned.executable, downloads }
}

/**
 * The folder Claude Code keys a project's memory by: the repository's main
 * folder (shared by its worktrees), or the working directory outside git.
 */
async function projectRootForMemory(cwd: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { timeout: 5_000 })
    const common = stdout.trim()
    if (common && path.basename(common) === '.git') return path.dirname(common)
  } catch {
    // Not a repository.
  }
  return cwd
}

function shortHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 10)
}

export class ClaudeCodeRemoteSessions {
  constructor(private readonly deps: RemoteSessionDependencies = {}) {}

  hosts(): RemoteHost[] {
    return this.deps.listHosts ? this.deps.listHosts() : listRemoteHosts(this.deps.env)
  }

  private host(name: string): RemoteHost {
    const host = this.deps.listHosts
      ? this.deps.listHosts().find((entry) => entry.name === name) ?? null
      : findRemoteHost(name, this.deps.env)
    if (!host) {
      const known = this.hosts().map((entry) => entry.name)
      throw new Error(known.length > 0
        ? `"${name}" is not one of this Mac's other Macs (${known.join(', ')}).`
        : `"${name}" is not one of this Mac's other Macs. Add one with: radius machine add <ssh-target>`)
    }
    return host
  }

  private async prepare(host: RemoteHost): Promise<{ prepared: PreparedHost; plan: PinnedRuntimePlan }> {
    const plan = (this.deps.pinnedPlan ?? defaultPinnedPlan)()
    return { prepared: await (this.deps.prepareHost ?? prepareHost)(host, plan), plan }
  }

  private async auth(sessionEnv: NodeJS.ProcessEnv): Promise<RemoteClaudeAuth> {
    const auth = await (this.deps.resolveAuth ?? ((env) => resolveRemoteClaudeAuth(env, this.deps.env)))(sessionEnv)
    if (!auth) throw new Error(REMOTE_AUTH_MISSING_MESSAGE)
    return auth
  }

  /**
   * Whether a session could run at `to`, as a sentence for the model when it
   * could not. Checks reachability, the folder, the pinned runtime (installing
   * it when missing) and sign-in, so a move fails before anything is stopped.
   */
  async checkDestination(to: SessionLocation, sessionEnv: NodeJS.ProcessEnv): Promise<string | null> {
    try {
      if (!to.cwd.startsWith('/')) return `"${to.cwd}" is not an absolute path.`
      const host = this.host(to.host)
      await this.prepare(host)
      if (!await (this.deps.folderExists ?? folderExists)(host, to.cwd)) {
        return `There is no folder ${to.cwd} on ${to.host}.`
      }
      await this.auth(sessionEnv)
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }

  /** Get the other Mac ready and describe how to start the session's process there. */
  async prepareSpawn(args: {
    location: SessionLocation
    localCwd: string
    sessionEnv: NodeJS.ProcessEnv
    claudeHome: string
    options: Pick<Options, 'plugins'>
  }): Promise<{ remote: ClaudeCodeRemoteSpawnConfig; state: RemoteSessionState }> {
    const host = this.host(args.location.host)
    const [{ prepared, plan }, auth] = await Promise.all([this.prepare(host), this.auth(args.sessionEnv)])
    const base = `${prepared.home}/.radius/remote-claude`
    const mirror = this.deps.mirrorFolder ?? mirrorFolder

    const folders: Array<{ local: string; remote: string }> = [
      // Attachments are copied turn by turn; the mapping is fixed for the session.
      { local: (this.deps.attachmentRoot ?? attachmentScratchRoot)(), remote: `${base}/attachments` },
    ]
    // Skills live in folders on this Mac: copy each one over so the process can load it.
    const pluginFolders = [...new Set((args.options.plugins ?? []).map((plugin) => plugin.path).filter(Boolean))]
    await Promise.all(pluginFolders.map(async (local) => {
      const remote = `${base}/plugins/${path.basename(local).replace(/[^A-Za-z0-9._-]/gu, '-')}-${shortHash(local)}`
      await mirror({ place: null, folder: local }, { place: host, folder: remote })
      folders.push({ local, remote })
    }))

    // Memory follows the session: the other Mac works on a copy of this project's memory folder.
    const memoryProject = claudeProjectFolder(await (this.deps.memoryRoot ?? projectRootForMemory)(args.localCwd))
    const memory = {
      local: path.join(args.claudeHome, 'projects', memoryProject, 'memory'),
      remote: `${base}/memory/${memoryProject}`,
    }
    await mirror({ place: null, folder: memory.local }, { place: host, folder: memory.remote })

    const connection = this.deps.connectionFor
      ? this.deps.connectionFor(host)
      : (() => {
          const command = hostCommand(host, '')
          return { program: command.program, args: command.args.slice(0, -1) }
        })()
    return {
      remote: {
        target: host.target,
        connection,
        cwd: args.location.cwd,
        pinned: { version: plan.version, executable: plan.executable },
        env: auth.env,
        folders,
        settings: { autoMemoryDirectory: memory.remote },
      },
      state: { host, location: args.location, folders, memory },
    }
  }

  /**
   * A turn's text as the other Mac should read it: attachment folders it names
   * are copied over and their paths rewritten.
   */
  async prepareTurnText(text: string, state: RemoteSessionState): Promise<string> {
    const root = (this.deps.attachmentRoot ?? attachmentScratchRoot)()
    if (!text.includes(root)) return text
    const remoteRoot = remotePathFor(root, state.folders)
    if (!remoteRoot) return text
    // Each attachment has its own folder directly under the root.
    const pattern = new RegExp(`${root.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}/([^/\\s"'<>]+)`, 'gu')
    const names = new Set<string>()
    for (const match of text.matchAll(pattern)) if (match[1]) names.add(match[1])
    const mirror = this.deps.mirrorFolder ?? mirrorFolder
    await Promise.all([...names].map((name) => mirror(
      { place: null, folder: path.join(root, name) },
      { place: state.host, folder: `${remoteRoot}/${name}` },
    )))
    return text.split(root).join(remoteRoot)
  }

  /** Bring memory written on the other Mac back here. A file that is newer here is kept. */
  async pullMemory(state: RemoteSessionState): Promise<void> {
    await (this.deps.mirrorFolder ?? mirrorFolder)(
      { place: state.host, folder: state.memory.remote },
      { place: null, folder: state.memory.local },
    )
  }

  /** Copy the session's transcript to where it will be resumed. */
  async moveTranscript(args: {
    sessionId: string
    from: SessionLocation | null
    to: SessionLocation | null
    localCwd: string
    claudeHome: string
  }): Promise<void> {
    const placeOf = (location: SessionLocation | null): ClaudePlace => (location
      ? { place: this.host(location.host), cwd: location.cwd }
      : { place: null, claudeHome: args.claudeHome, cwd: args.localCwd })
    await (this.deps.copyTranscript ?? copyTranscript)(args.sessionId, placeOf(args.from), placeOf(args.to))
  }
}
