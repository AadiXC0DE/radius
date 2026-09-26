import {
  searchProviderFromNativeEnginesInfo,
  type NativeSearchEnginesInfo,
  type SearchProvider,
} from '@shared/navigation/intent'

export type RendererWindowSearchProviderOwner = object

export interface RendererSearchProviderSearchApi {
  getEngines?: () => Promise<NativeSearchEnginesInfo | undefined>
  startListening?: () => void
  stopListening?: () => void
}

export interface RendererSearchProviderWebContents {
  readonly search?: RendererSearchProviderSearchApi
  addEventListener?: (type: string, listener: (event: Event) => void) => void
  removeEventListener?: (type: string, listener: (event: Event) => void) => void
}

export interface RendererWindowSearchProviderBinding {
  fallbackProvider: SearchProvider
  webContents: RendererSearchProviderWebContents | null | undefined
}

export interface RendererWindowSearchProviderSnapshot {
  providersByOwner: ReadonlyMap<RendererWindowSearchProviderOwner, SearchProvider>
  revision: number
}

type SearchEnginesChangedEvent = Event & {
  info?: NativeSearchEnginesInfo
}

type OwnerEntry = {
  fallbackProvider: SearchProvider
  owner: RendererWindowSearchProviderOwner
  provider: SearchProvider
  source: SourceEntry | null
  webContents: RendererSearchProviderWebContents | null
}

type SourceEntry = {
  eventListener: (event: Event) => void
  hasInfo: boolean
  info: NativeSearchEnginesInfo | null
  owners: Set<OwnerEntry>
  requestRevision: number
  search: Required<Pick<RendererSearchProviderSearchApi, 'getEngines'>> &
    RendererSearchProviderSearchApi
  webContents: RendererSearchProviderWebContents
}

const nativeListeningRefs = new WeakMap<RendererSearchProviderWebContents, number>()

function retainNativeSearchListener(
  webContents: RendererSearchProviderWebContents,
  search: RendererSearchProviderSearchApi,
): void {
  const count = nativeListeningRefs.get(webContents) ?? 0
  nativeListeningRefs.set(webContents, count + 1)
  if (count === 0) search.startListening?.()
}

function releaseNativeSearchListener(
  webContents: RendererSearchProviderWebContents,
  search: RendererSearchProviderSearchApi,
): void {
  const count = nativeListeningRefs.get(webContents) ?? 0
  if (count <= 1) {
    nativeListeningRefs.delete(webContents)
    search.stopListening?.()
    return
  }
  nativeListeningRefs.set(webContents, count - 1)
}

function providersEqual(left: SearchProvider, right: SearchProvider): boolean {
  return left.id === right.id &&
    left.name === right.name &&
    left.searchUrlTemplate === right.searchUrlTemplate
}

/**
 * Renderer-window owner of native search-provider observation.
 *
 * Surface owners publish only their current WebContents and profile fallback.
 * The service shares the native listener for surfaces backed by the same
 * WebContents, resolves native snapshots independently against each owner's
 * fallback, and fences reads that finish after a retarget or release.
 */
export class RendererWindowSearchProviderService {
  private readonly entries = new Map<RendererWindowSearchProviderOwner, OwnerEntry>()
  private readonly listeners = new Set<() => void>()
  private readonly sources = new Map<RendererSearchProviderWebContents, SourceEntry>()
  private snapshot: RendererWindowSearchProviderSnapshot = {
    providersByOwner: new Map(),
    revision: 0,
  }

  readonly getSnapshot = (): RendererWindowSearchProviderSnapshot => this.snapshot

  readonly getProvider = (
    owner: RendererWindowSearchProviderOwner,
  ): SearchProvider | null => this.entries.get(owner)?.provider ?? null

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  update(
    owner: RendererWindowSearchProviderOwner,
    binding: RendererWindowSearchProviderBinding,
  ): SearchProvider {
    const webContents = binding.webContents ?? null
    let entry = this.entries.get(owner)

    if (!entry) {
      entry = {
        fallbackProvider: binding.fallbackProvider,
        owner,
        provider: binding.fallbackProvider,
        source: null,
        webContents,
      }
      this.entries.set(owner, entry)
      this.attach(entry)
      this.publish()
      return entry.provider
    }

    const targetChanged = entry.webContents !== webContents
    const fallbackChanged = !providersEqual(entry.fallbackProvider, binding.fallbackProvider)
    if (!targetChanged && !fallbackChanged) return entry.provider

    if (targetChanged) this.detach(entry)
    entry.webContents = webContents
    entry.fallbackProvider = binding.fallbackProvider
    entry.provider = binding.fallbackProvider

    if (targetChanged) {
      this.attach(entry)
    } else if (entry.source?.hasInfo) {
      entry.provider = searchProviderFromNativeEnginesInfo(
        entry.source.info,
        entry.fallbackProvider,
      )
    }

    this.publish()
    if (!targetChanged && fallbackChanged && entry.source) {
      void this.refresh(entry.source)
    }
    return entry.provider
  }

  release(owner: RendererWindowSearchProviderOwner): boolean {
    const entry = this.entries.get(owner)
    if (!entry) return false
    this.entries.delete(owner)
    this.detach(entry)
    this.publish()
    return true
  }

  dispose(): void {
    if (this.entries.size === 0) {
      this.listeners.clear()
      return
    }
    for (const entry of this.entries.values()) this.detach(entry)
    this.entries.clear()
    this.publish()
    this.listeners.clear()
  }

  private attach(entry: OwnerEntry): void {
    const webContents = entry.webContents
    const search = webContents?.search
    if (!webContents || !search?.getEngines) return

    let source = this.sources.get(webContents)
    if (!source) {
      const newSource: SourceEntry = {
        eventListener: (event) => this.handleChangedEvent(newSource, event),
        hasInfo: false,
        info: null,
        owners: new Set(),
        requestRevision: 0,
        search: search as SourceEntry['search'],
        webContents,
      }
      source = newSource
      this.sources.set(webContents, source)
      webContents.addEventListener?.('search-engines-changed', source.eventListener)
      retainNativeSearchListener(webContents, search)
    }

    source.owners.add(entry)
    entry.source = source
    if (source.hasInfo) {
      entry.provider = searchProviderFromNativeEnginesInfo(source.info, entry.fallbackProvider)
    }
    void this.refresh(source)
  }

  private detach(entry: OwnerEntry): void {
    const source = entry.source
    entry.source = null
    if (!source) return
    source.owners.delete(entry)
    if (source.owners.size > 0) return

    source.requestRevision += 1
    this.sources.delete(source.webContents)
    source.webContents.removeEventListener?.('search-engines-changed', source.eventListener)
    releaseNativeSearchListener(source.webContents, source.search)
  }

  private handleChangedEvent(source: SourceEntry, event: Event): void {
    const info = (event as SearchEnginesChangedEvent).info
    if (info) {
      this.applyInfo(source, info)
      return
    }
    void this.refresh(source)
  }

  private async refresh(source: SourceEntry): Promise<void> {
    const requestRevision = ++source.requestRevision
    try {
      const info = await source.search.getEngines()
      if (!this.isCurrentRequest(source, requestRevision) || !info) return
      this.applyInfo(source, info)
    } catch {
      if (!this.isCurrentRequest(source, requestRevision)) return
      source.hasInfo = false
      source.info = null
      this.updateSourceOwners(source)
    }
  }

  private isCurrentRequest(source: SourceEntry, requestRevision: number): boolean {
    return this.sources.get(source.webContents) === source &&
      source.requestRevision === requestRevision
  }

  private applyInfo(source: SourceEntry, info: NativeSearchEnginesInfo): void {
    if (this.sources.get(source.webContents) !== source) return
    source.requestRevision += 1
    source.hasInfo = true
    source.info = info
    this.updateSourceOwners(source)
  }

  private updateSourceOwners(source: SourceEntry): void {
    let changed = false
    for (const entry of source.owners) {
      const provider = source.hasInfo
        ? searchProviderFromNativeEnginesInfo(source.info, entry.fallbackProvider)
        : entry.fallbackProvider
      if (providersEqual(entry.provider, provider)) continue
      entry.provider = provider
      changed = true
    }
    if (changed) this.publish()
  }

  private publish(): void {
    this.snapshot = {
      providersByOwner: new Map(
        Array.from(this.entries, ([owner, entry]) => [owner, entry.provider]),
      ),
      revision: this.snapshot.revision + 1,
    }
    for (const listener of this.listeners) listener()
  }
}

export const rendererWindowSearchProviderService =
  new RendererWindowSearchProviderService()
