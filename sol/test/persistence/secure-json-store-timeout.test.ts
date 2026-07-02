import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import { SecureJsonStore, type SecureJsonStoreRuntime } from '../../src/main/lib/storage/secure-json-store'
import {
  SecureJsonStoreTimeoutError,
  withSecureJsonStoreTimeout,
} from '../../src/main/lib/storage/secure-json-store-timeout'
import {
  secureJsonStoreBufferLooksPlaintext,
  shouldAllowSecureJsonStorePlaintextFallback,
} from '../../src/main/lib/storage/secure-json-store-fallback'

type TestAuthStoreSchema = {
  pkce: null
  session: null
}

function isTestAuthStoreSchema(value: unknown): value is TestAuthStoreSchema {
  return typeof value === 'object'
    && value !== null
    && !Array.isArray(value)
    && (value as TestAuthStoreSchema).pkce === null
    && (value as TestAuthStoreSchema).session === null
}

function createTestRuntime(userDataPath: string, options: {
  decryptStringAsync?: (buffer: Buffer) => Promise<{ result: string }>
  encryptStringAsync?: (plaintext: string) => Promise<Buffer>
  isPackaged?: boolean
} = {}): SecureJsonStoreRuntime {
  return {
    app: {
      getPath: () => userDataPath,
      isPackaged: options.isPackaged ?? false,
      isReady: () => true,
      whenReady: async () => undefined,
    },
    safeStorage: {
      decryptStringAsync: options.decryptStringAsync ?? (async () => ({ result: '' })),
      encryptStringAsync: options.encryptStringAsync ?? (async (plaintext) => Buffer.from(plaintext)),
      isAsyncEncryptionAvailable: () => true,
    },
  }
}

async function withCryptoTimeoutEnv<T>(timeoutMs: number, fn: () => Promise<T>): Promise<T> {
  const previous = process.env.SOL_SECURE_JSON_STORE_CRYPTO_TIMEOUT_MS
  process.env.SOL_SECURE_JSON_STORE_CRYPTO_TIMEOUT_MS = String(timeoutMs)
  try {
    return await fn()
  } finally {
    if (previous === undefined) {
      delete process.env.SOL_SECURE_JSON_STORE_CRYPTO_TIMEOUT_MS
    } else {
      process.env.SOL_SECURE_JSON_STORE_CRYPTO_TIMEOUT_MS = previous
    }
  }
}

test('secure JSON store timeout returns crypto results that finish in time', async () => {
  const result = await withSecureJsonStoreTimeout(Promise.resolve('decrypted'), {
    fileName: 'workos-auth-session.json',
    operation: 'decrypt',
    timeoutMs: 50,
  })

  assert.equal(result, 'decrypted')
})

test('secure JSON store timeout rejects a hung crypto operation', async () => {
  await assert.rejects(
    withSecureJsonStoreTimeout(new Promise<string>(() => {}), {
      fileName: 'workos-auth-session.json',
      operation: 'decrypt',
      timeoutMs: 5,
    }),
    (error) => {
      assert.ok(error instanceof SecureJsonStoreTimeoutError)
      assert.match(error.message, /decrypt timed out after 5ms/)
      assert.match(error.message, /workos-auth-session\.json/)
      return true
    },
  )
})

test('secure JSON store timeout observes late crypto rejection after timing out', async () => {
  const unhandled: unknown[] = []
  const onUnhandledRejection = (error: unknown) => {
    unhandled.push(error)
  }
  process.on('unhandledRejection', onUnhandledRejection)

  try {
    await assert.rejects(
      withSecureJsonStoreTimeout(
        new Promise<string>((_resolve, reject) => {
          setTimeout(() => reject(new Error('late keychain failure')), 20)
        }),
        {
          fileName: 'workos-auth-session.json',
          operation: 'decrypt',
          timeoutMs: 5,
        },
      ),
      SecureJsonStoreTimeoutError,
    )

    await delay(40)
    assert.deepEqual(unhandled, [])
  } finally {
    process.removeListener('unhandledRejection', onUnhandledRejection)
  }
})

test('secure JSON store recognizes plaintext JSON without touching keychain crypto', () => {
  assert.equal(secureJsonStoreBufferLooksPlaintext(Buffer.from('{"session":null}')), true)
  assert.equal(secureJsonStoreBufferLooksPlaintext(Buffer.from('  \n\t{"session":null}')), true)
  assert.equal(secureJsonStoreBufferLooksPlaintext(Buffer.from([0x76, 0x31, 0x30, 0xe0])), false)
  assert.equal(secureJsonStoreBufferLooksPlaintext(Buffer.from('')), false)
})

test('secure JSON store plaintext fallback is dev-only unless explicitly configured', () => {
  assert.equal(
    shouldAllowSecureJsonStorePlaintextFallback({
      env: {},
      isPackaged: false,
    }),
    true,
  )
  assert.equal(
    shouldAllowSecureJsonStorePlaintextFallback({
      env: {},
      isPackaged: true,
    }),
    false,
  )
  assert.equal(
    shouldAllowSecureJsonStorePlaintextFallback({
      env: { SOL_SECURE_JSON_STORE_ALLOW_PLAINTEXT_FALLBACK: '1' },
      isPackaged: true,
    }),
    true,
  )
  assert.equal(
    shouldAllowSecureJsonStorePlaintextFallback({
      env: { SOL_SECURE_JSON_STORE_ALLOW_PLAINTEXT_FALLBACK: '0' },
      isPackaged: false,
    }),
    false,
  )
})

test('secure JSON store save falls back to plaintext in dev when keychain encryption hangs', async () => {
  await withCryptoTimeoutEnv(5, async () => {
    const userDataPath = await fs.mkdtemp(join(tmpdir(), 'sol-secure-json-store-'))
    const value: TestAuthStoreSchema = { pkce: null, session: null }
    const storePath = join(userDataPath, 'workos-auth-session.json')
    let decryptCalls = 0
    const warnings: unknown[][] = []
    const originalWarn = console.warn
    console.warn = (...args: unknown[]) => {
      warnings.push(args)
    }

    try {
      const runtime = createTestRuntime(userDataPath, {
        decryptStringAsync: async () => {
          decryptCalls += 1
          return { result: '' }
        },
        encryptStringAsync: async () => new Promise<Buffer>(() => {}),
      })
      const store = new SecureJsonStore<TestAuthStoreSchema>(
        {
          fileName: 'workos-auth-session.json',
          validate: isTestAuthStoreSchema,
        },
        runtime,
      )

      await store.save(value)

      assert.equal(await fs.readFile(storePath, 'utf8'), JSON.stringify(value))
      assert.equal(warnings.length, 1)

      const reloadedStore = new SecureJsonStore<TestAuthStoreSchema>(
        {
          fileName: 'workos-auth-session.json',
          validate: isTestAuthStoreSchema,
        },
        runtime,
      )

      assert.deepEqual(await reloadedStore.load(), value)
      assert.equal(decryptCalls, 0)
    } finally {
      console.warn = originalWarn
      await fs.rm(userDataPath, { recursive: true, force: true })
    }
  })
})

test('secure JSON store uses SOL_USER_DATA_PATH when Electron runtime is unavailable', async () => {
  const userDataPath = await fs.mkdtemp(join(tmpdir(), 'sol-secure-json-store-worker-'))
  const previousUserDataPath = process.env.SOL_USER_DATA_PATH
  process.env.SOL_USER_DATA_PATH = userDataPath

  try {
    const store = new SecureJsonStore<TestAuthStoreSchema>(
      {
        fileName: 'worker-auth.json',
        validate: isTestAuthStoreSchema,
      },
      {
        app: undefined,
        safeStorage: undefined,
      } as unknown as SecureJsonStoreRuntime,
    )
    const value: TestAuthStoreSchema = { pkce: null, session: null }
    await store.save(value)

    assert.equal(
      await fs.readFile(join(userDataPath, 'worker-auth.json'), 'utf8'),
      JSON.stringify(value),
    )
    assert.deepEqual(await store.load(), value)
  } finally {
    if (previousUserDataPath === undefined) {
      delete process.env.SOL_USER_DATA_PATH
    } else {
      process.env.SOL_USER_DATA_PATH = previousUserDataPath
    }
    await fs.rm(userDataPath, { recursive: true, force: true })
  }
})
