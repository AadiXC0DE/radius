import type { RemoteHost } from './host.ts'

/** The tool an agent moves its own session between Macs with, whatever harness offers it. */
export const SWITCH_WORKSPACE_TOOL = 'switch_workspace'
/** The name for the Mac Radius runs on, as the model writes it. */
export const LOCAL_MACHINE_NAME = 'local'

/** Where a session runs now, for the tool's description: null is the Mac Radius runs on; undefined leaves it unsaid. */
export interface WorkspaceLocation {
  host: string
  cwd: string
}

/** What the model is told the tool does, which Macs there are, and where the session is now. */
export function switchWorkspaceDescription(hosts: readonly RemoteHost[], current?: WorkspaceLocation | null): string {
  const machines = [
    `"${LOCAL_MACHINE_NAME}" (the Mac Radius runs on)`,
    ...hosts.map((host) => (host.user ? `"${host.name}" (account ${host.user})` : `"${host.name}"`)),
  ]
  return [
    'Move this session to a folder on another of the user\'s Macs, or back to the Mac Radius runs on.',
    'After the move your file and shell tools run on that Mac, in that folder; browser tools keep using the browser on the Mac Radius runs on.',
    'Use it when the work lives on another Mac. Files are not copied between Macs: the folder must already exist there.',
    'Each Mac has its own account and folders, so a path from one Mac is usually wrong on another.',
    'When the person names no folder, leave `path` out: the session starts in that Mac\'s home folder, and you can look for the project from there.',
    `Machines: ${machines.join(', ')}.`,
    // Left out where the description cannot follow the session (a harness that fixes a thread's tools when it is made).
    ...(current === undefined ? [] : [`This session is now on: ${current ? `${current.host}, in ${current.cwd}` : LOCAL_MACHINE_NAME}.`]),
    'After the tool reports that the move is scheduled, end your reply without calling more tools: the session restarts there with the whole conversation and continues by itself.',
  ].join(' ')
}

export const SWITCH_WORKSPACE_MACHINE_DESCRIPTION = `One of the machine names, or "${LOCAL_MACHINE_NAME}".`
export const SWITCH_WORKSPACE_PATH_DESCRIPTION
  = `Folder on that machine: an absolute path, or "~/…" for a folder in its home. Leave out to start in the home folder. Ignored for "${LOCAL_MACHINE_NAME}", which returns to the chat's own folder.`

/** What the tool answers once a move has been checked and will happen when the reply ends. */
export function moveScheduledMessage(destination: string): string {
  return `The move to ${destination} is scheduled. End your reply now with one short sentence saying you are moving, and call no more tools first: they still run where you are until the reply ends. The session continues there by itself.`
}

export const OTHER_MACS_OFF_MESSAGE
  = 'Working on other Macs is turned off. Tell the person they can turn it on in Radius Settings, AI, Other Macs.'
