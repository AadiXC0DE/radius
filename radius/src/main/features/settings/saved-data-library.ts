import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import type { NativeSettingsAction } from '@shared/settings/types'
import type { SavedDataItem, SavedDataKind, SavedDataState } from './saved-data-settings'

type Action = Extract<NativeSettingsAction, { type: 'saved-data' }>
const empty = (kind: SavedDataKind): SavedDataState => ({ kind, items: [], busy: false, loaded: false, errors: [], query: '', page: 0 })

/** Ephemeral metadata only. Leaving cancels reads; stale completions cannot repopulate the library. */
export class SavedDataLibrary {
  state = empty('passwords')
  private request?: AbortController

  constructor(private readonly dependencies: {
    profiles: () => readonly BrowserShellProfileRecord[]
    read: (partition: string, kind: SavedDataKind, signal: AbortSignal) => Promise<Omit<SavedDataItem, 'profileId' | 'profileName'>[]>
  }) {}

  leave(): void {
    this.request?.abort()
    this.request = undefined
    this.state = empty(this.state.kind)
  }

  async handle(action: Action, refresh: () => void): Promise<void> {
    if (action.operation === 'search' || action.operation === 'page') {
      if (action.kind !== this.state.kind) return
      if (action.operation === 'search') {
        this.state.query = String(action.value ?? '').slice(0, 500)
        this.state.page = 0
      } else this.state.page = typeof action.page === 'number' && Number.isFinite(action.page) ? Math.max(0, Math.floor(action.page)) : 0
      refresh()
      return
    }
    this.leave()
    const request = this.request = new AbortController()
    this.state = { ...empty(action.kind), busy: true }
    refresh()
    // Only explicit Open/Refresh reaches native stores. Private profiles never join the global list.
    for (const profile of this.dependencies.profiles().filter(profile => !profile.offTheRecord)) {
      if (request.signal.aborted) return
      try {
        const items = await this.dependencies.read(profile.partition, action.kind, request.signal)
        if (request.signal.aborted) return
        this.state.items.push(...items.map(item => ({ ...item, id: `${profile.id}:${item.kind}:${item.id}`, profileId: profile.id, profileName: profile.name })))
      } catch {
        if (request.signal.aborted) return
        this.state.errors.push(`Couldn’t load saved items from ${profile.name}.`)
      }
      refresh()
    }
    if (request.signal.aborted) return
    this.state.items.sort((a, b) => a.title.localeCompare(b.title) || a.subtitle.localeCompare(b.subtitle) || a.profileName.localeCompare(b.profileName))
    this.state.busy = false
    this.state.loaded = true
    refresh()
  }
}
