import assert from 'node:assert/strict'
import test from 'node:test'

import { createHarnessModelCatalogRefresher } from '../../src/main/features/settings/harness-model-catalog-refresh.ts'
import type { RuntimeManagedAgentExtension } from '../../src/main/lib/agent-runtime/extensions/types.ts'
import type { AgentHarnessRuntimeProviderModelCatalog } from '../../src/shared/agent-runtime/harness-model-catalog.ts'

function catalogFor(provider: string): AgentHarnessRuntimeProviderModelCatalog {
  return {
    provider,
    harnessId: provider,
    label: provider,
    shortLabel: provider,
    defaultModel: `${provider}/default`,
    models: [{ id: `${provider}/default`, label: 'Default' }],
  }
}

function extensionFor(options: {
  provider: string
  connected?: boolean
  fetch?: (() => Promise<AgentHarnessRuntimeProviderModelCatalog>) | undefined
  status?: (() => Promise<{
    connected: boolean
    credentialSource: 'none' | 'auth-file'
    credentialType: 'none' | 'api-key'
  }>) | undefined
}): RuntimeManagedAgentExtension {
  const { provider, connected = true } = options
  const fetch = 'fetch' in options
    ? options.fetch
    : async () => catalogFor(provider)
  const status = 'status' in options && options.status === undefined
    ? undefined
    : options.status ?? (async () => ({
      connected,
      credentialSource: connected ? 'auth-file' as const : 'none' as const,
      credentialType: connected ? 'api-key' as const : 'none' as const,
    }))
  return {
    id: provider,
    provider,
    rawAdapter: provider,
    models: {
      list: () => catalogFor(provider),
      ...(fetch ? { fetch } : {}),
    },
    ...(status ? { auth: { status } } : {}),
    turn: {
      start: async () => {},
      abort: () => {},
    },
  }
}

type RefresherHarness = {
  refresh: () => Promise<void>
  cached: Map<string, AgentHarnessRuntimeProviderModelCatalog>
  warnings: string[]
}

function harnessFor(extensions: RuntimeManagedAgentExtension[]): RefresherHarness {
  const cached = new Map<string, AgentHarnessRuntimeProviderModelCatalog>()
  const warnings: string[] = []
  const refresh = createHarnessModelCatalogRefresher({
    listExtensions: () => extensions,
    hasCachedCatalog: (provider) => cached.has(provider),
    cacheCatalog: (catalog) => cached.set(catalog.provider, catalog),
    warn: (message) => warnings.push(message),
  })
  return { refresh, cached, warnings }
}

test('fetches and caches the catalog for a connected harness with no cache', async () => {
  const { refresh, cached, warnings } = harnessFor([extensionFor({ provider: 'cursor' })])
  await refresh()
  assert.equal(cached.get('cursor')?.defaultModel, 'cursor/default')
  assert.deepEqual(warnings, [])
})

test('skips harnesses that already have a cached catalog', async () => {
  let fetchCount = 0
  const { refresh, cached } = harnessFor([extensionFor({
    provider: 'cursor',
    fetch: async () => {
      fetchCount += 1
      return catalogFor('cursor')
    },
  })])
  await refresh()
  await refresh()
  assert.equal(fetchCount, 1)
  assert.equal(cached.size, 1)
})

test('skips disconnected harnesses without fetching', async () => {
  let fetchCount = 0
  const { refresh, cached } = harnessFor([extensionFor({
    provider: 'cursor',
    connected: false,
    fetch: async () => {
      fetchCount += 1
      return catalogFor('cursor')
    },
  })])
  await refresh()
  assert.equal(fetchCount, 0)
  assert.equal(cached.size, 0)
})

test('skips harnesses without models.fetch or a status controller', async () => {
  const { refresh, cached } = harnessFor([
    extensionFor({ provider: 'no-fetch', fetch: undefined }),
    extensionFor({ provider: 'no-status', status: undefined }),
  ])
  await refresh()
  assert.equal(cached.size, 0)
})

test('logs fetch failures and retries on the next trigger', async () => {
  let attempts = 0
  const { refresh, cached, warnings } = harnessFor([extensionFor({
    provider: 'cursor',
    fetch: async () => {
      attempts += 1
      if (attempts === 1) throw new Error('offline')
      return catalogFor('cursor')
    },
  })])
  await refresh()
  assert.equal(cached.size, 0)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /cursor/)

  await refresh()
  assert.equal(attempts, 2)
  assert.equal(cached.get('cursor')?.defaultModel, 'cursor/default')
})

test('concurrent triggers share one in-flight fetch per provider', async () => {
  let fetchCount = 0
  let releaseFetch = () => {}
  const gate = new Promise<void>((resolve) => {
    releaseFetch = resolve
  })
  const { refresh, cached } = harnessFor([extensionFor({
    provider: 'cursor',
    fetch: async () => {
      fetchCount += 1
      await gate
      return catalogFor('cursor')
    },
  })])
  const first = refresh()
  const second = refresh()
  releaseFetch()
  await Promise.all([first, second])
  assert.equal(fetchCount, 1)
  assert.equal(cached.get('cursor')?.defaultModel, 'cursor/default')
})
