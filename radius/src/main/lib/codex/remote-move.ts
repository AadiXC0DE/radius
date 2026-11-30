import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'smol-toml'

import type { ToolDefinition } from '@main/lib/browser-use/types.ts'
import { expandRadiusBrowserHomePath } from '@main/lib/persistence/radius-browser-state.ts'
import { askedFolderProblem, resolveFolderOnHost, type FolderLookups, type MoveDestination } from '@main/lib/remote-macs/destination.ts'
import {
  addHostForMoves,
  copyFile,
  ensureCloudHostForMove,
  findRemoteHost,
  isCloudMacsAvailable,
  isCloudVmTarget,
  parseCloudMacAlias,
  prepareHost,
  type EnsureCloudHostOptions,
  type RemoteHost,
} from '@main/lib/remote-macs/host.ts'
import {
  LOCAL_MACHINE_NAME,
  OTHER_MACS_OFF_MESSAGE,
  SWITCH_WORKSPACE_MACHINE_DESCRIPTION,
  SWITCH_WORKSPACE_PATH_DESCRIPTION,
  SWITCH_WORKSPACE_TOOL,
  moveScheduledMessage,
  switchWorkspaceDescription,
} from '@main/lib/remote-macs/workspace-tool.ts'

import { codexRemoteSignInProblem, type CodexRemoteSignInSource } from './native-config.ts'
import { CODEX_REMOTE_AUTH_MISSING_MESSAGE, lendCodexSignIn } from './remote-auth.ts'
import { codexPinnedRuntimePlan } from './remote-runtime.ts'
import { CODEX_REMOTE_HOME } from './remote-spawn.ts'
import type { CodexThreadLocation } from './thread-map.ts'

/**
 * A Codex conversation moving itself between the person's Macs. The model asks
 * with a tool; the destination is checked at once, and the move happens when
 * its turn ends: the thread's history file is copied to where it goes, and the
 * next process is started there and resumes from it.
 */

/**
 * Whether agents may work on the person's other Macs: the switch in Settings,
 * AI, Other Macs, with `RADIUS_CLAUDE_REMOTE_WORKSPACES` winning when set
 * (`1` on, `0` off). The Codex runner is a process of its own and reads the
 * setting where Radius keeps it.
 */
export function otherMacsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const override = env.RADIUS_CLAUDE_REMOTE_WORKSPACES
  if (override === '1') return true
  if (override === '0') return false
  try {
    // The same folder Settings writes to, `~` and all.
    const configured = env.RADIUS_HOME?.trim()
    const radiusHome = configured ? expandRadiusBrowserHomePath(configured) : join(homedir(), '.radius')
    const config = parse(readFileSync(join(radiusHome, 'config.toml'), 'utf8')) as { preferences?: Record<string, unknown> }
    return config.preferences?.claude_code_other_macs === true
  } catch {
    // No config file, or one that cannot be read: the switch has never been turned on.
    return false
  }
}

/** A place a thread can be: another Mac and a folder there, or this Mac (null). */
export type CodexPlace = { host: string; cwd: string } | null

export function describeCodexPlace(place: CodexPlace, localCwd: string): string {
  return place ? `${place.host}:${place.cwd}` : `this Mac:${localCwd}`
}

export interface ResolveCodexMoveDependencies extends FolderLookups {
  env?: NodeJS.ProcessEnv
  findHost?: (name: string) => RemoteHost | null
  /** Adds a host from the ssh config before the first move there. */
  addHost?: (host: RemoteHost) => Promise<RemoteHost>
  /** Whether Radius Cloud Macs are enabled and can be spun up on demand. */
  cloudMacsEnabled?: () => boolean
  /** Ensures a Cloud Mac exists, is awake, and is ready to accept commands. */
  ensureCloudHost?: (options?: EnsureCloudHostOptions) => Promise<RemoteHost>
  prepareHost?: typeof prepareHost
  pinnedPlan?: typeof codexPinnedRuntimePlan
  /** Whether a sign-in for other Macs exists. */
  signedIn?: () => Promise<boolean>
}

export type ResolvedCodexMove =
  /** `home` is the other Mac's home folder, for placing the history file there. */
  | { ok: true; to: { host: string; cwd: string }; home: string }
  | { ok: true; to: null }
  | { ok: false; message: string }

/**
 * Whether the thread could continue where the model asked, as a sentence for
 * the model when it could not. Everything is checked before anything is
 * stopped: the switch, a sign-in that can travel, the Mac and its runtime
 * (installed now if missing), and the folder.
 */
export async function resolveCodexMove(
  asked: MoveDestination | null,
  current: CodexPlace,
  context: { localCwd: string; signIn: CodexRemoteSignInSource },
  dependencies: ResolveCodexMoveDependencies = {},
): Promise<ResolvedCodexMove> {
  const refused = (message: string): ResolvedCodexMove => ({ ok: false, message })
  const alreadyThere = (place: CodexPlace): ResolvedCodexMove => refused(`This session is already on ${describeCodexPlace(place, context.localCwd)}.`)
  if (!asked) return current ? { ok: true, to: null } : alreadyThere(null)
  try {
    // Coming home stays possible when the switch is off; going anywhere else does not.
    if (!otherMacsEnabled(dependencies.env)) return refused(OTHER_MACS_OFF_MESSAGE)
    const cloudEnabled = dependencies.cloudMacsEnabled
      ? dependencies.cloudMacsEnabled()
      : (Boolean(dependencies.ensureCloudHost) || isCloudMacsAvailable())
    const ensureCloud = dependencies.ensureCloudHost ?? (isCloudMacsAvailable() ? ensureCloudHostForMove : null)
    const alias = parseCloudMacAlias(asked.host)
    const found = alias?.createNew
      ? null
      : (dependencies.findHost ?? ((name: string) => findRemoteHost(name, process.env, { sshConfig: true })))(asked.host)
    const isCloudTarget = Boolean(
      (found && (found.cloudVmId || isCloudVmTarget(found.target)))
      || (alias && cloudEnabled),
    )
    if (!isCloudTarget) {
      const signInProblem = codexRemoteSignInProblem(context.signIn)
      if (signInProblem) return refused(signInProblem)
    }
    if (!asked.cwd && current?.host === asked.host) return alreadyThere(current)
    const problem = askedFolderProblem(asked)
    if (problem) return refused(problem)

    let host: RemoteHost
    if (alias?.createNew) {
      if (!cloudEnabled || !ensureCloud) {
        return refused('Cloud Macs are not enabled. Enable Cloud Macs in Radius Settings to spin one up on demand.')
      }
      host = await ensureCloud({ createNew: true })
    } else if (found) {
      if (found.cloudVmId && cloudEnabled && ensureCloud) {
        host = await ensureCloud({ vmId: found.cloudVmId })
      } else {
        // A host from the ssh config is added on its first move there.
        host = await (dependencies.addHost ?? addHostForMoves)(found)
      }
    } else if (alias && cloudEnabled && ensureCloud) {
      host = await ensureCloud({ createNew: false })
    } else {
      return refused(`"${asked.host}" is not one of this Mac's other Macs. Add one with: radius machine add <ssh-target>`)
    }

    const prepared = await (dependencies.prepareHost ?? prepareHost)(host, (dependencies.pinnedPlan ?? codexPinnedRuntimePlan)().plan)
    const folder = await resolveFolderOnHost(host, asked, prepared.home, dependencies)
    if (!folder.ok) return refused(folder.message)
    if (current?.host === host.name && current.cwd === folder.cwd) return alreadyThere(current)
    if (!host.cloudVmId && !isCloudVmTarget(host.target)) {
      const signedIn = await (dependencies.signedIn ?? (async () => (await lendCodexSignIn({ env: dependencies.env })) !== null))()
      if (!signedIn) return refused(CODEX_REMOTE_AUTH_MISSING_MESSAGE)
    }
    return { ok: true, to: { host: host.name, cwd: folder.cwd }, home: prepared.home.replace(/\/+$/u, '') || '/' }
  } catch (error) {
    return refused(error instanceof Error ? error.message : String(error))
  }
}

/**
 * The tool Codex moves its own session with. Codex keeps a thread's tools as
 * they were when the thread was made, so the description names the Macs but
 * not where the session is now: the note on arrival says that.
 */
export function createCodexWorkspaceTool(args: {
  hosts: readonly RemoteHost[]
  cloudMacsEnabled?: boolean
  requestMove: (to: MoveDestination | null, toolCallId: string) => Promise<{ ok: boolean; message: string }>
}): ToolDefinition {
  return {
    name: SWITCH_WORKSPACE_TOOL,
    label: 'Move session',
    description: switchWorkspaceDescription(args.hosts, undefined, { cloudMacsEnabled: args.cloudMacsEnabled }),
    parameters: {
      type: 'object',
      properties: {
        machine: { type: 'string', description: SWITCH_WORKSPACE_MACHINE_DESCRIPTION },
        path: { type: 'string', description: SWITCH_WORKSPACE_PATH_DESCRIPTION },
      },
      required: ['machine'],
      additionalProperties: false,
    },
    prepareArguments: (input) => {
      const record = input && typeof input === 'object' ? input as Record<string, unknown> : {}
      return {
        machine: typeof record.machine === 'string' ? record.machine.trim() : '',
        path: typeof record.path === 'string' ? record.path.trim() : '',
      }
    },
    execute: async (toolCallId, params) => {
      const machine = String(params.machine ?? '')
      const folder = String(params.path ?? '')
      const result = !machine
        ? { ok: false, message: 'Name the machine to move to.' }
        : await args.requestMove(machine === LOCAL_MACHINE_NAME ? null : { host: machine, cwd: folder || null }, toolCallId)
      return { content: [{ type: 'text', text: result.message }], isError: !result.ok }
    },
  }
}

export { moveScheduledMessage }

/**
 * Where a thread's history file goes on another Mac: the same place under
 * Radius's Codex home there as it has under the Codex home it comes from, so
 * Codex finds it by date the way it finds its own.
 */
export function rolloutPathOnHost(hostHome: string, rolloutPath: string): string {
  const marker = '/sessions/'
  const at = rolloutPath.lastIndexOf(marker)
  const relative = at >= 0 ? rolloutPath.slice(at + 1) : `sessions/${rolloutPath.slice(rolloutPath.lastIndexOf('/') + 1)}`
  return `${hostHome}/${CODEX_REMOTE_HOME}/${relative}`
}

/** Copy a thread's history file to where the thread will be resumed. The source is left as it is. */
export async function carryCodexThread(
  from: { place: RemoteHost | null; rolloutPath: string },
  to: { place: RemoteHost | null; rolloutPath: string },
  copy: typeof copyFile = copyFile,
): Promise<void> {
  await copy({ place: from.place, path: from.rolloutPath }, { place: to.place, path: to.rolloutPath }, 'the conversation')
}

/** The location row for a thread that has arrived on another Mac. */
export function arrivedLocation(
  to: { host: string; cwd: string },
  rolloutPath: string,
  homeRolloutPath: string | null,
): CodexThreadLocation {
  return { host: to.host, cwd: to.cwd, rolloutPath, homeRolloutPath }
}
