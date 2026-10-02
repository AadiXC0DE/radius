/** A logical browser surface retains one live, isolated runtime per Profile.
 * No tabs are copied, reparented, closed or reconstructed when switching.
 * Separate logical surfaces never steal each other's Profile windows. */
export interface ProfileSpaceWindow { id: number; isDestroyed(): boolean }

export class ProfileSpaceSwitchCancelledError extends Error {
  constructor() { super('The Space switch was cancelled.'); this.name = 'ProfileSpaceSwitchCancelledError' }
}

export interface ProfileSpacesHost<W extends ProfileSpaceWindow> {
  profileId(window: W): string | null
  hasProfile(profileId: string): boolean
  create(profileId: string, source: W): W
  ready(window: W): Promise<void>
  present(source: W, target: W): Promise<void>
  selected(profileId: string): void
}

type Surface<W> = {
  active: W
  windows: Map<string, W>
  generation: number
  presentation: Promise<void> | null
  presentingTarget: W | null
  requestedProfileId: string | null
}

export class ProfileSpacesController<W extends ProfileSpaceWindow> {
  private readonly surfaces = new Map<number, Surface<W>>()
  private readonly readiness = new Map<number, Promise<void>>()

  constructor(private readonly host: ProfileSpacesHost<W>) {}

  isInactive(window: W): boolean {
    const surface = this.surfaces.get(window.id)
    return Boolean(surface && surface.active !== window)
  }

  activeWindowFor(window: W): W {
    return this.surfaces.get(window.id)?.active ?? window
  }

  /** Relative input follows the newest intent during readiness/presentation,
   * not the old visible profile. No extra input delay or animation queue. */
  async switchAdjacent(source: W, orderedProfileIds: readonly string[], direction: -1 | 1): Promise<void> {
    const ids = [...new Set(orderedProfileIds)].filter(id => this.host.hasProfile(id))
    if (source.isDestroyed() || ids.length < 2 || !ids.includes(this.host.profileId(source) ?? '')) return
    const surface = this.surfaces.get(source.id)
    const requested = surface?.requestedProfileId
    const currentId = requested && ids.includes(requested)
      ? requested : this.host.profileId(surface?.active ?? source)
    const index = ids.indexOf(currentId ?? '')
    if (index < 0) return
    await this.switchTo(source, ids[(index + direction + ids.length) % ids.length])
  }

  async switchTo(source: W, profileId: string): Promise<{ window: W; created: boolean }> {
    const sourceProfile = this.host.profileId(source)
    if (source.isDestroyed() || !sourceProfile || !this.host.hasProfile(sourceProfile)
      || !this.host.hasProfile(profileId)) throw new Error('This Space is no longer available.')
    let surface = this.surfaces.get(source.id)
    if (!surface) {
      surface = { active: source, windows: new Map([[sourceProfile, source]]), generation: 0,
        presentation: null, presentingTarget: null, requestedProfileId: null }
      this.surfaces.set(source.id, surface)
    }
    if (surface.active !== source && surface.presentingTarget !== source) {
      throw new Error('Switch Spaces from the visible browser window.')
    }
    const generation = ++surface.generation
    surface.requestedProfileId = profileId
    try {
      return await this.performSwitch(source, sourceProfile, profileId, surface, generation)
    } finally {
      if (surface.generation === generation) surface.requestedProfileId = null
    }
  }

  private async performSwitch(source: W, sourceProfile: string, profileId: string,
    surface: Surface<W>, generation: number): Promise<{ window: W; created: boolean }> {
    if (!surface.presentation && sourceProfile === profileId) return { window: source, created: false }
    let target = surface.windows.get(profileId)
    const created = !target || target.isDestroyed()
    if (created) {
      target = this.host.create(profileId, source)
      surface.windows.set(profileId, target)
      this.surfaces.set(target.id, surface)
    }
    if (!target) throw new Error('Unable to create Space.')
    let ready = this.readiness.get(target.id)
    if (!ready) {
      ready = this.host.ready(target).catch(error => { this.readiness.delete(target.id); throw error })
      this.readiness.set(target.id, ready)
    }
    try { await ready } finally {
      // Coalesce in-flight readiness only. A retained renderer may reload or
      // crash between visits, so a previous first paint is not a permanent pass.
      if (this.readiness.get(target.id) === ready) this.readiness.delete(target.id)
    }
    // Serialize OS ownership changes, not user intent. A newer request may
    // prepare while an earlier handoff is running; only the latest proceeds.
    // A failed handoff rolls back in the host and does not poison the next one.
    if (surface.presentation) await surface.presentation.catch(() => {})
    if (surface.generation !== generation || source.isDestroyed() || target.isDestroyed()
      || !this.host.hasProfile(profileId)) throw new ProfileSpaceSwitchCancelledError()
    const from = surface.active
    if (from.isDestroyed()) throw new ProfileSpaceSwitchCancelledError()
    if (from === target) { this.host.selected(profileId); return { window: target, created } }
    surface.presentingTarget = target
    const presentation = Promise.resolve().then(() => this.host.present(from, target))
    surface.presentation = presentation
    try {
      await presentation
      surface.active = target
      if (surface.generation === generation) this.host.selected(profileId)
      return { window: target, created }
    } finally {
      if (surface.presentation === presentation) {
        surface.presentation = null; surface.presentingTarget = null
      }
    }
  }

  /** Explicit window activation (Dock/menu) selects its Space in the surface. */
  activate(window: W): W[] {
    const surface = this.surfaces.get(window.id)
    if (!surface || surface.presentation || window.isDestroyed()) return []
    const changed = surface.active !== window
    surface.generation++
    surface.requestedProfileId = null
    surface.active = window
    const profileId = this.host.profileId(window)
    if (changed && profileId) this.host.selected(profileId)
    return [...surface.windows.values()].filter(candidate => candidate !== window && !candidate.isDestroyed())
  }

  forget(windowId: number): void {
    const surface = this.surfaces.get(windowId)
    this.surfaces.delete(windowId)
    this.readiness.delete(windowId)
    if (!surface) return
    surface.generation++
    surface.requestedProfileId = null
    for (const [id, window] of surface.windows) if (window.id === windowId) surface.windows.delete(id)
    // Surviving hidden runtimes remain available through their own windows;
    // closing a surface must not silently destroy background work.
    if (surface.active.id === windowId) {
      for (const window of surface.windows.values()) this.surfaces.delete(window.id)
    }
  }
}
