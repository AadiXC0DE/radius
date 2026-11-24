import { encodeWindowId } from '@sandbox-technologies/radius-cli/protocol'
import type { BrowserShellSpace } from '@shared/profiles/spaces'

export interface AutomationSpacesHost<W extends { id: number }> {
  listSpaces(): readonly BrowserShellSpace[]
  spaceForWindow(window: W): BrowserShellSpace | null
  windows(): readonly W[]
  sharesSurface(source: W, target: W): boolean
}

export class AutomationSpaces<W extends { id: number }> {
  constructor(private readonly host: AutomationSpacesHost<W>) {}

  list(source: W) {
    const current = this.host.spaceForWindow(source)
    return this.host.listSpaces().map(space => ({
      id: space.id,
      name: space.name,
      profileId: space.profileId,
      current: space.id === current?.id,
      canMoveTo: space.profileId === current?.profileId && space.id !== current.id,
      windowIds: this.host.windows()
        .filter(window => this.host.spaceForWindow(window)?.id === space.id
          && this.host.sharesSurface(source, window))
        .map(window => encodeWindowId(window.id)),
    }))
  }

  get(source: W, id: string | undefined) {
    const space = this.list(source).find(candidate => candidate.id === id)
    if (!space) throw Object.assign(new Error(`Space not found: ${id ?? ''}`), { code: 'SPACE_NOT_FOUND' })
    return space
  }

  requireDestination(source: W, id: string) {
    const space = this.get(source, id)
    if (!space.canMoveTo) {
      throw Object.assign(new Error(space.current
        ? 'The source is already in this Space'
        : 'Tabs and groups can only move between Spaces in the same Profile'), { code: 'INVALID_REQUEST' })
    }
    return space
  }
}
