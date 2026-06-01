import { promises as fs } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

import { refreshAccessToken, WorkOSRefreshError, type RefreshedTokens } from './workos-config.ts'

// Lazy CJS require so tests (running under plain `node:test` outside an
// Electron process) can install dep overrides via
// `__setStorageDepsForTesting()` without ever triggering this load. Inside
// Electron, `require('electron')` returns the Electron API object with
// `app` / `safeStorage` properties; outside Electron it returns a string
// path, which is fine because production deps are never invoked in tests.
const requireFromHere = createRequire(import.meta.url)
let _electron: typeof import('electron') | null = null
function getElectron(): typeof import('electron') {
  if (!_electron) _electron = requireFromHere('electron') as typeof import('electron')
  return _electron
}

// Test seam: in production these bindings are the electron globals + the
// real refresh fetch. Tests inject lightweight stubs via
// `__setStorageDepsForTesting()` so the suite can run under plain `node:test`
// (no Electron, no network) without forking the storage module.
interface StorageDeps {
  appGetPath(name: 'userData'): string
  isEncryptionAvailable(): boolean
  encryptString(plaintext: string): Buffer
  decryptString(ciphertext: Buffer): string
  refresh(refreshToken: string): Promise<RefreshedTokens>
}

const productionDeps: StorageDeps = {
  appGetPath: (name) => getElectron().app.getPath(name),
  isEncryptionAvailable: () => getElectron().safeStorage.isEncryptionAvailable(),
  encryptString: (plaintext) => getElectron().safeStorage.encryptString(plaintext),
  decryptString: (ciphertext) => getElectron().safeStorage.decryptString(ciphertext),
  refresh: (token) => refreshAccessToken(token),
}

let deps: StorageDeps = productionDeps

/** @internal Test-only: swap (or restore) the electron + network bindings. */
export function __setStorageDepsForTesting(overrides: Partial<StorageDeps> | null): void {
  deps = overrides === null ? productionDeps : { ...productionDeps, ...overrides }
}

/** @internal Test-only: reset all module-level mutable state. */
export function __resetStorageStateForTesting(): void {
  cachedTokens = null
  cacheLoaded = false
  lastTokenReadFailure = null
  lastTokenReadAttemptAt = 0
  cachedState = null
  inflightRefresh = null
  cancelProactiveRefresh()
  listeners.clear()
}

// Persistent WorkOS token store for browser-shell. Tokens are encrypted
// with Electron's `safeStorage` (OS-level keychain) and written to a
// JSON-shaped file under `userData`. We deliberately avoid the legacy
// keytar/file migrations the inspector desktop app carries — browser-
// shell never had earlier storage formats so a single safeStorage path
// is enough.

const TOKEN_FILE_NAME = 'workos-tokens.enc'

export interface StoredWorkOSTokens {
  accessToken: string
  refreshToken: string
  expiresAt: number
  sessionId?: string
  user?: {
    id: string
    email: string
    firstName?: string
    lastName?: string
    name?: string
  }
}

export type WorkOSAccessTokenState =
  | { authenticated: true; accessToken: string; reason: 'valid' | 'refreshed' }
  | {
      authenticated: false
      accessToken: null
      reason: 'no-stored-tokens' | 'token-store-unreadable' | 'refresh-token-missing' | 'refresh-failed' | 'refresh-expired'
      message?: string
    }

interface NewTokens {
  accessToken: string
  refreshToken: string
  expiresIn: number
  sessionId?: string
  user?: {
    id: string
    email: string
    firstName?: string
    lastName?: string
  }
}

let cachedTokens: StoredWorkOSTokens | null = null
let cacheLoaded = false
let lastTokenReadFailure: string | null = null
// Timestamp of the last attempted disk read. Used to throttle retries when
// `readFromDisk` keeps failing (e.g. permanently broken keychain) so we
// don't busy-loop the keychain on every consumer call.
let lastTokenReadAttemptAt = 0
const TOKEN_READ_RETRY_INTERVAL_MS = 30_000

// Short-TTL cache of the last `getWorkOSAccessTokenState()` result so a burst
// of consumers on the same keypress (chat-title + turn-auth) collapses to
// a single refresh / disk read instead of hammering
// the storage and the backend in lockstep.
const STATE_CACHE_TTL_MS = 10_000
let cachedState: { state: WorkOSAccessTokenState; timestamp: number } | null = null

// Singleflight guard around the refresh branch. When the access token is
// expired and multiple consumers race a refresh, every concurrent caller
// would otherwise post the same refresh token to /api/auth/workos/refresh.
// WorkOS rotates refresh tokens on use, so the second post returns
// `invalid_grant` and used to trigger `clearStoredWorkOSTokens` — silently
// signing the user out moments after a successful refresh. Sharing a single
// in-flight promise eliminates the race entirely.
let inflightRefresh: Promise<WorkOSAccessTokenState> | null = null

// Background timer scheduled at half the access token's lifetime so the
// renderer never has to wait on a synchronous refresh during a chat send.
let proactiveRefreshTimer: NodeJS.Timeout | null = null
const PROACTIVE_REFRESH_MIN_MS = 60_000

const listeners = new Set<() => void>()

function tokenFilePath(): string {
  return join(deps.appGetPath('userData'), TOKEN_FILE_NAME)
}

function notifyChange(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      // Listeners must not throw across the boundary.
    }
  }
}

/** Subscribe to token-store changes (login / logout / refresh). */
export function onWorkOSTokensChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function deserialize(plaintext: string): StoredWorkOSTokens | null {
  try {
    const parsed = JSON.parse(plaintext) as StoredWorkOSTokens
    if (typeof parsed?.accessToken !== 'string') return null
    if (typeof parsed?.refreshToken !== 'string') return null
    if (typeof parsed?.expiresAt !== 'number') return null
    return parsed
  } catch {
    return null
  }
}

type DiskReadOutcome =
  | { kind: 'ok'; tokens: StoredWorkOSTokens }
  | { kind: 'absent' }
  | { kind: 'transient-error'; message: string }

async function readFromDisk(): Promise<DiskReadOutcome> {
  lastTokenReadAttemptAt = Date.now()
  let buffer: Buffer
  try {
    buffer = await fs.readFile(tokenFilePath())
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      lastTokenReadFailure = null
      return { kind: 'absent' }
    }
    const message = error instanceof Error ? error.message : String(error)
    lastTokenReadFailure = message
    return { kind: 'transient-error', message }
  }

  if (!deps.isEncryptionAvailable()) {
    // Encryption not available — best-effort plaintext read for dev
    // environments where keychain isn't reachable. Tokens written in
    // this mode are still on-disk-only, no remote logging.
    const tokens = deserialize(buffer.toString('utf8'))
    if (!tokens) {
      const message = 'Saved WorkOS token file could not be parsed.'
      lastTokenReadFailure = message
      return { kind: 'transient-error', message }
    }
    lastTokenReadFailure = null
    return { kind: 'ok', tokens }
  }

  let plaintext: string
  try {
    plaintext = deps.decryptString(buffer)
  } catch (error) {
    // Decryption failures are usually transient: keychain not yet unlocked
    // after a sleep/wake, FileVault still mounting, or a re-signed dev
    // build. Treating these as "tokens are gone" silently signs the user
    // out for the rest of the session, so we mark the cache unloaded and
    // let the next access retry (subject to TOKEN_READ_RETRY_INTERVAL_MS).
    const message = `safeStorage decrypt failed: ${error instanceof Error ? error.message : String(error)}`
    lastTokenReadFailure = message
    return { kind: 'transient-error', message }
  }

  const tokens = deserialize(plaintext)
  if (!tokens) {
    const message = 'Saved WorkOS token file could not be parsed.'
    lastTokenReadFailure = message
    return { kind: 'transient-error', message }
  }
  lastTokenReadFailure = null
  return { kind: 'ok', tokens }
}

async function writeToDisk(tokens: StoredWorkOSTokens): Promise<void> {
  const plaintext = JSON.stringify(tokens)
  await fs.mkdir(dirname(tokenFilePath()), { recursive: true })
  if (deps.isEncryptionAvailable()) {
    const ciphertext = deps.encryptString(plaintext)
    await fs.writeFile(tokenFilePath(), ciphertext)
  } else {
    await fs.writeFile(tokenFilePath(), plaintext, 'utf8')
  }
}

async function deleteFromDisk(): Promise<void> {
  try {
    await fs.unlink(tokenFilePath())
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw error
    }
  }
}

async function applyDiskReadOutcome(outcome: DiskReadOutcome): Promise<void> {
  switch (outcome.kind) {
    case 'ok':
      cachedTokens = outcome.tokens
      cacheLoaded = true
      scheduleProactiveRefresh(outcome.tokens)
      return
    case 'absent':
      cachedTokens = null
      cacheLoaded = true
      cancelProactiveRefresh()
      return
    case 'transient-error':
      // Leave `cacheLoaded = false` so the next access retries the disk
      // read after TOKEN_READ_RETRY_INTERVAL_MS. We deliberately do NOT
      // touch `cachedTokens` — if a previous read succeeded we keep using
      // those tokens until either a successful re-read or an explicit
      // logout clears them.
      return
  }
}

/** Eagerly load tokens into the in-memory cache (called on app boot). */
export async function loadStoredWorkOSTokens(): Promise<void> {
  await applyDiskReadOutcome(await readFromDisk())
}

export async function getStoredWorkOSTokens(): Promise<StoredWorkOSTokens | null> {
  if (!cacheLoaded) {
    if (Date.now() - lastTokenReadAttemptAt >= TOKEN_READ_RETRY_INTERVAL_MS) {
      await loadStoredWorkOSTokens()
    }
  }
  return cachedTokens
}

export async function storeWorkOSTokens(tokens: NewTokens): Promise<void> {
  const stored: StoredWorkOSTokens = {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: Date.now() + tokens.expiresIn * 1000,
    sessionId: tokens.sessionId,
    user: tokens.user
      ? {
          id: tokens.user.id,
          email: tokens.user.email,
          firstName: tokens.user.firstName,
          lastName: tokens.user.lastName,
          name:
            [tokens.user.firstName, tokens.user.lastName].filter(Boolean).join(' ') || undefined,
        }
      : undefined,
  }
  await writeToDisk(stored)
  cachedTokens = stored
  cacheLoaded = true
  cachedState = null
  scheduleProactiveRefresh(stored)
  notifyChange()
}

export async function clearStoredWorkOSTokens(): Promise<void> {
  await deleteFromDisk()
  cachedTokens = null
  cacheLoaded = true
  cachedState = null
  cancelProactiveRefresh()
  notifyChange()
}

/**
 * Drop the short-TTL state cache without touching the on-disk tokens. Used
 * by the chat-proxy after seeing an upstream 401 so the retry path forces a
 * fresh `getValidWorkOSAccessToken()` call instead of returning the cached
 * state from the previous fetch.
 */
export function invalidateWorkOSTokenCache(): void {
  cachedState = null
}

// 5min buffer (was 60s). At 1h access-token lifetime this means refreshes
// start ~55min after issue, leaving plenty of headroom for the proactive
// background refresh to run before any consumer notices a near-expired token.
const DEFAULT_EXPIRY_BUFFER_SECONDS = 300

export function areWorkOSTokensExpired(
  tokens: StoredWorkOSTokens,
  bufferSeconds: number = DEFAULT_EXPIRY_BUFFER_SECONDS,
): boolean {
  if (!tokens.expiresAt) return true
  return Date.now() >= tokens.expiresAt - bufferSeconds * 1000
}

function cancelProactiveRefresh(): void {
  if (proactiveRefreshTimer) {
    clearTimeout(proactiveRefreshTimer)
    proactiveRefreshTimer = null
  }
}

function scheduleProactiveRefresh(tokens: StoredWorkOSTokens): void {
  cancelProactiveRefresh()
  const lifetimeMs = tokens.expiresAt - Date.now()
  if (lifetimeMs <= 0) {
    // Already expired by the time we're scheduling — let the next
    // consumer trigger a refresh on demand.
    return
  }
  const fireInMs = Math.max(PROACTIVE_REFRESH_MIN_MS, Math.floor(lifetimeMs / 2))
  proactiveRefreshTimer = setTimeout(() => {
    proactiveRefreshTimer = null
    // The whole point of the proactive timer is to rotate BEFORE the
    // access token enters the expiry buffer, so we can't go through
    // `getWorkOSAccessTokenState()` (which short-circuits on a still-valid
    // token). Force a refresh directly, sharing the singleflight slot so
    // a concurrent on-demand caller doesn't double-up the refresh request.
    void forceRefreshNow().catch(() => {
      // Errors will surface through the returned state to whoever calls
      // `getWorkOSAccessTokenState()` next — the timer itself just kicks
      // the refresh.
    })
  }, fireInMs)
  // Don't keep the event loop alive purely for the refresh timer; the
  // next user interaction will re-arm it after a successful store.
  if (typeof proactiveRefreshTimer.unref === 'function') {
    proactiveRefreshTimer.unref()
  }
}

/**
 * Returns a valid access token, refreshing transparently if the current
 * one is near or past its expiry. Returns `null` when no tokens are
 * stored or refresh fails definitively.
 */
export async function getValidWorkOSAccessToken(): Promise<string | null> {
  const state = await getWorkOSAccessTokenState()
  return state.accessToken
}

export async function getWorkOSAccessTokenState(): Promise<WorkOSAccessTokenState> {
  // Short-TTL cache: collapse a burst of consumers (chat-title + turn-auth)
  // on the same keypress to a single trip through
  // the storage / refresh pipeline. We only cache "successful" states so
  // recoverable failures don't get pinned for 10s.
  if (cachedState && cachedState.state.authenticated) {
    if (Date.now() - cachedState.timestamp < STATE_CACHE_TTL_MS) {
      return cachedState.state
    }
    cachedState = null
  }

  const tokens = await getStoredWorkOSTokens()
  if (!tokens) {
    const state: WorkOSAccessTokenState = lastTokenReadFailure
      ? {
          authenticated: false,
          accessToken: null,
          reason: 'token-store-unreadable',
          message: lastTokenReadFailure,
        }
      : { authenticated: false, accessToken: null, reason: 'no-stored-tokens' }
    return state
  }
  if (!areWorkOSTokensExpired(tokens)) {
    const state: WorkOSAccessTokenState = {
      authenticated: true,
      accessToken: tokens.accessToken,
      reason: 'valid',
    }
    cachedState = { state, timestamp: Date.now() }
    return state
  }
  if (!tokens.refreshToken) return { authenticated: false, accessToken: null, reason: 'refresh-token-missing' }

  // Singleflight: any concurrent caller observing an expired token waits on
  // the same refresh promise instead of independently posting the (now
  // soon-to-be-rotated) refresh token to the backend.
  if (!inflightRefresh) {
    inflightRefresh = runRefresh(tokens).finally(() => {
      inflightRefresh = null
    })
  }
  return inflightRefresh
}

async function forceRefreshNow(): Promise<WorkOSAccessTokenState | null> {
  const tokens = await getStoredWorkOSTokens()
  if (!tokens || !tokens.refreshToken) return null
  if (!inflightRefresh) {
    inflightRefresh = runRefresh(tokens).finally(() => {
      inflightRefresh = null
    })
  }
  return inflightRefresh
}

async function runRefresh(tokens: StoredWorkOSTokens): Promise<WorkOSAccessTokenState> {
  try {
    const refreshed = await deps.refresh(tokens.refreshToken)
    await storeWorkOSTokens({
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      expiresIn: refreshed.expiresIn,
      sessionId: tokens.sessionId,
      user: tokens.user,
    })
    const state: WorkOSAccessTokenState = {
      authenticated: true,
      accessToken: refreshed.accessToken,
      reason: 'refreshed',
    }
    cachedState = { state, timestamp: Date.now() }
    return state
  } catch (error) {
    if (error instanceof WorkOSRefreshError && error.kind === 'invalid_grant') {
      await clearStoredWorkOSTokens()
      return {
        authenticated: false,
        accessToken: null,
        reason: 'refresh-expired',
        message: error.message,
      }
    }
    const message = error instanceof Error ? error.message : String(error)
    return {
      authenticated: false,
      accessToken: null,
      reason: 'refresh-failed',
      message,
    }
  }
}

export function isLoggedIn(): boolean {
  return cachedTokens !== null
}

export function getCurrentUser(): StoredWorkOSTokens['user'] | null {
  return cachedTokens?.user ?? null
}
