import test, { beforeEach, afterEach, describe, mock } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  __resetStorageStateForTesting,
  __setStorageDepsForTesting,
  areWorkOSTokensExpired,
  clearStoredWorkOSTokens,
  getStoredWorkOSTokens,
  getValidWorkOSAccessToken,
  getWorkOSAccessTokenState,
  invalidateWorkOSTokenCache,
  loadStoredWorkOSTokens,
  storeWorkOSTokens,
} from '../../src/main/lib/auth/workos-token-storage.ts'
import { WorkOSRefreshError, type RefreshedTokens } from '../../src/main/lib/auth/workos-config.ts'

// Identity-style "encryption": tests don't care about confidentiality, they
// care about decrypt-failure semantics. Stubs that throw are installed
// per-test where needed.
function identityEncrypt(plaintext: string): Buffer {
  return Buffer.from(plaintext, 'utf8')
}
function identityDecrypt(ciphertext: Buffer): string {
  return ciphertext.toString('utf8')
}

interface TestEnv {
  dir: string
  refreshCalls: { refreshToken: string }[]
  refreshImpl: (refreshToken: string) => Promise<RefreshedTokens>
  decryptImpl: (ciphertext: Buffer) => string
  encryptionAvailable: boolean
}

let env: TestEnv

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'workos-tokens-test-'))
  env = {
    dir,
    refreshCalls: [],
    refreshImpl: async () => {
      throw new Error('test did not configure refreshImpl')
    },
    decryptImpl: identityDecrypt,
    encryptionAvailable: true,
  }
  __setStorageDepsForTesting({
    appGetPath: () => env.dir,
    isEncryptionAvailable: () => env.encryptionAvailable,
    encryptString: identityEncrypt,
    decryptString: (ciphertext) => env.decryptImpl(ciphertext),
    refresh: async (refreshToken) => {
      env.refreshCalls.push({ refreshToken })
      return env.refreshImpl(refreshToken)
    },
  })
  __resetStorageStateForTesting()
})

afterEach(() => {
  __setStorageDepsForTesting(null)
  __resetStorageStateForTesting()
  try {
    rmSync(env.dir, { recursive: true, force: true })
  } catch {
    // best-effort cleanup
  }
})

describe('areWorkOSTokensExpired', () => {
  test('treats tokens within the default 5-minute buffer as expired', () => {
    const tokens = {
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: Date.now() + 4 * 60 * 1000,
    }
    assert.equal(areWorkOSTokensExpired(tokens), true)
  })

  test('treats tokens past the default 5-minute buffer as fresh', () => {
    const tokens = {
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: Date.now() + 10 * 60 * 1000,
    }
    assert.equal(areWorkOSTokensExpired(tokens), false)
  })

  test('honors a custom buffer', () => {
    const tokens = {
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: Date.now() + 30 * 1000,
    }
    assert.equal(areWorkOSTokensExpired(tokens, 10), false)
    assert.equal(areWorkOSTokensExpired(tokens, 60), true)
  })
})

describe('singleflight refresh', () => {
  test('5 concurrent getWorkOSAccessTokenState calls trigger exactly one refresh', async () => {
    await storeWorkOSTokens({
      accessToken: 'expired',
      refreshToken: 'r-old',
      expiresIn: -10,
    })
    invalidateWorkOSTokenCache()

    let resolveRefresh: (value: RefreshedTokens) => void = () => {}
    env.refreshImpl = () =>
      new Promise<RefreshedTokens>((resolve) => {
        resolveRefresh = resolve
      })

    const inflight = Promise.all(
      Array.from({ length: 5 }, () => getWorkOSAccessTokenState()),
    )
    await Promise.resolve()

    assert.equal(env.refreshCalls.length, 1, 'only one refresh request should be in flight')

    resolveRefresh({
      accessToken: 'fresh-access',
      refreshToken: 'r-new',
      expiresIn: 3600,
    })

    const results = await inflight
    assert.equal(env.refreshCalls.length, 1)
    for (const state of results) {
      assert.equal(state.authenticated, true)
      if (state.authenticated) assert.equal(state.accessToken, 'fresh-access')
    }
  })
})

describe('short-TTL state cache', () => {
  test('successive calls within the TTL skip the refresh path', async () => {
    await storeWorkOSTokens({
      accessToken: 'expired',
      refreshToken: 'r-old',
      expiresIn: -10,
    })
    invalidateWorkOSTokenCache()

    env.refreshImpl = async () => ({
      accessToken: 'fresh-access',
      refreshToken: 'r-new',
      expiresIn: 3600,
    })

    const first = await getWorkOSAccessTokenState()
    assert.equal(first.authenticated, true)
    assert.equal(env.refreshCalls.length, 1)

    const second = await getWorkOSAccessTokenState()
    assert.equal(second.authenticated, true)
    assert.equal(env.refreshCalls.length, 1, 'cached state should short-circuit the second call')
  })

  test('invalidateWorkOSTokenCache forces the next call to recompute', async () => {
    await storeWorkOSTokens({
      accessToken: 'a1',
      refreshToken: 'r1',
      expiresIn: 3600,
    })

    // First call seeds the cache from valid stored tokens.
    const first = await getWorkOSAccessTokenState()
    assert.equal(first.authenticated, true)

    // Mutate the underlying tokens out-of-band, then drop the cache.
    await storeWorkOSTokens({
      accessToken: 'a2',
      refreshToken: 'r2',
      expiresIn: 3600,
    })
    // storeWorkOSTokens already drops the cache, but call invalidate too
    // to mirror chat-proxy's 401 path.
    invalidateWorkOSTokenCache()

    const second = await getWorkOSAccessTokenState()
    assert.equal(second.authenticated, true)
    if (second.authenticated) assert.equal(second.accessToken, 'a2')
  })
})

describe('definitive vs transient refresh failure', () => {
  test('WorkOSRefreshError(invalid_grant) clears stored tokens', async () => {
    await storeWorkOSTokens({
      accessToken: 'expired',
      refreshToken: 'r-old',
      expiresIn: -10,
    })
    invalidateWorkOSTokenCache()

    env.refreshImpl = async () => {
      throw new WorkOSRefreshError('invalid_grant', 'rotated', 401)
    }

    const state = await getWorkOSAccessTokenState()
    assert.equal(state.authenticated, false)
    if (!state.authenticated) assert.equal(state.reason, 'refresh-expired')
    assert.equal(await getStoredWorkOSTokens(), null)
    await assert.rejects(fs.access(join(env.dir, 'workos-tokens.enc')))
  })

  test('WorkOSRefreshError(transient) preserves stored tokens', async () => {
    await storeWorkOSTokens({
      accessToken: 'expired',
      refreshToken: 'r-old',
      expiresIn: -10,
    })
    invalidateWorkOSTokenCache()

    env.refreshImpl = async () => {
      throw new WorkOSRefreshError('transient', 'backend 503', 503)
    }

    const state = await getWorkOSAccessTokenState()
    assert.equal(state.authenticated, false)
    if (!state.authenticated) assert.equal(state.reason, 'refresh-failed')
    const stored = await getStoredWorkOSTokens()
    assert.notEqual(stored, null)
    assert.equal(stored?.refreshToken, 'r-old')
    // File must still be present on disk for the next attempt.
    await fs.access(join(env.dir, 'workos-tokens.enc'))
  })

  test('a non-401 plain Error is treated as transient (does not clear)', async () => {
    await storeWorkOSTokens({
      accessToken: 'expired',
      refreshToken: 'r-old',
      expiresIn: -10,
    })
    invalidateWorkOSTokenCache()

    env.refreshImpl = async () => {
      // Simulates an unexpected throw that didn't go through the typed
      // error path — we should NOT log the user out for this.
      throw new Error('upstream returned 401 page')
    }

    const state = await getWorkOSAccessTokenState()
    assert.equal(state.authenticated, false)
    if (!state.authenticated) assert.equal(state.reason, 'refresh-failed')
    const stored = await getStoredWorkOSTokens()
    assert.notEqual(stored, null, 'tokens must NOT be cleared by a string-401 false-positive')
  })
})

describe('decrypt error retry', () => {
  test('decrypt failure leaves cacheLoaded=false so the next load retries', async () => {
    // Write a real token file via storeWorkOSTokens (uses identity encrypt).
    await storeWorkOSTokens({
      accessToken: 'persisted',
      refreshToken: 'r-persisted',
      expiresIn: 3600,
    })
    __resetStorageStateForTesting()

    // First load: decrypt throws (e.g. keychain not yet unlocked).
    let calls = 0
    env.decryptImpl = (ciphertext) => {
      calls += 1
      if (calls === 1) throw new Error('keychain temporarily unavailable')
      return identityDecrypt(ciphertext)
    }

    await loadStoredWorkOSTokens()
    assert.equal(await getStoredWorkOSTokens(), null,
      'transient decrypt failure should leave cachedTokens null')

    // The next load (after the keychain comes back) recovers without a
    // logout in between.
    await loadStoredWorkOSTokens()
    const recovered = await getStoredWorkOSTokens()
    assert.notEqual(recovered, null)
    assert.equal(recovered?.accessToken, 'persisted')
    assert.equal(calls, 2, 'second load should re-attempt decrypt')
  })

  test('ENOENT (no token file) is final, not transient', async () => {
    await loadStoredWorkOSTokens()
    assert.equal(await getStoredWorkOSTokens(), null)

    const state = await getWorkOSAccessTokenState()
    assert.equal(state.authenticated, false)
    if (!state.authenticated) assert.equal(state.reason, 'no-stored-tokens')
  })
})

describe('proactive refresh timer', () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout'] })
  })

  afterEach(() => {
    mock.timers.reset()
  })

  test('storing a 1h token schedules a refresh ~30min later', async () => {
    let refreshCount = 0
    env.refreshImpl = async () => {
      refreshCount += 1
      return {
        accessToken: 'rotated',
        refreshToken: 'r-rotated',
        expiresIn: 3600,
      }
    }

    await storeWorkOSTokens({
      accessToken: 'fresh',
      refreshToken: 'r-fresh',
      expiresIn: 3600,
    })

    // Just under half-lifetime: timer must NOT have fired yet.
    mock.timers.tick(29 * 60 * 1000)
    await Promise.resolve()
    assert.equal(refreshCount, 0)

    // Cross the half-lifetime mark: timer fires and triggers a refresh.
    mock.timers.tick(2 * 60 * 1000)
    // Allow the queued refresh promise to settle.
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(refreshCount, 1, 'half-lifetime timer should fire one refresh')
  })

  test('clearStoredWorkOSTokens cancels the scheduled refresh', async () => {
    let refreshCount = 0
    env.refreshImpl = async () => {
      refreshCount += 1
      return { accessToken: 'x', refreshToken: 'y', expiresIn: 3600 }
    }

    await storeWorkOSTokens({
      accessToken: 'fresh',
      refreshToken: 'r-fresh',
      expiresIn: 3600,
    })
    await clearStoredWorkOSTokens()

    mock.timers.tick(60 * 60 * 1000)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(refreshCount, 0, 'cancelled timer must not call refresh')
  })
})

describe('getValidWorkOSAccessToken', () => {
  test('returns null when no tokens are stored and reports no-stored-tokens', async () => {
    assert.equal(await getValidWorkOSAccessToken(), null)
    const state = await getWorkOSAccessTokenState()
    assert.equal(state.accessToken, null)
    if (!state.authenticated) assert.equal(state.reason, 'no-stored-tokens')
  })

  test('returns the cached access token when not within the buffer', async () => {
    await storeWorkOSTokens({
      accessToken: 'still-good',
      refreshToken: 'r',
      expiresIn: 3600,
    })
    assert.equal(await getValidWorkOSAccessToken(), 'still-good')
    assert.equal(env.refreshCalls.length, 0)
  })
})
