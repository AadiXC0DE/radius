import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { SecureJsonStoreTransientCryptoError } from '../../src/main/lib/storage/secure-json-store-errors'
import type {
  BrowserShellWorkOSAuthPasswordResult,
  BrowserShellWorkOSAuthSession,
} from '../../src/shared/workos-auth/contracts'

const require = createRequire(import.meta.url)
const { transformSync } = createRequire(require.resolve('tsx/package.json'))('esbuild')

function makeJwt(payload: { exp: number; sid: string }): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${header}.${body}.sig`
}

type StoredState = {
  session: {
    accessToken: string
    refreshToken: string
    user: { id: string; email: string }
    sessionId: string
    expiresAt: number
  } | null
  pkce: {
    codeVerifier: string
    state: string
    expiresAt: number
    provider?: string
    loginHint?: string
    providerRetryCount?: number
  } | null
}

type AuthHarnessExports = {
  getAccessToken(): Promise<string | null>
  getSession(options?: { rejectIfUnavailable?: boolean }): Promise<BrowserShellWorkOSAuthSession>
  clearSession(): Promise<void>
  passwordSignIn(request: { email: string; password: string }): Promise<BrowserShellWorkOSAuthPasswordResult>
  getSignInUrl(request?: { provider?: string }): Promise<string>
}

function loadAuthModule(options: {
  initialState?: StoredState | null
  loadHook?: (attempt: number, current: StoredState | null) => Promise<StoredState | null>
  saveHook?: (next: StoredState) => Promise<void>
  fetchImpl?: (url: string, init: { body: string }) => Promise<{
    ok: boolean
    status: number
    headers: { get: (name: string) => string | null }
    text: () => Promise<string>
  }>
}) {
  let state: StoredState | null = options.initialState ? structuredClone(options.initialState) : null
  let loadAttempt = 0
  const saveCount = { value: 0 }
  const clearCount = { value: 0 }

  const { code } = transformSync(
    readFileSync(new URL('../../src/main/lib/workos-auth/auth.ts', import.meta.url), 'utf8'),
    {
      loader: 'ts',
      format: 'cjs',
      define: {
        'import.meta': JSON.stringify({
          env: {
            MAIN_VITE_WORKOS_CLIENT_ID: 'test-client',
            MAIN_VITE_INSPECTOR_API_BASE_URL: 'https://auth.invalid',
          },
        }),
      },
    },
  )

  const module = { exports: {} as AuthHarnessExports }
  const dependencies: Record<string, unknown> = {
    electron: {
      net: {
        fetch: options.fetchImpl ?? (async () => {
          throw new Error('Unexpected fetch call')
        }),
      },
    },
    '@main/lib/observability/operation': {
      observeOperation: (_opts: unknown, fn: () => unknown) => fn(),
      ownedServiceTraceHeaders: () => ({}),
    },
    './client-loader': {
      createWorkOSClientLoader: () => async () => ({
        pkce: {
          generate: async () => ({ codeVerifier: 'verifier-1', codeChallenge: 'challenge-1' }),
        },
        userManagement: {
          getAuthorizationUrl: (params: Record<string, string>) =>
            `https://auth.invalid/authorize?state=${encodeURIComponent(params.state)}`,
          getLogoutUrl: () => 'https://auth.invalid/logout',
        },
      }),
    },
    './callback-url': {},
    './protocol': { WORKOS_AUTH_REDIRECT_URI: 'radius://auth/callback' },
    './debug': { workOSAuthDebug: () => {} },
    '../observability/sentry-platform': { captureMainException: () => {} },
    '../storage/secure-json-store-errors': { SecureJsonStoreTransientCryptoError },
    '../storage/secure-json-store': {
      SecureJsonStore: class {
        async load() {
          loadAttempt += 1
          if (options.loadHook) {
            return await options.loadHook(loadAttempt, state ? structuredClone(state) : null)
          }
          return state ? structuredClone(state) : null
        }
        async save(next: StoredState) {
          saveCount.value += 1
          if (options.saveHook) {
            await options.saveHook(structuredClone(next))
          }
          state = structuredClone(next)
        }
        async clear() {
          clearCount.value += 1
          state = null
        }
      },
    },
  }

  runInNewContext(code, {
    module,
    exports: module.exports,
    console,
    Buffer,
    URL,
    AbortSignal,
    setTimeout,
    clearTimeout,
    process: { platform: process.platform, env: {} },
    require: (name: string) => (name in dependencies ? dependencies[name] : require(name)),
  })

  return {
    auth: module.exports,
    getState: () => (state ? structuredClone(state) : null),
    saveCount,
    clearCount,
  }
}

test('getAccessToken returns null cleanly when SecureJsonStore throws transient crypto errors', async () => {
  let mode: 'fail-initial' | 'fail-post-refresh' = 'fail-initial'
  const freshExpSec = Math.floor((Date.now() + 300_000) / 1000)
  const freshJwt = makeJwt({ exp: freshExpSec, sid: 'sid-fresh' })
  const expiredSession = {
    accessToken: makeJwt({ exp: Math.floor((Date.now() - 60_000) / 1000), sid: 'sid-old' }),
    refreshToken: 'refresh-old',
    user: { id: 'user_1', email: 'user@example.com' },
    sessionId: 'sid-old',
    expiresAt: Date.now() - 60_000,
  }

  const harness = loadAuthModule({
    initialState: { session: expiredSession, pkce: null },
    loadHook: async (attempt, current) => {
      if (mode === 'fail-initial') {
        throw new SecureJsonStoreTransientCryptoError('Keychain timeout on initial read')
      }
      // Attempt 1 (initial getAccessToken) and Attempt 2 (getSession) and Attempt 3 (persist update) succeed;
      // Attempt 4 (getAccessToken post-refresh re-read) hits a transient keychain error.
      if (attempt >= 4) {
        throw new SecureJsonStoreTransientCryptoError('Keychain locked after refresh')
      }
      return current
    },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({
        accessToken: freshJwt,
        refreshToken: 'refresh-new',
        user: { id: 'user_1', email: 'user@example.com' },
      }),
    }),
  })

  assert.equal(await harness.auth.getAccessToken(), null)

  mode = 'fail-post-refresh'
  assert.equal(await harness.auth.getAccessToken(), null)
})

test('clearSession prevents an in-flight refresh from resurrecting a signed-out session', async () => {
  let releaseRefreshFetch!: () => void
  let notifyFetchStarted!: () => void
  const waitForFetchStart = new Promise<void>((resolve) => {
    notifyFetchStarted = resolve
  })

  const expiredSession = {
    accessToken: makeJwt({ exp: Math.floor((Date.now() - 60_000) / 1000), sid: 'sid-old' }),
    refreshToken: 'refresh-old',
    user: { id: 'user_1', email: 'user@example.com' },
    sessionId: 'sid-old',
    expiresAt: Date.now() - 60_000,
  }
  const freshJwt = makeJwt({ exp: Math.floor((Date.now() + 300_000) / 1000), sid: 'sid-resurrected' })

  const harness = loadAuthModule({
    initialState: { session: expiredSession, pkce: null },
    fetchImpl: async () => {
      notifyFetchStarted()
      await new Promise<void>((resolve) => {
        releaseRefreshFetch = resolve
      })
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => JSON.stringify({
          accessToken: freshJwt,
          refreshToken: 'refresh-new',
          user: { id: 'user_1', email: 'user@example.com' },
        }),
      }
    },
  })

  const refreshPromise = harness.auth.getSession()
  await waitForFetchStart

  await harness.auth.clearSession()
  assert.equal(harness.getState(), null)

  releaseRefreshFetch()
  const sessionAfterRefresh = await refreshPromise
  assert.equal(sessionAfterRefresh.authenticated, false)
  assert.equal(harness.getState(), null)
})

test('a rejected refresh cannot clear a newer session created while refresh was in flight', async () => {
  let releaseRefreshFetch!: () => void
  let notifyRefreshStarted!: () => void
  const waitForRefreshStart = new Promise<void>((resolve) => {
    notifyRefreshStarted = resolve
  })

  const expiredSession = {
    accessToken: makeJwt({ exp: Math.floor((Date.now() - 60_000) / 1000), sid: 'sid-old' }),
    refreshToken: 'refresh-old',
    user: { id: 'user_1', email: 'user@example.com' },
    sessionId: 'sid-old',
    expiresAt: Date.now() - 60_000,
  }
  const loginJwt = makeJwt({ exp: Math.floor((Date.now() + 300_000) / 1000), sid: 'sid-new-login' })

  const harness = loadAuthModule({
    initialState: { session: expiredSession, pkce: null },
    fetchImpl: async (url) => {
      if (url.endsWith('/refresh')) {
        notifyRefreshStarted()
        await new Promise<void>((resolve) => {
          releaseRefreshFetch = resolve
        })
        return {
          ok: false,
          status: 401,
          headers: { get: () => 'application/json' },
          text: async () => JSON.stringify({ error: 'invalid refresh token' }),
        }
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => JSON.stringify({
          accessToken: loginJwt,
          refreshToken: 'refresh-login',
          user: { id: 'user_2', email: 'new@example.com' },
        }),
      }
    },
  })

  const staleRefresh = harness.auth.getSession()
  await waitForRefreshStart

  const signInResult = await harness.auth.passwordSignIn({
    email: 'new@example.com',
    password: 'secret-password',
  })
  assert.equal(signInResult.success, true)

  releaseRefreshFetch()
  const refreshOutcome = await staleRefresh
  assert.equal(refreshOutcome.authenticated, true)
  assert.equal(refreshOutcome.sessionId, 'sid-new-login')
  assert.equal(harness.getState()?.session?.sessionId, 'sid-new-login')
})

test('concurrent updateWorkOSAuthStore calls serialize without overwriting the saved session', async () => {
  const loginJwt = makeJwt({ exp: Math.floor((Date.now() + 300_000) / 1000), sid: 'sid-concurrent' })
  let releaseFirstSave!: () => void
  let notifyFirstSaveStarted!: () => void
  const waitForFirstSaveStarted = new Promise<void>((resolve) => {
    notifyFirstSaveStarted = resolve
  })
  let saveCall = 0
  const harness = loadAuthModule({
    initialState: { session: null, pkce: null },
    saveHook: async () => {
      saveCall += 1
      if (saveCall === 1) {
        notifyFirstSaveStarted()
        await new Promise<void>((resolve) => {
          releaseFirstSave = resolve
        })
      }
    },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({
        accessToken: loginJwt,
        refreshToken: 'refresh-concurrent',
        user: { id: 'user_3', email: 'concurrent@example.com' },
      }),
    }),
  })

  const signInPromise = harness.auth.passwordSignIn({
    email: 'concurrent@example.com',
    password: 'password-123',
  })
  await waitForFirstSaveStarted

  // Starts while persistTokenResponse is mid-write; without serialization this
  // read/modify/write would load `{ session: null }` and clobber the session.
  const pkceUrlPromise = harness.auth.getSignInUrl({ provider: 'GoogleOAuth' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  releaseFirstSave()

  const [signInResult, signInUrl] = await Promise.all([signInPromise, pkceUrlPromise])
  assert.equal(signInResult.success, true)
  assert.match(signInUrl, /^https:\/\/auth\.invalid\/authorize\?/)
  const finalState = harness.getState()
  assert.equal(finalState?.session?.sessionId, 'sid-concurrent')
  assert.equal(finalState?.pkce?.provider, 'GoogleOAuth')
})
