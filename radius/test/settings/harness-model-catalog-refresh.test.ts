import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createHarnessModelCatalogRefresher,
  HARNESS_MODEL_CATALOG_FRESH_MS,
} from '../../src/main/features/settings/harness-model-catalog-refresh.ts'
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
  refresher: ReturnType<typeof createHarnessModelCatalogRefresher>
  cached: Map<string, AgentHarnessRuntimeProviderModelCatalog>
  warnings: string[]
  clock: { now: number }
}

function harnessFor(extensions: RuntimeManagedAgentExtension[]): RefresherHarness {
  const cached = new Map<string, AgentHarnessRuntimeProviderModelCatalog>()
  const warnings: string[] = []
  const clock = { now: 1_000 }
  const refresher = createHarnessModelCatalogRefresher({
    listExtensions: () => extensions,
    cacheCatalog: (catalog) => cached.set(catalog.provider, catalog),
    warn: (message) => warnings.push(message),
    now: () => clock.now,
  })
  return { refresher, cached, warnings, clock }
}

test('fetches and caches the catalog for a connected harness', async () => {
  const { refresher, cached, warnings } = harnessFor([extensionFor({ provider: 'cursor' })])
  await refresher.refresh()
  assert.equal(cached.get('cursor')?.defaultModel, 'cursor/default')
  assert.deepEqual(warnings, [])
})

test('skips refetch inside the freshness window, refetches after it', async () => {
  let fetchCount = 0
  const { refresher, clock } = harnessFor([extensionFor({
    provider: 'cursor',
    fetch: async () => {
      fetchCount += 1
      return catalogFor('cursor')
    },
  })])
  await refresher.refresh()
  await refresher.refresh()
  assert.equal(fetchCount, 1)

  // Stale caches (a rotated env key, dashboard model toggles) re-sync on the
  // next trigger once the freshness window has passed.
  clock.now += HARNESS_MODEL_CATALOG_FRESH_MS + 1
  await refresher.refresh()
  assert.equal(fetchCount, 2)
})

test('markFresh suppresses the refetch that follows a settings submit', async () => {
  let fetchCount = 0
  const { refresher, clock } = harnessFor([extensionFor({
    provider: 'cursor',
    fetch: async () => {
      fetchCount += 1
      return catalogFor('cursor')
    },
  })])
  refresher.markFresh('cursor')
  await refresher.refresh()
  assert.equal(fetchCount, 0)

  clock.now += HARNESS_MODEL_CATALOG_FRESH_MS + 1
  await refresher.refresh()
  assert.equal(fetchCount, 1)
})

test('skips disconnected harnesses without fetching', async () => {
  let fetchCount = 0
  const { refresher, cached } = harnessFor([extensionFor({
    provider: 'cursor',
    connected: false,
    fetch: async () => {
      fetchCount += 1
      return catalogFor('cursor')
    },
  })])
  await refresher.refresh()
  assert.equal(fetchCount, 0)
  assert.equal(cached.size, 0)
})

test('skips harnesses without models.fetch or a status controller', async () => {
  const { refresher, cached } = harnessFor([
    extensionFor({ provider: 'no-fetch', fetch: undefined }),
    extensionFor({ provider: 'no-status', status: undefined }),
  ])
  await refresher.refresh()
  assert.equal(cached.size, 0)
})

test('logs fetch failures, keeps no cache, and retries on the next trigger', async () => {
  let attempts = 0
  const { refresher, cached, warnings } = harnessFor([extensionFor({
    provider: 'cursor',
    fetch: async () => {
      attempts += 1
      if (attempts === 1) throw new Error('offline')
      return catalogFor('cursor')
    },
  })])
  await refresher.refresh()
  assert.equal(cached.size, 0)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /cursor/)

  await refresher.refresh()
  assert.equal(attempts, 2)
  assert.equal(cached.get('cursor')?.defaultModel, 'cursor/default')
})

test('concurrent triggers share one in-flight fetch per provider', async () => {
  let fetchCount = 0
  let releaseFetch = () => {}
  const gate = new Promise<void>((resolve) => {
    releaseFetch = resolve
  })
  const { refresher, cached } = harnessFor([extensionFor({
    provider: 'cursor',
    fetch: async () => {
      fetchCount += 1
      await gate
      return catalogFor('cursor')
    },
  })])
  const first = refresher.refresh()
  const second = refresher.refresh()
  releaseFetch()
  await Promise.all([first, second])
  assert.equal(fetchCount, 1)
  assert.equal(cached.get('cursor')?.defaultModel, 'cursor/default')
})

test('freshness and fetched catalogs are separated by credential source', async () => {
  let credentialSource = 'codex-config'
  const fetchedSources: string[] = []
  const cachedSources: string[] = []
  const extension: RuntimeManagedAgentExtension = {
    id: 'codex',
    provider: 'codex-bridge',
    rawAdapter: 'codex',
    models: {
      list: () => catalogFor('codex-bridge'),
      fetch: async (input = {}) => {
        const source = input.setupLaneId === 'codex-api-key' ? 'codex-api-key' : 'codex-config'
        fetchedSources.push(source)
        return {
          ...catalogFor('codex-bridge'),
          credentialSource: source,
          models: [{
            id: 'codex-bridge/default',
            label: 'Default',
            credentialSource: source,
          }],
        }
      },
    },
    settings: {
      status: async () => ({
        connected: true,
        credentialSource: 'auth-file',
        credentialType: 'oauth',
      }),
    },
    turn: {
      start: async () => {},
      abort: () => {},
    },
  }
  const refresher = createHarnessModelCatalogRefresher({
    listExtensions: () => [extension],
    cacheCatalog: (catalog) => cachedSources.push(catalog.credentialSource ?? 'none'),
    warn: () => {},
    now: () => 1_000,
    resolveInput: async () => ({
      setupLaneId: credentialSource === 'codex-api-key' ? 'codex-api-key' : 'codex-cli',
      credentialSource,
    }),
  })

  await refresher.refresh()
  await refresher.refresh()
  credentialSource = 'codex-api-key'
  await refresher.refresh()
  await refresher.refresh()

  assert.deepEqual(fetchedSources, ['codex-config', 'codex-api-key'])
  assert.deepEqual(cachedSources, ['codex-config', 'codex-api-key'])
})
