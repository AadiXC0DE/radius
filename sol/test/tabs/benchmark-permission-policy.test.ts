import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  BENCHMARK_BLOCKED_PERMISSION_TYPES,
  applyBenchmarkPermissionPolicy,
} from '../../src/renderer/features/tabs/lib/benchmark-permission-policy'

test('default benchmark permission policy leaves Chromium settings unchanged', async () => {
  const result = await applyBenchmarkPermissionPolicy(null, 'default')

  assert.deepEqual(result, {
    policy: 'default',
    appliedTypes: [],
    verifiedTypes: [],
  })
})

test('block benchmark permission policy writes and verifies every native default', async () => {
  const values = new Map<string, string>()
  const setCalls: Array<[string, string]> = []
  const result = await applyBenchmarkPermissionPolicy({
    contentSettings: {
      async setDefault(type, value) {
        setCalls.push([type, value])
        values.set(type, value)
      },
      async getDefault(type) {
        return values.get(type)
      },
    },
  }, 'block')

  assert.deepEqual(
    setCalls,
    BENCHMARK_BLOCKED_PERMISSION_TYPES.map((type) => [type, 'block']),
  )
  assert.deepEqual(result.appliedTypes, [...BENCHMARK_BLOCKED_PERMISSION_TYPES])
  assert.deepEqual(result.verifiedTypes, [...BENCHMARK_BLOCKED_PERMISSION_TYPES])
})

test('block benchmark permission policy fails when native verification disagrees', async () => {
  await assert.rejects(
    applyBenchmarkPermissionPolicy({
      contentSettings: {
        async setDefault() {},
        async getDefault() {
          return 'ask'
        },
      },
    }, 'block'),
    /Chromium did not persist blocked benchmark permission default/,
  )
})

test('block benchmark permission policy never falls back without native settings', async () => {
  await assert.rejects(
    applyBenchmarkPermissionPolicy(null, 'block'),
    /requires native webContents\.contentSettings/,
  )
})
