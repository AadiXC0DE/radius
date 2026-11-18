import { readFileSync, rmSync } from 'node:fs'
import { writeJsonAtomic } from '@main/lib/encoding/safe-utf8'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import type { BrowserShellSpace } from '@shared/profiles/spaces'
import { canRetireNuxBootstrapProfile } from './nux-bootstrap-profile'

type Identity = Pick<BrowserShellProfileRecord, 'id' | 'createdAtMs'>
export type NuxBootstrapRecord = {
  version: 1
  owner: Identity
  imports: Identity[]
  completed: boolean
  /** Written before either catalog is changed; permits recovery of a partial cleanup. */
  retiring: boolean
}

function identity(value: unknown): value is Identity {
  if (!value || typeof value !== 'object') return false
  const item = value as Identity
  return typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 256 &&
    typeof item.createdAtMs === 'number' && Number.isFinite(item.createdAtMs) && item.createdAtMs > 0
}

/** Lives in userData, not shared preferences. Unmarked legacy profiles are never adopted. */
export class NuxBootstrapStore {
  constructor(private readonly path: string) {}

  read(): NuxBootstrapRecord | null {
    try {
      const data = JSON.parse(readFileSync(this.path, 'utf8')) as NuxBootstrapRecord
      if (data?.version !== 1 || !identity(data.owner) || !Array.isArray(data.imports) ||
        !data.imports.every(identity) || data.imports.some(item => item.id === data.owner.id) ||
        typeof data.completed !== 'boolean' || typeof data.retiring !== 'boolean' ||
        (data.retiring && !data.completed)) throw new Error('Invalid onboarding profile ownership record.')
      return data
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      // Fail closed: corrupt ownership can never authorize profile deletion.
      throw error
    }
  }

  own(profile: Identity): void {
    if (this.read()) throw new Error('Onboarding already owns a temporary profile.')
    this.write({ version: 1, owner: { id: profile.id, createdAtMs: profile.createdAtMs }, imports: [], completed: false, retiring: false })
  }

  imported(profiles: readonly Identity[]): void {
    const state = this.read()
    if (!state || state.completed) return
    this.write({ ...state, imports: profiles.filter(profile => profile.id !== state.owner.id)
      .map(profile => ({ id: profile.id, createdAtMs: profile.createdAtMs })) })
  }

  complete(): void {
    const state = this.read()
    if (!state) return
    // Start Fresh intentionally keeps the bootstrap profile as the user's profile.
    if (!state.imports.length) { this.clear(); return }
    this.write({ ...state, completed: true })
  }

  write(state: NuxBootstrapRecord): void { writeJsonAtomic(this.path, state, { space: 2 }) }
  clear(): void { rmSync(this.path, { force: true }) }
}

export type BootstrapRecoveryDeps = {
  profile(id: string): BrowserShellProfileRecord | null
  /** Raw catalog, including orphaned entries after a partial profile removal. */
  spaces(): readonly BrowserShellSpace[]
  sessions: (id: string) => Parameters<typeof canRetireNuxBootstrapProfile>[0]['sessions']
  canClose: (id: string) => boolean
  close: (id: string) => Promise<boolean>
  selectDefault: (id: string) => void
  removeProfile: (id: string) => void
  removeSpace: (id: string) => void
}

/** Retryable across close vetoes, crashes and catalog write failures. Never deletes partition data. */
export async function recoverNuxBootstrapProfile(store: NuxBootstrapStore, activeProfileId: string | null,
  deps: BootstrapRecoveryDeps): Promise<'none' | 'retained' | 'retired'> {
  const state = store.read()
  if (!state?.completed) return 'none'
  const destination = activeProfileId ? deps.profile(activeProfileId) : null
  const validDestination = () => !!destination && state.imports.some(item => item.id === destination.id &&
    item.createdAtMs === destination.createdAtMs) && deps.profile(destination.id)?.createdAtMs === destination.createdAtMs &&
    deps.spaces().some(space => space.profileId === destination.id)
  if (!destination || !validDestination()) return 'retained'
  const ownedSpaces = () => deps.spaces().filter(space => space.profileId === state.owner.id || space.id === state.owner.id)
  const eligible = () => {
    if (!validDestination() || !deps.canClose(state.owner.id)) return false
    const profile = deps.profile(state.owner.id)
    const spaces = ownedSpaces()
    if (!profile) {
      // Only a previously authorized cleanup may finish an orphaned Space removal.
      return state.retiring && spaces.every(space => space.id === state.owner.id &&
        space.profileId === state.owner.id && space.createdAtMs === state.owner.createdAtMs &&
        space.name === 'Default' && !space.look && !space.icon && !space.importOrigin)
    }
    return canRetireNuxBootstrapProfile({ candidate: state.owner, profile, spaces,
      sessions: deps.sessions(profile.id), importedProfileIds: state.imports.map(item => item.id), activeProfileId })
  }
  if (!eligible()) return 'retained'
  if (deps.profile(state.owner.id) && !await deps.close(state.owner.id)) return 'retained'
  if (!eligible()) return 'retained'
  state.retiring = true
  store.write(state)
  deps.selectDefault(destination.id)
  if (deps.profile(state.owner.id)) deps.removeProfile(state.owner.id)
  deps.removeSpace(state.owner.id)
  store.clear()
  return 'retired'
}
