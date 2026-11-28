import type { BeginSpaceOperation, SpaceOperation, SpaceOperationAttributes } from '@main/lib/observability/space-lifecycle'

/** A logical browser surface retains one live tab runtime per Space.
 * Multiple Spaces may use the same Profile/cookie partition.
 * No tabs are copied, reparented, closed or reconstructed when switching.
 * Separate logical surfaces never steal each other's Space windows. */
export interface ProfileSpaceWindow { id: number; isDestroyed(): boolean }

export class ProfileSpaceSwitchCancelledError extends Error {
  constructor(options?: ErrorOptions) { super('The Space switch was cancelled.', options); this.name = 'ProfileSpaceSwitchCancelledError' }
}

/** A Space page that has not started its browser shell (sign-in or first-run
 * screens come first) is not a failed Space. The host prepares the collection
 * again when the page reports readiness. */
export class ProfileSpaceReadinessDeferredError extends Error {
  constructor(options?: ErrorOptions) { super('The Space sidebar did not finish opening. Try again.', options); this.name = 'ProfileSpaceReadinessDeferredError' }
}

export interface ProfileSpacesHost<W extends ProfileSpaceWindow> {
  beginOperation?: BeginSpaceOperation
  spaceId(window: W): string | null
  hasSpace(spaceId: string): boolean
  create(spaceId: string, source: W): W
  ready(window: W): Promise<void>
  present(source: W, target: W): Promise<void>
  selected(spaceId: string): void
  diagnostic?: (phase: string, window: W, source?: W) => void
  /** A published collection is prepared in full, independently of selection. */
  collection?: {
    /** A cold tab handoff must finish before unrelated runtimes start. */
    canPrepare?(source: W): boolean
    ids(): readonly string[]
    create(spaceId: string, source: W): W
    discard(window: W): void
    claimed?(window: W): void
    changed(): void
  }
  prewarm?: {
    candidates(source: W): readonly string[]
    create(spaceId: string, source: W): W
    discard(window: W): void
    /** Return a cancellation callback. This is idle work, never input delay. */
    schedule(work: () => void): () => void
    claimed?(window: W): void
  }
}

type Surface<W> = {
  active: W
  windows: Map<string, W>
  generation: number
  presentation: Promise<void> | null
  presentingTarget: W | null
  requestedSpaceId: string | null
  cancelPrewarm?: () => void
  prewarmed: Set<W>
  preparing?: Promise<void>
  published: Set<string>
  readinessRevision: number
}

export class ProfileSpacesController<W extends ProfileSpaceWindow> {
  private readonly surfaces = new Map<number, Surface<W>>()
  private readonly readiness = new Map<number, Promise<void>>()

  constructor(private readonly host: ProfileSpacesHost<W>) {}

  private async observe<T>(operation: SpaceOperation, source: W,
    work: (attributes: SpaceOperationAttributes) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const diagnostic = this.host.beginOperation?.(operation, { sourceWindowId: source.id })
    const attributes: SpaceOperationAttributes = {}
    try {
      const result = await work(attributes)
      diagnostic?.finish('succeeded', attributes)
      return result
    } catch (error) {
      diagnostic?.finish(signal?.aborted || error instanceof ProfileSpaceSwitchCancelledError ? 'cancelled'
        : error instanceof ProfileSpaceReadinessDeferredError ? 'deferred' : 'failed', attributes)
      throw error
    }
  }

  /** Read-only surface identity, including hidden transfer targets on non-stable hosts. */
  sharesSurface(source: W, target: W): boolean {
    if (source.isDestroyed() || target.isDestroyed()) return false
    if (source.id === target.id) return true
    const surface = this.surfaces.get(source.id)
    return Boolean(surface && this.surfaces.get(target.id) === surface)
  }

  private surfaceFor(source: W, sourceSpace: string): Surface<W> {
    let surface = this.surfaces.get(source.id)
    if (!surface) {
      surface = { active: source, windows: new Map([[sourceSpace, source]]), generation: 0,
        presentation: null, presentingTarget: null, requestedSpaceId: null, prewarmed: new Set(), published: new Set(), readinessRevision: 0 }
      this.surfaces.set(source.id, surface)
    }
    return surface
  }

  private ready(window: W): Promise<void> {
    let pending = this.readiness.get(window.id)
    if (!pending) {
      pending = Promise.resolve().then(() => this.host.ready(window)).catch(error => {
        // Readiness adapters can reject with their original error on teardown.
        // Preserve cancellation through every operation sharing this wait.
        if (window.isDestroyed()) throw new ProfileSpaceSwitchCancelledError({ cause: error })
        throw error
      })
      this.readiness.set(window.id, pending)
      void pending.finally(() => {
        if (this.readiness.get(window.id) === pending) this.readiness.delete(window.id)
      }).catch(() => {})
    }
    return pending
  }

  /** Only publish a complete collection backed by real native pages. The active
   * identity is available privately while its hidden shell is bootstrapping. */
  publishedSpaceIds(source: W): ReadonlySet<string> {
    const surface = this.surfaces.get(source.id)
    return surface?.published ?? new Set()
  }

  invalidatePage(window: W): void {
    const surface = this.surfaces.get(window.id)
    if (!surface) return
    surface.readinessRevision++
    const id = this.host.spaceId(window)
    if (id && surface.published.delete(id)) this.host.collection?.changed()
  }

  async prepareCollection(source: W): Promise<void> {
    const collection = this.host.collection
    const sourceSpace = this.host.spaceId(source)
    if (!collection || !sourceSpace || source.isDestroyed() || collection.canPrepare?.(source) === false) return
    const surface = this.surfaceFor(source, sourceSpace)
    if (surface.preparing) return surface.preparing
    this.host.diagnostic?.('space-collection:begin', source)
    const prepare = async () => {
      for (;;) {
        const revision = surface.readinessRevision
        const ids = [...new Set(collection.ids())].filter(id => this.host.hasSpace(id))
        const targets = ids.map(id => {
          let target = surface.windows.get(id)
          if (!target || target.isDestroyed()) {
            target = collection.create(id, surface.active)
            surface.windows.set(id, target)
            surface.prewarmed.add(target)
            this.surfaces.set(target.id, surface)
          }
          this.host.diagnostic?.('space-collection:member', target, source)
          return target
        })
        await Promise.all(targets.map(target => this.ready(target)))
        if (source.isDestroyed() || this.surfaces.get(source.id) !== surface
          || targets.some(target => target.isDestroyed())) throw new ProfileSpaceSwitchCancelledError()
        // A space created/deleted during preparation belongs to the same
        // transaction: never publish an incomplete or obsolete collection.
        const latest = [...new Set(collection.ids())].filter(id => this.host.hasSpace(id))
        if (revision !== surface.readinessRevision) continue
        if (ids.length !== latest.length || ids.some((id, index) => id !== latest[index])) continue
        const changed = ids.length !== surface.published.size || ids.some(id => !surface.published.has(id))
        surface.published = new Set(ids)
        if (changed) collection.changed()
        return
      }
    }
    // Defer work until the coalescing promise is installed (creation can call
    // back into the host). This is a construction barrier, not idle prewarming.
    const pending = Promise.resolve().then(() => this.observe('prepare-collection', source, async attributes => {
      await prepare()
      attributes.spaceCount = surface.published.size
    }))
    surface.preparing = pending
    try {
      await pending
      this.host.diagnostic?.('space-collection:ready', source)
    } catch (error) {
      this.host.diagnostic?.('space-collection:failed', source)
      throw error
    } finally {
      if (surface.preparing === pending) surface.preparing = undefined
    }
  }

  /** Prepare both neighbours independently of selection. A drag must not have
   * to select a Space before its native page exists. Never discard visited
   * runtimes; only these at-most-two unclaimed neighbours are speculative. */
  schedulePrewarm(source: W): void {
    if (this.host.collection) return
    const prewarm = this.host.prewarm, sourceSpace = this.host.spaceId(source)
    if (!prewarm || source.isDestroyed() || !sourceSpace || !this.host.hasSpace(sourceSpace)) return
    const surface = this.surfaceFor(source, sourceSpace)
    surface.cancelPrewarm?.(); surface.cancelPrewarm = undefined
    if (surface.active !== source || surface.presentation || surface.requestedSpaceId) return
    const candidates = () => [...new Set(prewarm.candidates(source))]
      .filter(id => id !== sourceSpace && this.host.hasSpace(id)).slice(0, 2)
    const prune = (wanted: Set<string>) => {
      for (const target of [...surface.prewarmed]) {
        const id = this.host.spaceId(target)
        if (target.isDestroyed() || !id || !wanted.has(id)) this.discardPrewarm(surface, target)
      }
    }
    prune(new Set(candidates()))
    surface.cancelPrewarm = prewarm.schedule(() => {
      surface.cancelPrewarm = undefined
      if (source.isDestroyed() || surface.active !== source || surface.presentation || surface.requestedSpaceId
        || this.surfaces.get(source.id) !== surface) return
      const wanted = new Set(candidates())
      prune(wanted)
      for (const id of wanted) {
        const retained = surface.windows.get(id)
        if (retained && !retained.isDestroyed()) continue
        let target: W
        try { target = prewarm.create(id, source) } catch { continue }
        surface.prewarmed.add(target)
        surface.windows.set(id, target); this.surfaces.set(target.id, surface)
        void this.ready(target).then(() => {
          if (!this.host.hasSpace(id) && surface.prewarmed.has(target)) this.discardPrewarm(surface, target)
        }, () => {
          // Claimed runtimes belong to the foreground error/retry path.
          if (surface.prewarmed.has(target)) this.discardPrewarm(surface, target)
        })
      }
    })
  }

  private discardPrewarm(surface: Surface<W>, target: W): void {
    surface.prewarmed.delete(target)
    for (const [id, window] of surface.windows) if (window === target) surface.windows.delete(id)
    this.surfaces.delete(target.id); this.readiness.delete(target.id)
    if (!target.isDestroyed()) (this.host.collection ?? this.host.prewarm)?.discard(target)
  }

  isInactive(window: W): boolean {
    const surface = this.surfaces.get(window.id)
    return Boolean(surface && surface.active !== window)
  }

  activeWindowFor(window: W): W {
    return this.surfaces.get(window.id)?.active ?? window
  }

  /** Relative input follows the newest intent during readiness/presentation,
   * not the old visible profile. No extra input delay or animation queue. */
  async switchAdjacent(source: W, orderedSpaceIds: readonly string[], direction: -1 | 1): Promise<void> {
    const published = this.host.collection ? this.publishedSpaceIds(source) : null
    const ids = [...new Set(orderedSpaceIds)].filter(id => this.host.hasSpace(id) && (!published || published.has(id)))
    if (source.isDestroyed() || ids.length < 2 || !ids.includes(this.host.spaceId(source) ?? '')) return
    const surface = this.surfaces.get(source.id)
    const requested = surface?.requestedSpaceId
    const currentId = requested && ids.includes(requested)
      ? requested : this.host.spaceId(surface?.active ?? source)
    const index = ids.indexOf(currentId ?? '')
    if (index < 0) return
    await this.switchTo(source, ids[(index + direction + ids.length) % ids.length])
  }

  /** Index-based selection (Cmd+1..9) follows the same published-collection
   * boundary as adjacent switching so shortcuts never fire against an
   * unpublished Space while collection preparation is still in flight. */
  async switchToIndex(source: W, orderedSpaceIds: readonly string[], index: number): Promise<void> {
    if (source.isDestroyed() || index < 0) return
    const id = orderedSpaceIds[index]
    if (!id || !this.host.hasSpace(id)) return
    if (this.host.collection && !this.publishedSpaceIds(source).has(id)) return
    await this.switchTo(source, id)
  }

  /** Retain a destination for tab adoption without changing the visible Space. */
  async prepareTransferTarget(source: W, spaceId: string): Promise<W> {
    return this.observe('prepare-transfer', source, async attributes => {
      const target = await this.performPrepareTransferTarget(source, spaceId)
      attributes.targetWindowId = target.id
      return target
    })
  }

  private async performPrepareTransferTarget(source: W, spaceId: string): Promise<W> {
    const sourceSpace = this.host.spaceId(source)
    if (source.isDestroyed() || !sourceSpace || !this.host.hasSpace(spaceId) || sourceSpace === spaceId) {
      throw new Error('This Space is no longer available.')
    }
    const surface = this.surfaceFor(source, sourceSpace)
    if (this.host.collection) await this.prepareCollection(source)
    let target = surface.windows.get(spaceId)
    if (!target || target.isDestroyed()) {
      target = this.host.create(spaceId, source)
      surface.windows.set(spaceId, target)
      this.surfaces.set(target.id, surface)
    }
    await this.ready(target)
    if (source.isDestroyed() || target.isDestroyed() || !this.host.hasSpace(spaceId)
      || this.surfaces.get(source.id) !== surface || surface.windows.get(spaceId) !== target) {
      throw new ProfileSpaceSwitchCancelledError()
    }
    if (surface.prewarmed.delete(target)) (this.host.collection ?? this.host.prewarm)?.claimed?.(target)
    return target
  }

  async switchTo(source: W, spaceId: string, signal?: AbortSignal): Promise<{ window: W; created: boolean }> {
    return this.observe('switch', source, async attributes => {
      const result = await this.switchWithIntent(source, spaceId, attributes, signal)
      attributes.targetWindowId = result.window.id
      attributes.created = result.created
      return result
    }, signal)
  }

  private async switchWithIntent(source: W, spaceId: string, attributes: SpaceOperationAttributes,
    signal?: AbortSignal): Promise<{ window: W; created: boolean }> {
    signal?.throwIfAborted()
    if (source.isDestroyed()) throw new ProfileSpaceSwitchCancelledError()
    const sourceSpace = this.host.spaceId(source)
    if (!sourceSpace || !this.host.hasSpace(sourceSpace) || !this.host.hasSpace(spaceId)) {
      attributes.failureReason = 'space-unavailable'
      throw new Error('This Space is no longer available.')
    }
    const surface = this.surfaceFor(source, sourceSpace)
    if (surface.active !== source && surface.presentingTarget !== source) {
      attributes.failureReason = 'inactive-source'
      throw new Error('Switch Spaces from the visible browser window.')
    }
    const generation = ++surface.generation
    surface.cancelPrewarm?.(); surface.cancelPrewarm = undefined
    surface.requestedSpaceId = spaceId
    try {
      return await this.performSwitch(source, sourceSpace, spaceId, surface, generation, attributes, signal)
    } finally {
      if (surface.generation === generation) {
        surface.requestedSpaceId = null
        this.schedulePrewarm(surface.active)
      }
    }
  }

  private async performSwitch(source: W, sourceSpace: string, spaceId: string,
    surface: Surface<W>, generation: number, attributes: SpaceOperationAttributes,
    signal?: AbortSignal): Promise<{ window: W; created: boolean }> {
    if (this.host.collection && !surface.published.has(spaceId)) {
      attributes.failureReason = 'space-unpublished'
      throw new Error('This Space has not been published in the prepared collection.')
    }
    if (!surface.presentation && sourceSpace === spaceId) return { window: source, created: false }
    let target = surface.windows.get(spaceId)
    const created = !target || target.isDestroyed()
    if (created && this.host.collection) {
      attributes.failureReason = 'space-missing-from-collection'
      throw new Error('Space is absent from the prepared collection.')
    }
    if (created) {
      target = this.host.create(spaceId, source)
      surface.windows.set(spaceId, target)
      this.surfaces.set(target.id, surface)
    }
    if (!target) {
      attributes.failureReason = 'create-failed'
      throw new Error('Unable to create Space.')
    }
    // Coalesce only in-flight readiness; a retained renderer can later reload.
    try {
      await this.ready(target)
    } catch (error) {
      if (!(error instanceof ProfileSpaceSwitchCancelledError) && !(error instanceof ProfileSpaceReadinessDeferredError)) {
        attributes.failureReason = 'readiness-failed'
      }
      throw error
    }
    // Serialize OS ownership changes, not user intent. A newer request may
    // prepare while an earlier handoff is running; only the latest proceeds.
    // A failed handoff rolls back in the host and does not poison the next one.
    if (surface.presentation) await surface.presentation.catch(() => {})
    signal?.throwIfAborted()
    if (surface.generation !== generation || source.isDestroyed() || target.isDestroyed()
      || !this.host.hasSpace(spaceId)) throw new ProfileSpaceSwitchCancelledError()
    const from = surface.active
    if (from.isDestroyed()) throw new ProfileSpaceSwitchCancelledError()
    if (from === target) { this.host.selected(spaceId); return { window: target, created } }
    const presentation = Promise.resolve().then(() => {
      signal?.throwIfAborted()
      surface.presentingTarget = target
      if (surface.prewarmed.delete(target)) {
        (this.host.collection ?? this.host.prewarm)?.claimed?.(target)
      }
      return this.host.present(from, target)
    })
    surface.presentation = presentation
    try {
      await presentation
      surface.active = target
      if (surface.generation === generation) this.host.selected(spaceId)
      return { window: target, created }
    } catch (error) {
      if (!(error instanceof ProfileSpaceSwitchCancelledError)) attributes.failureReason = 'present-failed'
      throw error
    } finally {
      if (surface.presentation === presentation) {
        surface.presentation = null; surface.presentingTarget = null
      }
    }
  }

  /** Explicit window activation (Dock/menu) selects its Space in the surface. */
  activate(window: W, options: { persistSelection?: boolean } = {}): W[] {
    const surface = this.surfaces.get(window.id)
    if (!surface || surface.presentation || window.isDestroyed()) return []
    const changed = surface.active !== window
    surface.generation++
    surface.cancelPrewarm?.(); surface.cancelPrewarm = undefined
    if (surface.prewarmed.delete(window)) {
      (this.host.collection ?? this.host.prewarm)?.claimed?.(window)
    }
    surface.requestedSpaceId = null
    surface.active = window
    const spaceId = this.host.spaceId(window)
    if (spaceId && options.persistSelection !== false && (changed || options.persistSelection === true)) this.host.selected(spaceId)
    this.schedulePrewarm(window)
    return [...surface.windows.values()].filter(candidate => candidate !== window && !candidate.isDestroyed())
  }

  cancelPending(windowId: number, spaceId?: string): void {
    const surface = this.surfaces.get(windowId)
    if (!surface || (spaceId !== undefined && surface.requestedSpaceId !== spaceId)) return
    surface.generation++
    surface.requestedSpaceId = null
    surface.cancelPrewarm?.(); surface.cancelPrewarm = undefined
  }

  /** Roll back only never-opened runtimes of a cancelled creation. A Space
   * already claimed by another window belongs to the user and must survive. */
  discardUnclaimedSpace(spaceId: string): boolean {
    const targets = [...new Set(this.surfaces.values())].flatMap(surface => {
      const target = surface.windows.get(spaceId)
      return target ? [{ surface, target }] : []
    })
    if (targets.some(({ surface, target }) => surface.active === target
      || surface.presentingTarget === target || !surface.prewarmed.has(target))) return false
    for (const { surface, target } of targets) {
      surface.published.delete(spaceId)
      surface.readinessRevision++
      // A discarded runtime may never report readiness. Let the next draft
      // prepare the remaining collection without joining that obsolete wait.
      surface.preparing = undefined
      this.discardPrewarm(surface, target)
    }
    return true
  }

  forget(windowId: number, options: { activeWindow?: W | null; dissolve?: boolean; persistSelection?: boolean } = {}): void {
    const surface = this.surfaces.get(windowId)
    this.surfaces.delete(windowId)
    this.readiness.delete(windowId)
    if (!surface) return
    surface.cancelPrewarm?.(); surface.cancelPrewarm = undefined
    for (const target of surface.prewarmed) if (target.id === windowId) surface.prewarmed.delete(target)
    surface.generation++
    surface.requestedSpaceId = null
    for (const [id, window] of surface.windows) if (window.id === windowId) {
      surface.windows.delete(id)
      surface.published.delete(id)
    }
    surface.readinessRevision++
    this.host.collection?.changed()
    // Surviving hidden runtimes remain available through their own windows;
    // closing a surface must not silently destroy background work.
    if (!options.dissolve && options.activeWindow && !options.activeWindow.isDestroyed()
      && this.surfaces.get(options.activeWindow.id) === surface) {
      surface.active = options.activeWindow
      const id = this.host.spaceId(options.activeWindow)
      if (id && options.persistSelection !== false) this.host.selected(id)
    } else if (options.dissolve || surface.active.id === windowId) {
      for (const target of [...surface.prewarmed]) this.discardPrewarm(surface, target)
      for (const window of surface.windows.values()) this.surfaces.delete(window.id)
    }
  }
}
