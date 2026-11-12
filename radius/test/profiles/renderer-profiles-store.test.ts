import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererProfilesStore,
  type RendererProfilesHost,
} from '../../src/renderer/features/profiles/state/renderer-profiles-store.ts'
import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts.ts'

function profile(id: string, name = id): BrowserShellProfileRecord {
  return {
    id,
    name,
    avatar: '',
    partition: `persist:profile-${id}`,
    createdAtMs: 1,
    allowChromeHistory: true,
    allowChromeSettings: true,
    allowChromeWebUI: true,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}

function host(overrides: Partial<RendererProfilesHost> = {}): RendererProfilesHost {
  return {
    createProfile: async ({ name } = {}) => profile('created', name),
    getCurrentProfile: async () => ({ profile: profile('current') }),
    getCurrentProfileSync: () => ({ profile: profile('seed') }),
    listProfiles: async () => [profile('current')],
    onProfilesUpdated: () => () => {},
    openProfileWindow: async (profileId) => ({
      windowId: 1,
      created: false,
      profile: profile(profileId),
    }),
    switchProfile: async (profileId) => ({ windowId: 1, created: false, profile: profile(profileId) }),
    reportRefreshFallback: () => {},
    ...overrides,
  }
}

test('profile store seeds synchronously and preserves snapshot identity for equal refreshes', async () => {
  const source = new RendererProfilesStore(host({
    getCurrentProfile: async () => ({ profile: profile('seed') }),
    listProfiles: async () => [profile('seed')],
  }))
  const initial = source.getSnapshot()

  await source.refreshProfiles()

  assert.equal(source.getSnapshot(), initial)
  assert.equal(initial.ready, true)
  assert.equal(initial.currentProfile?.id, 'seed')
})

test('profile selection uses the same-surface command instead of opening a profile window', async () => {
  const selected: string[] = []
  const source = new RendererProfilesStore(host({
    openProfileWindow: async () => { throw new Error('Must not open a window') },
    switchProfile: async id => {
      selected.push(id)
      return { windowId: 1, created: false, profile: profile(id) }
    },
  }))
  await source.switchProfile('work')
  assert.deepEqual(selected, ['work'])
})

test('profile store ignores an older refresh that resolves after a newer one', async () => {
  const firstCurrent = deferred<{ profile: BrowserShellProfileRecord | null }>()
  const firstProfiles = deferred<BrowserShellProfileRecord[]>()
  let request = 0
  const source = new RendererProfilesStore(host({
    getCurrentProfile: () => {
      request += 1
      return request === 1
        ? firstCurrent.promise
        : Promise.resolve({ profile: profile('newer') })
    },
    listProfiles: () => request === 1
      ? firstProfiles.promise
      : Promise.resolve([profile('newer')]),
  }))

  const older = source.refreshProfiles()
  const newer = source.refreshProfiles()
  await newer
  firstCurrent.resolve({ profile: profile('older') })
  firstProfiles.resolve([profile('older')])
  await older

  assert.equal(source.getSnapshot().currentProfile?.id, 'newer')
})

test('profile store owns one host subscription for all consumers', async () => {
  let subscribeCount = 0
  let unsubscribeCount = 0
  let listener: (() => void) | null = null
  const source = new RendererProfilesStore(host({
    onProfilesUpdated: (nextListener) => {
      subscribeCount += 1
      listener = nextListener
      return () => { unsubscribeCount += 1 }
    },
  }))

  const first = source.subscribe(() => {})
  const second = source.subscribe(() => {})
  assert.equal(subscribeCount, 1)
  listener?.()
  await new Promise<void>((resolve) => setImmediate(resolve))
  first()
  assert.equal(unsubscribeCount, 0)
  second()
  assert.equal(unsubscribeCount, 1)
})

test('profile store preserves its fallback when the preload host is unavailable', async () => {
  const fallbacks: Array<{ fallbackProfileId: string | null }> = []
  const source = new RendererProfilesStore(host({
    getCurrentProfileSync: () => null,
    getCurrentProfile: () => {
      throw new Error('profile preload unavailable')
    },
    listProfiles: () => {
      throw new Error('profile preload unavailable')
    },
    onProfilesUpdated: () => {
      throw new Error('profile preload unavailable')
    },
    reportRefreshFallback: (detail) => {
      fallbacks.push({ fallbackProfileId: detail.fallbackProfileId })
    },
  }))

  const unsubscribe = source.subscribe(() => {})
  await source.refreshProfiles()
  unsubscribe()

  assert.equal(source.getSnapshot().ready, true)
  assert.equal(source.getSnapshot().currentProfile?.id, 'default')
  assert.deepEqual(fallbacks.at(-1), { fallbackProfileId: 'default' })
})

test('profile store routes create/open commands through main-process authority', async () => {
  const calls: string[] = []
  const source = new RendererProfilesStore(host({
    createProfile: async ({ name } = {}) => {
      calls.push(`create:${name}`)
      return profile('created', name)
    },
    openProfileWindow: async (profileId) => {
      calls.push(`open:${profileId}`)
      return {
        windowId: 1,
        created: true,
        profile: profile(profileId),
      }
    },
  }))

  const created = await source.createAndOpenProfile('Work')

  assert.equal(created?.id, 'created')
  assert.deepEqual(calls, ['create:Work', 'open:created'])
})

test('a transient refresh failure retains all known Spaces and current identity', async () => {
  let fails = false
  const source = new RendererProfilesStore(host({
    getCurrentProfileSync: () => ({ profile: profile('b') }),
    getCurrentProfile: async () => { if (fails) throw new Error('temporary'); return { profile: profile('b') } },
    listProfiles: async () => { if (fails) throw new Error('temporary'); return ['a', 'b', 'c'].map(id => profile(id)) },
  }))
  await source.refreshProfiles()
  const initial = source.getSnapshot()
  fails = true
  await source.refreshProfiles()
  assert.equal(source.getSnapshot(), initial)
  assert.equal(source.getSnapshot().currentProfile?.id, 'b')
  assert.deepEqual(source.getSnapshot().profiles.map(profile => profile.id), ['a', 'b', 'c'])
})


test('Space color pushes are window-local, do not reload Profiles, and win over stale reads', async () => {
  const pending = deferred<{ profile: BrowserShellProfileRecord }>()
  let receive: ((hex: string) => void) | undefined
  let reads = 0, disposed = false
  const source = new RendererProfilesStore(host({
    getCurrentProfile: () => { reads++; return pending.promise },
    onSpaceThemeUpdated: callback => { receive = callback; return () => { disposed = true } },
  }))
  const other = new RendererProfilesStore(host())
  const otherBefore = other.getSnapshot()
  const stop = source.subscribe(() => {})
  await Promise.resolve()
  receive!('#FABC12')
  assert.equal(source.getSnapshot().currentProfile?.spaceColorHex, '#FABC12')
  assert.equal(other.getSnapshot(), otherBefore)
  receive!('#54545C')
  receive!('invalid')
  assert.equal(source.getSnapshot().currentProfile?.spaceColorHex, '#54545C')
  assert.equal(reads, 1, 'preview pushes must not re-fetch Profiles')
  pending.resolve({ profile: { ...profile('seed'), spaceColorHex: '#7DAFEF' } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(source.getSnapshot().currentProfile?.spaceColorHex, '#54545C')
  stop(); assert.equal(disposed, true)
})
