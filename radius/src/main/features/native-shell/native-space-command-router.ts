import type { NativeBrowserShellCommandResult, NativeBrowserShellIntent, NativeBrowserShellState } from '@shared/native-shell/contracts'

/** Window-owned Space commands do not need a round trip through its renderer. */
export class NativeSpaceCommandRouter {
  private readonly seen = new Set<string>()

  constructor(private readonly host: {
    current: () => NativeBrowserShellState | null
    select: (profileId: string) => Promise<void>
    acknowledge: (result: NativeBrowserShellCommandResult) => void
  }) {}

  async dispatch(intent: Extract<NativeBrowserShellIntent, { action: 'select-space' }>): Promise<void> {
    const state = this.host.current()
    if (!state || state.shellId !== intent.shellId || this.seen.has(intent.commandId)) return
    this.seen.add(intent.commandId)
    if (this.seen.size > 2_048) {
      for (const id of Array.from(this.seen).slice(0, 1_024)) this.seen.delete(id)
    }
    let status: NativeBrowserShellCommandResult['status'] = 'accepted'
    let message: string | null = null
    if (intent.protocolVersion !== state.protocolVersion ||
      intent.sourceRevision > state.revision || intent.sourceNativeRevision > state.nativeRevision ||
      intent.sourceNativeLayoutRevision > state.nativeLayoutRevision ||
      !state.spaces?.some(space => space.id === intent.profileId)) {
      status = 'rejected'
      message = 'This Space is no longer available in this browser window.'
    } else {
      try { await this.host.select(intent.profileId) }
      catch (error) {
        status = 'failed'
        message = error instanceof Error ? error.message : String(error)
      }
    }
    // A closed/replaced native owner must never receive a late acknowledgment.
    if (!this.host.current()) return
    this.host.acknowledge({
      protocolVersion: intent.protocolVersion, shellId: intent.shellId, commandId: intent.commandId,
      sourceRevision: intent.sourceRevision, sourceNativeRevision: intent.sourceNativeRevision,
      sourceNativeLayoutRevision: intent.sourceNativeLayoutRevision, status,
      acceptedRevision: null, acceptedLayoutRevision: null, message,
    })
  }
}
