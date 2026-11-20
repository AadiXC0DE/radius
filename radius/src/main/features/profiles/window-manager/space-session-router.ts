import type { BrowserShellSpace } from '@shared/profiles/spaces'
import type { BrowserShellProfileTabSessionSnapshot, BrowserShellProfileWindowSession } from '@shared/tabs/tab-session'

export type SpaceSessionReference = { profileId: string; spaceId: string; sessionId: string }
type Assignment = SpaceSessionReference & { durable: boolean }
export type SpaceSessionRoutingState = { version: 1; surfaces: Assignment[][] }
export type SpaceSessionDecision = {
  reason: 'associated' | 'imported' | 'last-active' | 'newest' | 'new' | 'missing-associated' | 'unassigned'
  source: SpaceSessionReference
  space: Pick<BrowserShellSpace, 'id' | 'profileId'>
  selected: SpaceSessionReference | null
  candidates: BrowserShellProfileWindowSession[]
  saved: BrowserShellProfileWindowSession | null
}
const key = (ref: SpaceSessionReference) => JSON.stringify([ref.profileId, ref.sessionId])

/** Owns logical-surface associations, never tab data. Selection of one Space
 * session is deliberately independent of the order used to show all windows. */
export class SpaceSessionRouter {
  private readonly surfaces: Assignment[][] = []
  private readonly owners = new Map<string, Assignment[]>()
  private readonly legacyRestoreSurfaces = new Set<Assignment[]>()

  constructor(private readonly host: {
    load(): unknown
    save(state: SpaceSessionRoutingState): void
    spaces(): BrowserShellSpace[]
    spaceForSession(profileId: string, sessionId: string): BrowserShellSpace | null
    readProfile(profileId: string): BrowserShellProfileTabSessionSnapshot | null
    newSessionId(spaceId: string): string
    report(decision: SpaceSessionDecision): void
  }) {
    const state = host.load() as SpaceSessionRoutingState | null
    if (state == null) return
    if (state.version !== 1 || !Array.isArray(state.surfaces)) throw new Error('Invalid Space session associations')
    for (const surface of state.surfaces) {
      if (!Array.isArray(surface)) throw new Error('Invalid Space session surface')
      const loaded: Assignment[] = []
      const spaces = new Set<string>()
      for (const ref of surface) {
        if (!ref || typeof ref.profileId !== 'string' || typeof ref.spaceId !== 'string'
          || typeof ref.sessionId !== 'string' || !ref.sessionId || typeof ref.durable !== 'boolean'
          || spaces.has(ref.spaceId) || this.owners.has(key(ref))) throw new Error('Invalid Space session assignment')
        spaces.add(ref.spaceId)
        // Deleted Profiles/Spaces cannot reserve sessions in a different Space.
        if (host.spaceForSession(ref.profileId, ref.sessionId)?.id !== ref.spaceId) continue
        const copy = { ...ref }
        loaded.push(copy)
        this.owners.set(key(copy), loaded)
      }
      if (loaded.length) this.surfaces.push(loaded)
    }
  }

  private commit(): void { this.host.save({ version: 1, surfaces: this.surfaces.map(s => s.map(ref => ({ ...ref }))) }) }

  remember(ref: SpaceSessionReference, options: { source?: SpaceSessionReference; durable?: boolean } = {}): void {
    let surface = options.source ? this.owners.get(key(options.source)) : this.owners.get(key(ref))
    if (options.source && !surface) throw new Error('Missing source Space session assignment')
    if (!surface) { surface = []; this.surfaces.push(surface) }
    const owner = this.owners.get(key(ref))
    if (owner && owner !== surface) throw new Error('Space session already belongs to another window')
    const existing = surface.find(item => item.spaceId === ref.spaceId)
    if (existing && key(existing) !== key(ref)) throw new Error('Window already has a session for this Space')
    if (existing) {
      if (options.durable && !existing.durable) { existing.durable = true; this.commit() }
      return
    }
    surface.push({ ...ref, durable: options.durable === true })
    this.owners.set(key(ref), surface)
    this.commit()
  }

  /** Reserve every explicit root before any asynchronous extension wait or
   * eager collection creation. The last-shown surface gets legacy first choice. */
  reserveRestore(roots: readonly SpaceSessionReference[], options: { reportUnassigned?: boolean } = {}): void {
    for (const root of roots) {
      this.remember(root)
      const surface = this.owners.get(key(root))
      if (surface) this.legacyRestoreSurfaces.add(surface)
    }
    for (const root of [...roots].reverse()) {
      for (const space of this.host.spaces()) {
        if (space.id !== root.spaceId) this.select(root, space)
      }
    }
    if (options.reportUnassigned === false) return
    const seen = new Set<string>()
    for (const root of roots) for (const space of this.host.spaces()) {
      if (seen.has(space.id)) continue
      seen.add(space.id)
      const remaining = this.candidates(space).filter(saved => !this.owners.has(key(this.reference(space, saved.id))))
      if (remaining.length) this.host.report({ reason: 'unassigned', source: root, space, selected: null, saved: null, candidates: remaining })
    }
  }

  private reference(space: BrowserShellSpace, sessionId: string): SpaceSessionReference {
    return { profileId: space.profileId, spaceId: space.id, sessionId }
  }

  private candidates(space: BrowserShellSpace): BrowserShellProfileWindowSession[] {
    const snapshot = this.host.readProfile(space.profileId)
    return (snapshot?.windows ?? [])
      .filter(saved => this.host.spaceForSession(space.profileId, saved.id)?.id === space.id)
      .sort((a, b) => Number(b.id === snapshot?.lastActiveWindowId) - Number(a.id === snapshot?.lastActiveWindowId)
        || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
  }

  select(source: SpaceSessionReference, space: BrowserShellSpace): { reference: SpaceSessionReference; saved: BrowserShellProfileWindowSession | null } {
    const surface = this.owners.get(key(source))
    if (!surface) throw new Error('Missing source Space session assignment')
    const candidates = this.candidates(space)
    const associated = surface.find(ref => ref.spaceId === space.id)
    // Import seeds have no owning window yet. The first live surface may claim
    // one without granting new windows access to unrelated saved sessions.
    const imported = candidates.find(item => (item.id === `space:${encodeURIComponent(space.id)}:import`
      || item.id === `space:${encodeURIComponent(space.id)}:imported-startup-window`
      || (space.id === space.profileId && item.id === 'imported-startup-window'))
      && !this.owners.has(key(this.reference(space, item.id))))
    const saved = associated ? candidates.find(item => item.id === associated.sessionId) ?? null
      : imported ?? (this.legacyRestoreSurfaces.has(surface)
        ? candidates.find(item => !this.owners.has(key(this.reference(space, item.id)))) ?? null : null
      )
    const reference = this.reference(space, associated?.sessionId ?? saved?.id ?? this.host.newSessionId(space.id))
    const reason = associated ? (!saved && associated.durable ? 'missing-associated' : 'associated')
      : !saved ? 'new' : saved === imported ? 'imported' : saved.id === this.host.readProfile(space.profileId)?.lastActiveWindowId ? 'last-active' : 'newest'
    this.remember(reference, { source, durable: Boolean(saved) })
    this.host.report({ source, space, selected: reference, candidates, saved, reason })
    return { reference, saved }
  }

  /** A surface that never visited the selected Space still needs its own root
   * on restart; its prepared placeholder intentionally has no native snapshot. */
  additionalStartupRoots(space: BrowserShellSpace, roots: readonly SpaceSessionReference[]): SpaceSessionReference[] {
    // Reserve explicit roots first, including their legacy counterparts. A
    // recovery surface may only claim sessions those roots did not consume.
    this.reserveRestore(roots, { reportUnassigned: false })
    const represented = new Set(roots.map(ref => this.owners.get(key(ref))).filter(Boolean))
    const result: SpaceSessionReference[] = []
    for (const surface of [...this.surfaces]) {
      if (represented.has(surface)) continue
      const durable = surface.find(ref => ref.durable && this.host.readProfile(ref.profileId)?.windows.some(saved => saved.id === ref.sessionId))
      if (!durable) continue
      result.push(this.select(durable, space).reference)
    }
    // Legacy snapshots can outnumber the selected Space's windows. Persist a
    // new logical surface for each leftover in the largest Space, filling it
    // from other unowned Spaces before allocating another surface. Never
    // overwrite an existing association or create/copy/delete native tab data.
    for (const candidateSpace of this.host.spaces()) {
      for (const saved of this.candidates(candidateSpace)) {
        const reference = this.reference(candidateSpace, saved.id)
        if (this.owners.has(key(reference))) continue
        this.remember(reference, { durable: true })
        const surface = this.owners.get(key(reference))
        if (surface) this.legacyRestoreSurfaces.add(surface)
        for (const other of this.host.spaces()) {
          if (other.id !== candidateSpace.id) this.select(reference, other)
        }
        result.push(this.select(reference, space).reference)
      }
    }
    return result
  }

  reassignProfile(spaceId: string, profileId: string, sessions: ReadonlyMap<string, string>): () => void {
    const previous = this.surfaces.map(surface => surface.map(ref => ({ ...ref })))
    const next = this.surfaces.map(surface => surface.map(ref => ref.spaceId === spaceId ? {
      ...ref, profileId, sessionId: sessions.get(ref.sessionId) ?? (ref.sessionId.startsWith(`space:${encodeURIComponent(spaceId)}:`)
        ? ref.sessionId : `space:${encodeURIComponent(spaceId)}:migrated-${encodeURIComponent(ref.sessionId)}`),
    } : { ...ref }))
    const keys = next.flat().map(key)
    if (new Set(keys).size !== keys.length) throw new Error('Space session assignment collision.')
    const apply = (state: Assignment[][]) => {
      this.host.save({ version: 1, surfaces: state })
      this.owners.clear()
      this.surfaces.forEach((surface, index) => {
        surface.splice(0, surface.length, ...state[index])
        for (const ref of surface) this.owners.set(key(ref), surface)
      })
    }
    apply(next)
    // Used only by the synchronous catalog commit; no other routing can intervene.
    return () => apply(previous)
  }

  forget(ref: SpaceSessionReference): void {
    const surface = this.owners.get(key(ref))
    if (!surface) return
    this.owners.delete(key(ref))
    surface.splice(surface.findIndex(item => key(item) === key(ref)), 1)
    if (!surface.length) this.surfaces.splice(this.surfaces.indexOf(surface), 1)
    this.commit()
  }
}
