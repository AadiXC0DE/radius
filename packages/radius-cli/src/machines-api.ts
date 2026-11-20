import { commandConnection, readMachines } from './machines.js'

/**
 * The slice of machine support the Radius app uses to start processes on
 * other Macs. Kept separate from the CLI entry so the app bundles no command
 * handling.
 */
export interface RemoteMachine {
  /** What this Mac calls it. */
  name: string
  /** How it is reached: an ssh destination or `amika:<rig>`. */
  target: string
  /** The Mac that was added. Whatever answers at `target` must be this one. */
  machineId: string
  hostname: string
  user: string
  arch: string
}

export interface RemoteCommand {
  program: string
  /** Append the remote command line as the last argument. */
  args: string[]
}

/** Macs added with `radius machine add`. */
export function listRemoteMachines(): RemoteMachine[] {
  return readMachines().map((machine) => ({
    name: machine.name,
    target: machine.target,
    machineId: machine.machineId,
    hostname: machine.hostname,
    user: machine.user,
    arch: machine.arch,
  }))
}

/** How to run one command line on a target (ssh, or Amika for `amika:<rig>`), never asking a question. */
export function remoteCommandFor(target: string): RemoteCommand {
  return commandConnection(target)
}
