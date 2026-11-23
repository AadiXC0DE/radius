import { defaultSpaceLook, parseSpaceLook, spaceLookAccent } from '@shared/profiles/space-look'
import { randomUUID } from 'node:crypto'
import { parseBrowserImportOrigin, type BrowserImportOrigin } from '@shared/profiles/import-origin'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { getProfileColorDefinition } from '@shared/profiles/palette'
import { parseCreateSpaceInput, parseSpaceIcon, type BrowserShellSpace, type CreateSpaceInput } from '@shared/profiles/spaces'

export interface SpaceStoreData { version: 1; spaces: BrowserShellSpace[] }

/** Product metadata only. Native sessions stay in their real Profile partition. */
export class SpaceRegistry {
  private spaces: BrowserShellSpace[]
  private needsLegacyMigration: boolean
  private lookPreviews = new Map<string, ReturnType<typeof defaultSpaceLook>>()
  private importRecoveryRequired = false

  constructor(private readonly host: {
    profiles(): readonly BrowserShellProfileRecord[]
    load(): unknown
    save(data: SpaceStoreData): void
    uuid?(): string
    now?(): number
  }) {
    const data = host.load()
    this.needsLegacyMigration = data == null
    if (data == null) this.spaces = []
    else {
      const stored = data as Partial<SpaceStoreData>
      if (stored.version !== 1 || !Array.isArray(stored.spaces)) throw new Error('Invalid Space catalog. Existing data was not overwritten.')
      const ids = new Set<string>()
      this.spaces = stored.spaces.map(space => {
        if (!space || typeof space.id !== 'string' || !space.id || space.id.length > 256 || ids.has(space.id)
          || !parseCreateSpaceInput(space) || !Number.isFinite(space.createdAtMs)
          || (space.importOrigin !== undefined && !parseBrowserImportOrigin(space.importOrigin))) {
          throw new Error('Invalid Space catalog. Existing data was not overwritten.')
        }
        ids.add(space.id)
        return structuredClone(space)
      })
    }
  }

  private commit(spaces: BrowserShellSpace[]): void {
    // Publish only after the atomic disk write succeeds.
    this.host.save({ version: 1, spaces: structuredClone(spaces) })
    this.spaces = spaces
    // A successfully written catalog is authoritative, even if this registry
    // was constructed before any Profile existed. Import publication can make
    // Profiles visible immediately afterwards; legacy migration must not then
    // replace the reviewed Spaces with newly synthesized defaults.
    this.needsLegacyMigration = false
  }

  /** Import/recovery inspection must not reconcile or persist unrelated Profiles. */
  snapshotForImport(): BrowserShellSpace[] { return structuredClone(this.spaces) }

  /** Persist reviewed Spaces before publishing their new Profiles. Preference
   * observers synchronously read this catalog during Profile publication; they
   * must see the real Spaces rather than reconcile temporary default entries.
   * If Profile persistence fails, retain this recovery metadata: that write may
   * already have made the Profile visible. Unpublished Profiles remain hidden. */
  publishImportEntries(entries: readonly BrowserShellSpace[], publishProfiles?: () => void): void {
    const validateProfiles = () => {
      const profiles = new Set(this.host.profiles().map(profile => profile.id))
      if (entries.some(space => !profiles.has(space.profileId))) throw new Error('The prepared Space profile is unavailable.')
    }
    if (!publishProfiles) validateProfiles()
    const next = new SpaceRegistry({ ...this.host, load: () => ({ version: 1,
      spaces: [...this.spaces, ...entries] }), save: () => {} })
    this.commit(next.snapshotForImport())
    publishProfiles?.()
    validateProfiles()
  }

  /** Stage without publishing. The caller must durably journal ownership before
   * publish(), and synchronize catalog storage before starting native writes. */
  stageImport<T>(prepare: (staged: SpaceRegistry) => T, profileId: string) {
    const previous = this.spaces
    const staged = new SpaceRegistry({ ...this.host,
      // Importing one Profile must not create recovery-owned defaults for
      // unrelated Profiles whose native sessions we have not inspected.
      profiles: () => this.host.profiles().filter(profile => profile.id === profileId),
      load: () => ({ version: 1, spaces: previous }), save: () => {},
    })
    staged.lookPreviews = new Map(this.lookPreviews)
    const value = prepare(staged)
    return { value, catalog: staged.snapshotForImport(), publish: () => {
      if (this.spaces !== previous) throw new Error('Space catalog changed during import preparation.')
      this.commit(staged.spaces)
      this.lookPreviews = staged.lookPreviews
    } }
  }

  /** Recovery removes only explicitly owned, unchanged entries, never a catalog
   * snapshot that would overwrite other edits. No minimum-Space reconciliation. */
  removeImportEntries(ids: readonly string[], unchanged: (space: BrowserShellSpace) => boolean): void {
    const selected = new Set(ids)
    const current = this.spaces.filter(space => selected.has(space.id))
    if (current.some(space => !unchanged(space))) throw new Error('Imported Spaces changed; recovery requires review.')
    if (!current.length) return
    this.commit(this.spaces.filter(space => !selected.has(space.id)))
    for (const space of current) this.lookPreviews.delete(space.id)
  }

  /** Synchronous import boundary only: stage catalog edits, then publish the
   * catalog and native session without yielding. The native writer owns its
   * own compensation. This is not a cross-store crash-durable transaction. */
  commitImport<T>(prepare: (staged: SpaceRegistry) => T, writeNative: (prepared: T) => boolean): T {
    if (this.importRecoveryRequired) throw new Error('Space catalog recovery is required before retrying an import.')
    const previous = this.spaces
    const staged = new SpaceRegistry({ ...this.host,
      load: () => ({ version: 1, spaces: previous }), save: () => {},
    })
    staged.lookPreviews = new Map(this.lookPreviews)
    const prepared = prepare(staged)
    // Validation failures and catalog persistence failures never reach native.
    this.commit(staged.spaces)
    try {
      if (!writeNative(prepared)) throw new Error('Couldn’t save the imported spaces in the browser engine.')
    } catch (error) {
      try { this.commit(previous) }
      catch (rollbackError) {
        // Do not claim a clean rollback if the catalog cannot be restored.
        this.importRecoveryRequired = true
        throw new AggregateError([error, rollbackError], 'Couldn’t restore the Space catalog after an import failure. Recovery is required before retrying.')
      }
      throw error
    }
    this.lookPreviews = staged.lookPreviews
    return prepared
  }

  private reconcile(): BrowserShellProfileRecord[] {
    const profiles = this.host.profiles().filter(profile => !profile.offTheRecord)
    // Migrate pre-Spaces profiles once, retaining their legacy session IDs.
    // An existing catalog is authoritative: a profile with no Spaces is valid,
    // including after deletion, reassignment, or creating/importing a profile.
    if (this.needsLegacyMigration && profiles.length) {
      this.commit(profiles.map(profile => ({
        id: profile.id, profileId: profile.id, name: profile.name.trim().slice(0, 80) || 'Space',
        color: getProfileColorDefinition(profile.color).id, createdAtMs: profile.createdAtMs,
      })))
      this.needsLegacyMigration = false
    }
    return profiles
  }

  list(): BrowserShellSpace[] {
    const profiles = new Set(this.reconcile().map(profile => profile.id))
    return this.spaces.filter(space => profiles.has(space.profileId))
      .map(space => structuredClone(space))
  }

  get(id: string): BrowserShellSpace | null { return this.list().find(space => space.id === id) ?? null }

  create(input: CreateSpaceInput): BrowserShellSpace {
    const parsed = parseCreateSpaceInput(input)
    if (!parsed || !this.reconcile().some(profile => profile.id === parsed.profileId)) throw new Error('Choose an existing Profile and a Space name.')
    const id = `space-${(this.host.uuid ?? randomUUID)()}`
    if (this.spaces.some(space => space.id === id)) throw new Error('Space identity collision. Please try again.')
    const space: BrowserShellSpace = { ...parsed, id, createdAtMs: (this.host.now ?? Date.now)() }
    this.commit([...this.spaces, space])
    return structuredClone(space)
  }

  update(id: string, patch: { name?: unknown; color?: unknown; look?: unknown; icon?: unknown }): BrowserShellSpace {
    const current = this.get(id)
    if (!current) throw new Error('The selected Space no longer exists.')
    const input = parseCreateSpaceInput({ profileId: current.profileId,
      name: patch.name === undefined ? current.name : patch.name,
      color: patch.color === undefined ? current.color : patch.color })
    if (!input) throw new Error('Choose a valid Space name and color.')
    const icon = patch.icon === undefined ? undefined : parseSpaceIcon(patch.icon)
    if (icon === null) throw new Error('Choose a valid Space icon.')
    const look = patch.look === undefined ? undefined : parseSpaceLook(patch.look)
    if (look === null) throw new Error('Choose a valid Space look.')
    const updated = { ...current, ...(icon !== undefined ? { icon: icon || undefined } : {}), name: input.name, color: input.color,
      ...(look ? { look } : patch.color === undefined ? {} : { look: defaultSpaceLook(input.color) }) }
    this.commit(this.spaces.map(space => space.id === id ? updated : space))
    if (patch.look !== undefined || patch.color !== undefined) this.lookPreviews.delete(id)
    return structuredClone(updated)
  }

  /** Commit an appearance page's drafts in one catalog write, or none. */
  updateLooks(looks: Record<string, unknown>): void {
    const updates = new Map(Object.entries(looks).map(([id, value]) => {
      const look = parseSpaceLook(value)
      if (!look || !this.spaces.some(space => space.id === id)) throw new Error('A Space or its colors are no longer available.')
      return [id, look] as const
    }))
    if (!updates.size) return
    this.commit(this.spaces.map(space => {
      const look = updates.get(space.id)
      return look ? { ...space, look } : space
    }))
    for (const id of updates.keys()) this.lookPreviews.delete(id)
  }

  setProfile(id: string, profileId: string): void {
    const current = this.get(id)
    const profile = this.host.profiles().find(profile => profile.id === profileId && !profile.offTheRecord)
    if (!current || !profile) throw new Error('Choose an existing Profile for this Space.')
    if (current.profileId === profileId) return
    const next = this.spaces.map(space => space.id === id ? { ...space, profileId } : space)
    this.commit(next)
  }

  recordImportOrigin(id: string, origin: BrowserImportOrigin): void {
    const parsed = parseBrowserImportOrigin(origin)
    if (!this.get(id) || !parsed) throw new Error('Invalid imported Space origin.')
    this.commit(this.spaces.map(space => space.id === id ? { ...space, importOrigin: parsed } : space))
  }

  canRemove(id: string): boolean {
    const space = this.get(id)
    return Boolean(space && this.list().some(other => other.id !== id))
  }

  remove(id: string): void {
    if (!this.canRemove(id)) throw new Error('Keep at least one Space in Radius. Create another Space first.')
    this.commit(this.spaces.filter(space => space.id !== id))
    this.lookPreviews.delete(id)
  }

  previewLook(id: string, value: unknown): void {
    if (value === null) { this.lookPreviews.delete(id); return }
    if (!this.get(id)) throw new Error('The selected Space no longer exists.')
    const look = parseSpaceLook(value)
    if (!look) throw new Error('Choose a valid Space look.')
    this.lookPreviews.set(id, look)
  }

  /** Delete the reviewed dependent Spaces in one durable catalog write. */
  removeProfileSpaces(profileId: string, expectedIds: readonly string[]): void {
    const visible = this.list()
    const owned = visible.filter(space => space.profileId === profileId)
    const expected = new Set(expectedIds)
    if (owned.length !== expected.size || owned.some(space => !expected.has(space.id))) {
      throw new Error('The Profile’s Spaces changed during deletion. Review them and try again.')
    }
    if (!visible.some(space => space.profileId !== profileId)) throw new Error('Keep at least one Space in Radius.')
    if (!owned.length) return
    this.commit(this.spaces.filter(space => space.profileId !== profileId))
    for (const space of owned) this.lookPreviews.delete(space.id)
  }

  effectiveLook(id: string) {
    const space = this.get(id)
    const look = space && (this.lookPreviews.get(id) ?? space.look)
    return look ? structuredClone(look) : null
  }

  reorder(ids: readonly string[]): void {
    const visible = this.list()
    if (ids.length !== visible.length || new Set(ids).size !== ids.length
      || ids.some(id => !visible.some(space => space.id === id))) throw new Error('Space order changed. Try again.')
    const byId = new Map(this.spaces.map(space => [space.id, space]))
    const selected = new Set(ids)
    this.commit([...ids.flatMap(id => byId.get(id) ?? []), ...this.spaces.filter(space => !selected.has(space.id))])
  }

  /** A footer may expose only prepared Spaces. Keep all omitted slots intact. */
  reorderVisible(ids: readonly string[]): void {
    const visible = this.list()
    const selected = new Set(ids)
    if (ids.length < 2 || selected.size !== ids.length || ids.some(id => !visible.some(space => space.id === id))) {
      throw new Error('Space order changed. Try again.')
    }
    let next = 0
    this.reorder(visible.map(space => selected.has(space.id) ? ids[next++] : space.id))
  }

  /** Each native window keeps an independent session id within the shared Profile. */
  newWindowSessionId(spaceId: string): string {
    if (!this.get(spaceId)) throw new Error('Unknown Space.')
    return `space:${encodeURIComponent(spaceId)}:${(this.host.uuid ?? randomUUID)()}`
  }

  spaceForSession(profileId: string, sessionWindowId?: string | null): BrowserShellSpace | null {
    const match = sessionWindowId?.match(/^space:([^:]+):.+$/)
    if (sessionWindowId?.startsWith('space:') && !match) return null
    let id = profileId // Pre-Spaces native window ids migrate into the Profile's first Space.
    if (match) {
      try { id = decodeURIComponent(match[1]) } catch { return null }
    }
    const space = this.get(id)
    return space?.profileId === profileId ? space : null
  }

  project(currentId: string | null) {
    if (!currentId || !this.get(currentId)) return []
    return this.list().map(space => {
      const look = this.lookPreviews.get(space.id) ?? space.look
      return { id: space.id, name: space.name, icon: space.icon,
        color: look ? spaceLookAccent(look) : getProfileColorDefinition(space.color).hex, active: space.id === currentId }
    })
  }
}
