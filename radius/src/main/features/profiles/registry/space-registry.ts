import { randomUUID } from 'node:crypto'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { getProfileColorDefinition } from '@shared/profiles/palette'
import { parseCreateSpaceInput, type BrowserShellSpace, type CreateSpaceInput } from '@shared/profiles/spaces'

export interface SpaceStoreData { version: 1; spaces: BrowserShellSpace[] }

/** Product metadata only. Native sessions stay in their real Profile partition. */
export class SpaceRegistry {
  private spaces: BrowserShellSpace[]

  constructor(private readonly host: {
    profiles(): readonly BrowserShellProfileRecord[]
    load(): unknown
    save(data: SpaceStoreData): void
    uuid?(): string
    now?(): number
  }) {
    const data = host.load()
    if (data == null) this.spaces = []
    else {
      const stored = data as Partial<SpaceStoreData>
      if (stored.version !== 1 || !Array.isArray(stored.spaces)) throw new Error('Invalid Space catalog. Existing data was not overwritten.')
      const ids = new Set<string>()
      this.spaces = stored.spaces.map(space => {
        if (!space || typeof space.id !== 'string' || !space.id || space.id.length > 256 || ids.has(space.id)
          || !parseCreateSpaceInput(space) || !Number.isFinite(space.createdAtMs)) {
          throw new Error('Invalid Space catalog. Existing data was not overwritten.')
        }
        ids.add(space.id)
        return { ...space }
      })
    }
  }

  private commit(spaces: BrowserShellSpace[]): void {
    // Publish only after the atomic disk write succeeds.
    this.host.save({ version: 1, spaces: spaces.map(space => ({ ...space })) })
    this.spaces = spaces
  }

  private reconcile(): BrowserShellProfileRecord[] {
    const profiles = this.host.profiles().filter(profile => !profile.offTheRecord)
    const missing = profiles.filter(profile => !this.spaces.some(space => space.id === profile.id))
    if (missing.length) this.commit([...this.spaces, ...missing.map(profile => ({
      id: profile.id, profileId: profile.id, name: profile.name.trim().slice(0, 80) || 'Space',
      color: getProfileColorDefinition(profile.color).id, createdAtMs: profile.createdAtMs,
    }))])
    return profiles
  }

  list(): BrowserShellSpace[] {
    const profiles = new Set(this.reconcile().map(profile => profile.id))
    return this.spaces.filter(space => profiles.has(space.profileId))
      .sort((a, b) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id))
      .map(space => ({ ...space }))
  }

  get(id: string): BrowserShellSpace | null { return this.list().find(space => space.id === id) ?? null }

  create(input: CreateSpaceInput): BrowserShellSpace {
    const parsed = parseCreateSpaceInput(input)
    if (!parsed || !this.reconcile().some(profile => profile.id === parsed.profileId)) throw new Error('Choose an existing Profile and a Space name.')
    const id = `space-${(this.host.uuid ?? randomUUID)()}`
    if (this.spaces.some(space => space.id === id)) throw new Error('Space identity collision. Please try again.')
    const space: BrowserShellSpace = { ...parsed, id, createdAtMs: (this.host.now ?? Date.now)() }
    this.commit([...this.spaces, space])
    return { ...space }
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
    return this.list().map(space => ({ id: space.id, name: space.name,
      color: getProfileColorDefinition(space.color).hex, active: space.id === currentId }))
  }
}
