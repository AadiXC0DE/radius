import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { app, net, session } from 'electron'
import { getWorkOSAuthAccessToken, getWorkOSAuthSession, isWorkOSAuthConfigured } from '@main/lib/workos-auth'
import { SecureJsonStore } from '@main/lib/storage/secure-json-store'
import { writeJsonAtomic } from '@main/lib/encoding/safe-utf8'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { getRadiusConfig } from '@main/features/settings/radius-config'
import { createProfile, prepareProfileBuiltIns } from '@main/features/profiles/import/create-or-import-profile'
import { readTabSessionWindows } from '@main/features/tabs/tab-session-store'
import { isProfileColorId } from '@shared/profiles/palette'
import { getSearchProviderById, type SearchProvider } from '@shared/navigation/intent'
import type { SyncRequest, SyncResponse } from '../../../../../packages/contracts/src/browser-sync'
import { SyncEngine, type SyncAdapter, type SyncEngineState } from './sync-engine'
import { createBookmarkSyncAdapter, portableSyncUrl, requireSyncBookmarkSession } from './sync-bookmarks'
import { generateSyncSecret, syncKeyId } from './sync-crypto'
import { readSyncMap, type SyncValues } from './sync-model'

export type SyncCategory = 'preferences' | 'bookmarks' | 'tabs'
type Keys = { secret: string; deviceSecret: string }
export type SyncLocalState = {
  version: 1
  enabled: boolean
  account: string
  categories: Record<SyncCategory, boolean>
  profiles: Record<string, string>
  revoked?: boolean
  engine: SyncEngineState
}
export type SyncRecovery = { format: 'radius-sync-recovery'; version: 1; account: string; key: string }
export type BrowserSyncStatus = {
  signedIn: boolean
  enabled: boolean
  busy: boolean
  error?: string
  state?: SyncLocalState
}
const errorMessages: Record<string, string> = {
  sync_unavailable: 'Sync is not enabled on this server yet.',
  storage_not_configured: 'Sync storage is not configured on this server.',
  already_initialized: 'This account already has sync. Connect using your recovery file.',
  wrong_recovery_key: 'The recovery file does not match this account’s sync key.',
  not_initialized: 'This account has not enabled sync yet.',
  device_revoked: 'This device has been removed from sync.',
  device_unauthorized: 'This device is no longer authorized to sync.',
  unauthorized: 'Sign in again to resume sync.',
  storage_limit: 'Sync storage limit reached. Existing data is safe.',
  device_limit: 'This account has reached the sync device limit.',
}
const accountSuffix = (account: string) => createHash('sha256').update(account).digest('hex')
function statePath(account: string) { return join(app.getPath('userData'), `browser-sync-${accountSuffix(account)}.json`) }
function keyStore(account: string) {
  return new SecureJsonStore<Keys>({ fileName: `browser-sync-key-${accountSuffix(account)}.json`, validate: (value): value is Keys => {
    if (!value || typeof value !== 'object') return false
    const keys = value as Keys
    return /^[A-Za-z0-9_-]{43}$/.test(keys.secret) && /^[A-Za-z0-9_-]{43}$/.test(keys.deviceSecret)
  } })
}
function enrollmentStore(account: string) {
  return new SecureJsonStore<Keys & { deviceId: string }>({ fileName: `browser-sync-enrollment-${accountSuffix(account)}.json`, validate: (value): value is Keys & { deviceId: string } => {
    if (!value || typeof value !== 'object') return false
    const pending = value as Keys & { deviceId: string }
    return /^[A-Za-z0-9_-]{43}$/.test(pending.secret) && /^[A-Za-z0-9_-]{43}$/.test(pending.deviceSecret) && /^[A-Za-z0-9_-]{16,96}$/.test(pending.deviceId)
  } })
}
export function isBrowserSyncConfigured(): boolean {
  if (process.env.RADIUS_BROWSER_SYNC_ENABLED === '0' || !isWorkOSAuthConfigured()) return false
  const env = (import.meta as ImportMeta & { env?: Record<string, string> }).env
  return Boolean(env?.MAIN_VITE_INSPECTOR_API_BASE_URL?.trim())
}

function endpoint(): string {
  if (!isBrowserSyncConfigured()) throw new Error('Sync backend URL is not configured')
  const env = (import.meta as ImportMeta & { env?: Record<string, string> }).env
  const base = env?.MAIN_VITE_INSPECTOR_API_BASE_URL
  if (!base) throw new Error('Sync backend URL is not configured')
  const url = new URL(`${base.replace(/\/$/, '')}/api/browser-sync`)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !app.isPackaged)) throw new Error('Sync requires HTTPS')
  return url.href
}

export class BrowserSyncService {
  private generation = 0
  private state?: SyncLocalState
  private keys?: Keys
  private account?: string
  private error?: string
  private busy = false
  private tail: Promise<unknown> = Promise.resolve()
  private timer?: ReturnType<typeof setTimeout>
  private running = false
  private discoveryFailures = 0
  private failures = 0
  private listeners = new Set<() => void>()
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private notify() { for (const listener of this.listeners) listener() }
  status(): BrowserSyncStatus { return { signedIn: Boolean(this.account), enabled: this.state?.enabled ?? false, busy: this.busy, error: this.error, state: this.state } }
  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation)
    this.tail = result.catch(() => {})
    return result
  }
  private save(state = this.state) { if (state) writeJsonAtomic(statePath(state.account), state, { space: 0 }) }
  private async identify(): Promise<string | undefined> {
    const auth = await getWorkOSAuthSession({ rejectIfUnavailable: true })
    return auth.authenticated && auth.user ? `workos:${auth.user.id}` : undefined
  }
  /** Invalidate in-flight work synchronously, before awaiting the auth refresh. */
  accountChanged(): void {
    const generation = ++this.generation
    if (this.timer) clearTimeout(this.timer)
    this.account = undefined; this.state = undefined; this.keys = undefined
    if (!isBrowserSyncConfigured()) {
      this.error = undefined
      this.notify()
      return
    }
    void this.serialize(async () => {
      if (!this.running || this.generation !== generation) return
      const account = await this.identify()
      if (!this.running || this.generation !== generation) return
      this.account = account
      this.state = undefined
      this.keys = undefined
      this.error = undefined
      if (this.account) {
        try {
          const state = JSON.parse(await fs.readFile(statePath(this.account), 'utf8')) as SyncLocalState
          if (!this.running || this.generation !== generation) return
          if (state.version !== 1 || state.account !== this.account || state.engine.account !== this.account) throw new Error('Invalid local sync state')
          this.state = state
          if (state.enabled) {
            const keys = await keyStore(this.account).load() ?? undefined
            if (!this.running || this.generation !== generation) return
            this.keys = keys
            if (!this.keys) throw new Error('Sync recovery key is unavailable; reconnect using your recovery file')
          }
        } catch (error) {
          if (!this.running || this.generation !== generation) return
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.error = error instanceof Error ? error.message : 'Unable to load sync state'
          if (this.state?.enabled && !this.keys) { this.notify(); this.retryDiscovery(generation); return }
        }
      }
      this.discoveryFailures = 0
      this.notify()
      this.schedule(1_000)
    }).catch(() => {
      if (!this.running || this.generation !== generation) return
      this.error = 'Unable to read the Radius account. Sync is paused; retrying automatically.'
      this.notify(); this.retryDiscovery(generation)
    })
  }
  private retryDiscovery(generation: number) {
    if (!this.running || this.generation !== generation) return
    if (this.timer) clearTimeout(this.timer)
    const delay = Math.min(1_000 * 2 ** Math.min(this.discoveryFailures++, 6), 60_000)
    this.timer = setTimeout(() => { if (this.running && this.generation === generation) this.accountChanged() }, delay)
    this.timer.unref()
  }
  start(): void {
    if (!isBrowserSyncConfigured()) { this.running = false; return }
    this.running = true; this.accountChanged()
  }
  stop(): void { this.running = false; ++this.generation; if (this.timer) clearTimeout(this.timer) }
  private schedule(delay = 30_000) {
    if (this.timer) clearTimeout(this.timer)
    if (!this.running || !this.state?.enabled || !this.keys) return
    this.timer = setTimeout(() => { void this.syncNow() }, delay)
    this.timer.unref()
  }
  private async send(account: string, request: SyncRequest, generation: number): Promise<SyncResponse> {
    if (this.generation !== generation || await this.identify() !== account) throw new Error('Sync account changed; operation stopped')
    const token = await getWorkOSAuthAccessToken()
    if (!token || this.generation !== generation || await this.identify() !== account) throw new Error('Sign in again to resume sync')
    // Use the same proxy/PAC/trusted-CA-aware network stack as Radius sign-in.
    const response = await net.fetch(endpoint(), {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(request), signal: AbortSignal.timeout(20_000), redirect: 'error',
    })
    if (this.generation !== generation) throw new Error('Sync account changed; operation stopped')
    const body = await response.json()
    if (!response.ok) {
      if (body.error === 'device_revoked' || body.error === 'device_unauthorized') {
        if (this.state?.account === account) { this.state.enabled = false; this.state.revoked = true; this.save() }
      }
      throw new Error(errorMessages[body.error] ?? 'Sync could not reach the server. Your local changes are safe.')
    }
    return body as SyncResponse
  }
  async recovery(mode: 'create' | 'join', recovery?: SyncRecovery): Promise<SyncRecovery> {
    return this.serialize(async () => {
      const account = await this.identify()
      if (!account) throw new Error('Sign in to your Radius account first')
      if (mode === 'join' && !recovery) throw new Error('Choose a recovery file')
      if (recovery && (recovery.format !== 'radius-sync-recovery' || recovery.version !== 1 || recovery.account !== account)) throw new Error('This recovery file belongs to a different Radius account')
      const secret = recovery?.key ?? generateSyncSecret()
      syncKeyId(secret)
      return { format: 'radius-sync-recovery', version: 1, account, key: secret }
    })
  }
  async enroll(mode: 'create' | 'join', recovery: SyncRecovery): Promise<void> {
    return this.serialize(async () => {
      const account = await this.identify()
      if (!account || account !== recovery.account) throw new Error('Sync account changed; try again')
      syncKeyId(recovery.key)
      const generation = this.generation
      const prior = this.state?.account === account ? this.state : undefined
      const previousKeys = await keyStore(account).load()
      const staged = await enrollmentStore(account).load()
      const reuse = prior && !prior.revoked && previousKeys?.secret === recovery.key
      const pending = reuse ? { ...previousKeys, deviceId: prior.engine.deviceId }
        : staged?.secret === recovery.key ? staged : { secret: recovery.key, deviceSecret: generateSyncSecret(), deviceId: randomUUID() }
      const keys: Keys = { secret: pending.secret, deviceSecret: pending.deviceSecret }
      const state: SyncLocalState = reuse ? prior : {
        version: 1, account, enabled: false, categories: { preferences: true, bookmarks: false, tabs: false }, profiles: {},
        engine: { version: 1, account, deviceId: pending.deviceId, cursor: 0, documents: {}, devices: [] },
      }
      // Stage separately: a wrong recovery file or failed network request must
      // never replace the working account's keys or queue. A lost reply retries
      // the same staged identity. Enrollment itself uploads no browsing data.
      await enrollmentStore(account).save(pending)
      await this.send(account, { version: 1, action: mode, keyId: syncKeyId(keys.secret), deviceId: state.engine.deviceId, deviceSecret: keys.deviceSecret }, generation)
      if (this.generation !== generation) throw new Error('Sync account changed; try again')
      await keyStore(account).save(keys)
      if (this.generation !== generation) throw new Error('Sync account changed; try again')
      this.account = account; this.keys = keys; this.state = state; state.enabled = true
      this.error = undefined; this.save(); this.notify(); this.schedule(1)
      await enrollmentStore(account).clear()
    })
  }
  async pause(): Promise<void> {
    ++this.generation
    if (this.timer) clearTimeout(this.timer)
    return this.serialize(async () => { if (this.state) { this.state.enabled = false; this.save() }; this.notify() })
  }
  async resume(): Promise<void> {
    return this.serialize(async () => {
      if (!this.state || await this.identify() !== this.state.account) throw new Error('Connect sync first')
      this.keys = await keyStore(this.state.account).load() ?? undefined
      if (!this.keys) throw new Error('Reconnect with your recovery file')
      this.state.enabled = true; this.error = undefined; this.save(); this.notify(); this.schedule(1)
    })
  }
  async setCategory(category: SyncCategory, enabled: boolean): Promise<void> {
    return this.serialize(async () => {
      if (!this.state || !['preferences', 'bookmarks', 'tabs'].includes(category)) return
      if (enabled && category === 'bookmarks') requireSyncBookmarkSession(session.defaultSession)
      this.state.categories[category] = enabled
      if (!enabled && category === 'preferences') {
        for (const [id, doc] of Object.entries(this.state.engine.documents)) {
          if (!id.startsWith('profile:') || doc.revision !== 0) continue
          doc.map.cells = Object.fromEntries(Object.entries(doc.map.cells).filter(([key]) => key === 'name'))
          doc.applied = Object.hasOwn(doc.applied, 'name') ? { name: doc.applied.name } : {}
          delete doc.pending
        }
      }
      this.save(); this.notify(); this.schedule(1)
    })
  }
  async publishProfile(localId: string): Promise<void> {
    return this.serialize(async () => {
      const profile = getProfileRegistry().getProfile(localId)
      if (!this.state || !profile || profile.offTheRecord) throw new Error('Select a regular profile')
      this.state.profiles[localId] ??= randomUUID()
      this.save(); this.notify(); this.schedule(1)
    })
  }
  async unlinkProfile(localId: string): Promise<void> {
    return this.serialize(async () => { if (this.state) { delete this.state.profiles[localId]; this.save(); this.notify() } })
  }
  async linkProfile(localId: string, remoteId: string): Promise<void> {
    return this.serialize(async () => {
      const profile = getProfileRegistry().getProfile(localId)
      if (!this.state || !profile || profile.offTheRecord || this.state.profiles[localId]
        || Object.values(this.state.profiles).includes(remoteId) || !this.state.engine.documents[`profile:${remoteId}`]) throw new Error('Profile cannot be connected')
      this.state.profiles[localId] = remoteId
      this.save(); this.notify(); this.schedule(1)
    })
  }
  async exportRecovery(): Promise<SyncRecovery> {
    return this.serialize(async () => {
      if (!this.account || await this.identify() !== this.account) throw new Error('Sign in first')
      const keys = this.keys ?? await keyStore(this.account).load()
      if (!keys) throw new Error('No recovery key is available on this device')
      return { format: 'radius-sync-recovery', version: 1, account: this.account, key: keys.secret }
    })
  }
  async downloadProfile(remoteId: string): Promise<void> {
    return this.serialize(async () => {
      const state = this.state
      const generation = this.generation
      const doc = state?.engine.documents[`profile:${remoteId}`]
      if (!state || !doc || Object.values(state.profiles).includes(remoteId)) return
      const values = readSyncMap(doc.map)
      const profile = createProfile({ name: typeof values.name === 'string' ? values.name.slice(0, 200) : 'Synced Profile' })
      state.profiles[profile.id] = remoteId
      // New-device defaults are not edits to the downloaded preferences.
      const adapter = this.preferenceAdapter(profile.id)
      doc.applied = await adapter.capture()
      if (this.generation !== generation) throw new Error('Sync account changed; try again')
      await adapter.apply(values)
      doc.applied = await adapter.capture()
      this.save(); this.notify()
      await prepareProfileBuiltIns(profile)
      this.schedule(1)
    })
  }
  async revoke(deviceId: string): Promise<void> {
    return this.serialize(async () => {
      const state = this.state, keys = this.keys
      if (!state || !keys) return
      const response = await this.send(state.account, { version: 1, action: 'revoke', deviceId: state.engine.deviceId, deviceSecret: keys.deviceSecret, targetDeviceId: deviceId, cursor: state.engine.cursor }, this.generation)
      state.engine.devices = response.devices
      if (deviceId === state.engine.deviceId) { state.enabled = false; state.revoked = true }
      this.save(); this.notify()
    })
  }
  private preferenceAdapter(localId: string): SyncAdapter {
    const remoteId = this.state?.profiles[localId]
    const applied = remoteId ? this.state?.engine.documents[`profile:${remoteId}`]?.applied.search_provider : undefined
    let sharedSearchProvider = typeof applied === 'string' ? getSearchProviderById(applied)?.id ?? null : null
    const excludedSearchProvider = (provider: Partial<SearchProvider> | null | undefined) => {
      const builtIn = getSearchProviderById(provider?.id)
      return Boolean(provider && (!builtIn || (provider.searchUrlTemplate && provider.searchUrlTemplate !== builtIn.searchUrlTemplate)))
    }
    return {
      capture: async () => {
        const profile = getProfileRegistry().getProfile(localId)
        if (!profile || profile.offTheRecord) throw new Error('Profile is unavailable')
        return { name: profile.name, color: profile.color ?? null,
          search_provider: excludedSearchProvider(profile.searchProvider) ? sharedSearchProvider : getSearchProviderById(profile.searchProvider?.id)?.id ?? null }
      },
      apply: async values => {
        const profile = getProfileRegistry().getProfile(localId)
        if (!profile || profile.offTheRecord) throw new Error('Profile is unavailable')
        const changes: Array<{ path: string[]; value: unknown }> = []
        if (typeof values.name === 'string' && values.name.trim() && values.name.length <= 200) changes.push({ path: ['profiles', localId, 'name'], value: values.name })
        if (typeof values.color === 'string' && isProfileColorId(values.color)) changes.push({ path: ['profiles', localId, 'color'], value: values.color })
        else if (values.color === undefined) changes.push({ path: ['profiles', localId, 'color'], value: undefined })
        // Only a supported preference key, never whole TOML or machine paths.
        if (excludedSearchProvider(profile.searchProvider)) {
          // Preserve the local-only setting and track the shared baseline so
          // neither clearing it nor echoing an old built-in becomes an edit.
          sharedSearchProvider = typeof values.search_provider === 'string' ? getSearchProviderById(values.search_provider)?.id ?? null : null
        } else if (typeof values.search_provider === 'string') {
          const provider = getSearchProviderById(values.search_provider)
          if (provider) changes.push({ path: ['profiles', localId, 'search_provider'], value: provider })
        }
        else if (values.search_provider === undefined) changes.push({ path: ['profiles', localId, 'search_provider'], value: undefined })
        if (changes.length) getRadiusConfig().update(changes)
      },
    }
  }
  private adapters(state: SyncLocalState): Map<string, SyncAdapter> {
    const adapters = new Map<string, SyncAdapter>()
    adapters.set(`device:${state.engine.deviceId}`, { capture: async () => ({ name: hostname().slice(0, 100), platform: process.platform }), apply: async () => {} })
    for (const [localId, remoteId] of Object.entries(state.profiles)) {
      const profile = getProfileRegistry().getProfile(localId)
      if (!profile || profile.offTheRecord) continue
      if (state.categories.preferences) adapters.set(`profile:${remoteId}`, this.preferenceAdapter(localId))
      else {
        // A connected profile needs an initial display name even when preference
        // syncing is off. Freeze that manifest; do not apply remote preferences.
        const manifest = state.engine.documents[`profile:${remoteId}`]?.applied ?? { name: profile.name }
        adapters.set(`profile:${remoteId}`, { canUpload: (state.engine.documents[`profile:${remoteId}`]?.revision ?? 0) === 0, capture: async () => manifest, apply: async () => {} })
      }
      if (state.categories.bookmarks) {
        const ses = requireSyncBookmarkSession(session.fromPartition(profile.partition))
        adapters.set(`bookmarks:${remoteId}`, createBookmarkSyncAdapter(ses))
      }
      if (state.categories.tabs) adapters.set(`tabs:${state.engine.deviceId}:${remoteId}`, {
        capture: async (): Promise<SyncValues> => ({ tabs: readTabSessionWindows(localId).flatMap(window => window.tabs)
          .filter(tab => portableSyncUrl(tab.url)).slice(0, 500).map(tab => ({ url: tab.url, title: typeof tab.title === 'string' ? tab.title.slice(0, 300) : tab.url })) }),
        apply: async () => {}, // Remote windows never drive local tabs.
      })
    }
    // Disabling tab sharing clears this device's previously advertised lists.
    for (const id of Object.keys(state.engine.documents)) {
      if (id.startsWith(`tabs:${state.engine.deviceId}:`) && !adapters.has(id)) adapters.set(id, { capture: async () => ({ tabs: [] }), apply: async () => {} })
    }
    return adapters
  }
  syncNow(): Promise<void> {
    return this.serialize(async () => {
      const state = this.state, keys = this.keys, generation = this.generation
      if (!state?.enabled || !keys || this.account !== state.account) return
      this.busy = true; this.notify()
      let more = false
      try {
        more = await new SyncEngine({ state: state.engine, secret: keys.secret, deviceSecret: keys.deviceSecret,
          save: async () => { this.save(state) }, send: request => this.send(state.account, request, generation),
          isCurrent: () => this.generation === generation && this.account === state.account && state.enabled,
          adapters: () => this.adapters(state),
        }).exchange()
        this.error = undefined; this.failures = 0
      } catch (error) {
        if (this.generation === generation) this.error = error instanceof Error ? error.message : 'Sync failed; your local changes are safe'
        this.failures++
      } finally {
        this.busy = false; this.notify()
        if (this.generation === generation) this.schedule(this.failures ? Math.min(30_000 * 2 ** this.failures, 900_000) : more ? 1_000 : 30_000)
      }
    })
  }
}
export const browserSync = new BrowserSyncService()
