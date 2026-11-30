import { CLOUD_MAC_AUTO_NAME, NEW_CLOUD_MAC_NAME, isCloudVmTarget, type RemoteHost } from './host.ts'

/** The tool an agent moves its own session between Macs with, whatever harness offers it. */
export const SWITCH_WORKSPACE_TOOL = 'switch_workspace'
/** The in-process MCP server Claude Code gets the tool from; the model sees `mcp__radius_workspace__switch_workspace`. */
export const CLAUDE_CODE_WORKSPACE_MCP_SERVER = 'radius_workspace'
export const CLAUDE_CODE_SWITCH_WORKSPACE_TOOL_NAME = `mcp__${CLAUDE_CODE_WORKSPACE_MCP_SERVER}__${SWITCH_WORKSPACE_TOOL}`

/** The name for the Mac Radius runs on, as the model writes it. */
export const LOCAL_MACHINE_NAME = 'local'

/** Where a session runs now, for the tool's description: null is the Mac Radius runs on; undefined leaves it unsaid. */
export interface WorkspaceLocation {
  host: string
  cwd: string
}

export interface SwitchWorkspaceDescriptionOptions {
  /** True when Radius Cloud Macs are enabled and can be spun up on demand. */
  cloudMacsEnabled?: boolean
}

/** What the model is told the tool does, which Macs there are, and where the session is now. */
export function switchWorkspaceDescription(
  hosts: readonly RemoteHost[],
  current?: WorkspaceLocation | null,
  options?: SwitchWorkspaceDescriptionOptions,
): string {
  const describe = (host: RemoteHost): string => {
    const isCloud = Boolean(host.cloudVmId || isCloudVmTarget(host.target))
    const facts = [
      isCloud ? 'Cloud Mac' : null,
      host.cloudVmState && host.cloudVmState !== 'running'
        ? (host.cloudVmState === 'stopped' ? 'stopped, wakes on move' : host.cloudVmState)
        : null,
      host.user ? `account ${host.user}` : null,
      host.hostname && host.hostname !== host.name ? `at ${host.hostname}` : null,
    ].filter(Boolean)
    return facts.length > 0 ? `"${host.name}" (${facts.join(', ')})` : `"${host.name}"`
  }
  const added = hosts.filter((host) => !host.fromSshConfig)
  const fromSshConfig = hosts.filter((host) => host.fromSshConfig)
  const hasCloudMac = added.some((host) => Boolean(host.cloudVmId || isCloudVmTarget(host.target)))
  const machines = [
    `"${LOCAL_MACHINE_NAME}" (the Mac Radius runs on)`,
    ...added.map(describe),
    ...(options?.cloudMacsEnabled && !hasCloudMac
      ? [`"${CLOUD_MAC_AUTO_NAME}" (Cloud Mac, spins up a new Cloud Mac on demand)`]
      : []),
  ]
  return [
    'Move this session to a folder on another of the user\'s Macs, or back to the Mac Radius runs on.',
    'After the move your file and shell tools run on that Mac, in that folder; browser tools keep using the browser on the Mac Radius runs on.',
    'Use it when the work lives on another Mac. Files are not copied between Macs: the folder must already exist there.',
    'Each Mac has its own account and folders, so a path from one Mac is usually wrong on another.',
    'When the person names no folder, leave `path` out: the session starts in that Mac\'s home folder, and you can look for the project from there.',
    `Machines: ${machines.join(', ')}.`,
    ...(options?.cloudMacsEnabled && hasCloudMac
      ? [`Pass "${NEW_CLOUD_MAC_NAME}" to spin up a fresh Cloud Mac on demand.`]
      : []),
    ...(fromSshConfig.length > 0
      ? [`Also in the person's ssh config, not added yet (the first move adds one; it needs ssh key login, nothing installed there): ${fromSshConfig.map(describe).join(', ')}. Several aliases can reach the same Mac; prefer an added one.`]
      : []),
    // Left out where the description cannot follow the session (a harness that fixes a thread's tools when it is made).
    ...(current === undefined ? [] : [`This session is now on: ${current ? `${current.host}, in ${current.cwd}` : LOCAL_MACHINE_NAME}.`]),
    'After the tool reports that the move is scheduled, end your reply without calling more tools: the session restarts there with the whole conversation and continues by itself.',
  ].join(' ')
}

/**
 * What every Radius agent session is told about other Macs, in its system
 * prompt beside the browser guidance. It names no Macs (the prompt is fixed
 * for the life of a session; the tool's own description lists them), so it is
 * the same text whether or not the setting is on. `toolName` is the tool as
 * that harness exposes it.
 */
export function otherMacsInstruction(toolName: string): string {
  return [
    `Radius can run this session on the user's other Macs (a Mac mini, a Mac Studio, a Mac in the cloud, any Mac in their ssh config) with the ${toolName} tool.`,
    'When the person asks for anything on another Mac (open a project or a worktree there, run commands or tests there, read or change files there), call that tool first, before any other tool.',
    'Do not reach the other Mac yourself with ssh, scp, rsync, `radius --on` or `radius machine`: after the move your file and shell tools run on that Mac directly, in the same conversation.',
    'The tool\'s description lists the Macs. When the person names one loosely ("my Studio", "the mini"), pick the listed Mac that matches; ask only when two could match.',
    `If the ${toolName} tool is not offered in this session, working on other Macs is turned off: say they can turn it on in Radius Settings, AI, Other Macs.`,
  ].join(' ')
}

export const SWITCH_WORKSPACE_MACHINE_DESCRIPTION =`One of the machine names, or "${LOCAL_MACHINE_NAME}".`
export const SWITCH_WORKSPACE_PATH_DESCRIPTION
  = `Folder on that machine: an absolute path, or "~/…" for a folder in its home. Leave out to start in the home folder. Ignored for "${LOCAL_MACHINE_NAME}", which returns to the chat's own folder.`

/** What the tool answers once a move has been checked and will happen when the reply ends. */
export function moveScheduledMessage(destination: string): string {
  return `The move to ${destination} is scheduled. End your reply now with one short sentence saying you are moving, and call no more tools first: they still run where you are until the reply ends. The session continues there by itself.`
}

export const OTHER_MACS_OFF_MESSAGE
  = 'Working on other Macs is turned off. Tell the person they can turn it on in Radius Settings, AI, Other Macs.'
