import type { NativeBrowserShellCommandResult, NativeBrowserShellIntent, NativeBrowserShellState } from '@shared/native-shell/contracts'
import { parseCreateSpaceInput, type CreateSpaceInput } from '@shared/profiles/spaces'

/** Window-owned Space commands do not need a round trip through its renderer. */
export class NativeSpaceCommandRouter {
  private readonly seen = new Set<string>()

  constructor(private readonly host: {
    current: () => NativeBrowserShellState | null
    select: (spaceId: string) => Promise<void>
    reorder?: (spaceIds: string[]) => Promise<void>
    create?: (input: CreateSpaceInput, draftId: string) => Promise<void>
    acknowledge: (result: NativeBrowserShellCommandResult) => void
  }) {}

  async dispatch(intent: Extract<NativeBrowserShellIntent, { action: 'select-space' | 'create-space' | 'reorder-spaces' }>): Promise<void> {
    const state = this.host.current()
    if (!state || state.shellId !== intent.shellId || this.seen.has(intent.commandId)) return
    this.seen.add(intent.commandId)
    if (this.seen.size > 2_048) {
      for (const id of Array.from(this.seen).slice(0, 1_024)) this.seen.delete(id)
    }
    let status: NativeBrowserShellCommandResult['status'] = 'accepted'
    let message: string | null = null
    const createInput = intent.action === 'create-space' ? parseCreateSpaceInput(intent) : null
    if (intent.protocolVersion !== state.protocolVersion ||
      intent.sourceRevision > state.revision || intent.sourceNativeRevision > state.nativeRevision ||
      intent.sourceNativeLayoutRevision > state.nativeLayoutRevision ||
      (intent.action === 'select-space' ? !state.spaces?.some(space => space.id === intent.spaceId)
        : intent.action === 'reorder-spaces' ? !this.host.reorder || intent.spaceIds.length !== state.spaces?.length
          || new Set(intent.spaceIds).size !== intent.spaceIds.length
          || intent.spaceIds.some(id => !state.spaces?.some(space => space.id === id))
        : !this.host.create || !createInput || !intent.draftId || intent.draftId.length > 128
          || !state.spaceCreation?.profiles.some(profile => profile.id === intent.profileId))) {
      status = 'rejected'
      message = 'This Space is no longer available in this browser window.'
    } else {
      try {
        if (intent.action === 'select-space') await this.host.select(intent.spaceId)
        else if (intent.action === 'reorder-spaces') await this.host.reorder?.(intent.spaceIds)
        else if (intent.action === 'create-space' && this.host.create && createInput) await this.host.create(createInput, intent.draftId)
      }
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
