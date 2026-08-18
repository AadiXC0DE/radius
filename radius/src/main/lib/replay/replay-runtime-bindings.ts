// Wires long-lived agent runtime state into the replay controller's reset
// hooks. Pi does not currently keep a process that needs replay-specific
// invalidation, but this boundary stays in place for future runtime state.

import { getReplayController } from './replay-controller'

let installed = false

/**
 * Registers reset hooks so runtime subprocesses can pick up new replay
 * base URLs the next time they're spawned. Idempotent.
 */
export function installReplayRuntimeBindings(): void {
  if (installed) return
  installed = true
  void getReplayController()
}
