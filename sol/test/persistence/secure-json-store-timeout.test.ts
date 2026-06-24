import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import {
  SecureJsonStoreTimeoutError,
  withSecureJsonStoreTimeout,
} from '../../src/main/lib/storage/secure-json-store-timeout'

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
