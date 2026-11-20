/**
 * Types for `@sandbox-technologies/radius-cli/machines`, written out by hand so
 * the published package needs none of the CLI's source to type-check. Keep in
 * step with `src/machines-api.ts`; `scripts/pack-smoke.mjs` compiles against it.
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
export declare function listRemoteMachines(): RemoteMachine[]

/** How to run one command line on a target (ssh, or Amika for `amika:<rig>`), never asking a question. */
export declare function remoteCommandFor(target: string): RemoteCommand
