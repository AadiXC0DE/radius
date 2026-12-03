export interface BrowserSurfaceWindow { id: number; isDestroyed(): boolean }

/** One identity per user-visible browser surface. Runtime preparation and
 * native presentation share this record; neither keeps another active owner. */
export interface BrowserSurface<W extends BrowserSurfaceWindow> {
  readonly id: number
  host: W
  active: W
  readonly members: Set<W>
  closing: Promise<boolean> | null
  revision: number
  /** Presentation-only hosts have no tab/session runtime of their own. */
  neutral?: boolean
  /** Last successful native selection, for exposure diagnostics. */
  presentedAt?: number
}

export class BrowserSurfaceRegistry<W extends BrowserSurfaceWindow> extends Map<number, BrowserSurface<W>> {
  ensure(window: W): BrowserSurface<W> {
    let surface = this.get(window.id)
    if (!surface) {
      surface = { id: window.id, host: window, active: window, members: new Set([window]), closing: null, revision: 0 }
      this.set(window.id, surface)
    }
    return surface
  }

  attach(source: W, target: W): BrowserSurface<W> {
    const surface = this.ensure(source)
    const existing = this.get(target.id)
    if (existing && existing !== surface) throw new Error('A Space cannot move between browser surfaces.')
    surface.members.add(target)
    this.set(target.id, surface)
    return surface
  }

  select(surface: BrowserSurface<W>, target: W): void {
    if (target.isDestroyed() || !surface.members.has(target)) throw new Error('The Space is no longer available.')
    if (surface.active === target) return
    surface.active = target
    surface.revision++
  }

  snapshot(window: W) {
    const surface = this.get(window.id)
    return surface ? { surfaceId: surface.id, hostWindowId: surface.host.id,
      activeWindowId: surface.active.id, runtimeWindowIds: [...surface.members].map(member => member.id),
      revision: surface.revision, closing: surface.closing !== null } : null
  }
}
