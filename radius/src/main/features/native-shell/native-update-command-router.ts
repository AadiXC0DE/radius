import type { NativeBrowserShellCommandResult, NativeBrowserShellIntent, NativeBrowserShellState } from '@shared/native-shell/contracts'
import type { BrowserShellUpdateActionResult } from '@shared/updates/contracts'
import type { NativeSidebarUpdatePresentation } from '@shared/updates/native-update-presentation'

/** App updates stay in main, independent of the shell/chat renderer. */
export class NativeUpdateCommandRouter {
  private readonly seen = new Set<string>()

  constructor(private readonly host: {
    current: () => NativeBrowserShellState | null
    run: (action: NativeSidebarUpdatePresentation['action']) => Promise<BrowserShellUpdateActionResult>
    acknowledge: (result: NativeBrowserShellCommandResult) => void
  }) {}

  async dispatch(intent: Extract<NativeBrowserShellIntent, { action: 'run-app-update' }>): Promise<void> {
    const state = this.host.current()
    if (!state || state.shellId !== intent.shellId || this.seen.has(intent.commandId)) return
    this.seen.add(intent.commandId)
    if (this.seen.size > 2_048) {
      for (const id of Array.from(this.seen).slice(0, 1_024)) this.seen.delete(id)
    }
    let status: NativeBrowserShellCommandResult['status'] = 'rejected'
    let message: string | null = 'The update control is no longer current.'
    if (intent.protocolVersion === state.protocolVersion &&
      intent.sourceRevision <= state.revision && intent.sourceNativeRevision <= state.nativeRevision &&
      intent.sourceNativeLayoutRevision <= state.nativeLayoutRevision) {
      try {
        const result = await this.host.run(intent.updateAction)
        status = result.ok ? 'accepted' : 'rejected'
        message = result.ok ? null : result.error ?? 'Unable to update Radius.'
      } catch (error) {
        status = 'failed'
        message = error instanceof Error ? error.message : String(error)
      }
    }
    if (!this.host.current()) return
    this.host.acknowledge({
      protocolVersion: intent.protocolVersion, shellId: intent.shellId, commandId: intent.commandId,
      sourceRevision: intent.sourceRevision, sourceNativeRevision: intent.sourceNativeRevision,
      sourceNativeLayoutRevision: intent.sourceNativeLayoutRevision, status,
      acceptedRevision: null, acceptedLayoutRevision: null, message,
    })
  }
}
