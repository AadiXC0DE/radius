import assert from 'node:assert/strict'
import test from 'node:test'

import {
  cacheNewtabPresentationSeed,
  clearStagedNewtabPresentationSeed,
  createNewtabPresentationSeed,
  parseNewtabPresentationSeed,
  readCachedNewtabPresentationSeed,
  readNewtabPresentationSeedFromUrl,
  readStagedNewtabPresentationSeed,
  stageNewtabPresentationSeed,
  stripNewtabPresentationSeedFromUrl,
  withNewtabPresentationSeed,
} from '../../src/shared/internal-pages/newtab-presentation-seed.ts'

function makeSeed(options: {
  profileId?: string
  colorHex?: string
  model?: string
  permissionMode?: 'ask' | 'auto-approve' | 'bypass'
} = {}) {
  return createNewtabPresentationSeed({
    profile: {
      id: options.profileId ?? 'default',
      colorId: 'blue',
      colorHex: options.colorHex ?? '#7DAFEF',
      offTheRecord: false,
    },
    runtime: {
      selection: {
        provider: 'claude-code',
        model: options.model ?? 'claude-code/opus',
        intelligenceLevel: 'high',
        speed: 'standard',
        agentExecutionMode: 'project',
        permissionMode: options.permissionMode ?? 'ask',
        chatMode: 'agent',
      },
      modelLabel: 'Opus',
      intelligenceLabel: 'High',
      intelligenceBars: 3,
      showIntelligence: true,
    },
  })
}

test('presentation seeds are deterministic and generation changes with visible inputs', () => {
  const first = makeSeed()
  const same = makeSeed()
  const changedProfile = makeSeed({ profileId: 'secondary' })
  const changedModel = makeSeed({ model: 'claude-code/sonnet' })

  assert.equal(first.generation, same.generation)
  assert.notEqual(first.generation, changedProfile.generation)
  assert.notEqual(first.generation, changedModel.generation)
})

test('presentation seed rides on the first navigation and is removed from the stable route', () => {
  const seed = makeSeed()
  const seededUrl = withNewtabPresentationSeed('radius://chat/?id=chat%3Aone', seed)

  assert.deepEqual(readNewtabPresentationSeedFromUrl(seededUrl), seed)
  assert.match(seededUrl, /radiusColorHex=%237DAFEF/)
  assert.match(seededUrl, /radiusOffTheRecord=0/)
  assert.equal(stripNewtabPresentationSeedFromUrl(seededUrl), 'radius://chat/?id=chat%3Aone')
})

test('cached presentation seeds remain profile-partition local and reject tampering', () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  }
  const seed = makeSeed()
  cacheNewtabPresentationSeed(storage, seed)
  assert.deepEqual(readCachedNewtabPresentationSeed(storage), seed)

  const tampered = {
    ...seed,
    profile: { ...seed.profile, colorHex: '#EC9A7C' },
  }
  assert.equal(parseNewtabPresentationSeed(tampered), null)
})

test('a short-lived staged seed bridges an immediate next-tab creation race', () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  }
  const seed = makeSeed({ permissionMode: 'auto-approve' })

  stageNewtabPresentationSeed(storage, seed, 1_000)
  assert.deepEqual(
    readStagedNewtabPresentationSeed(storage, {
      profileId: 'default',
      nowMs: 1_004,
    }),
    seed,
  )
  assert.equal(
    clearStagedNewtabPresentationSeed(storage, seed.generation),
    true,
  )
  assert.equal(readStagedNewtabPresentationSeed(storage, { nowMs: 1_005 }), null)
})

test('staged seeds expire and cannot cross profiles', () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  }
  const seed = makeSeed()

  stageNewtabPresentationSeed(storage, seed, 1_000)
  assert.equal(
    readStagedNewtabPresentationSeed(storage, {
      profileId: 'secondary',
      nowMs: 1_001,
    }),
    null,
  )

  stageNewtabPresentationSeed(storage, seed, 1_000)
  assert.equal(
    readStagedNewtabPresentationSeed(storage, { nowMs: 7_000 }),
    null,
  )
})

test('normal and private profile caches cannot read each other', () => {
  const normalValues = new Map<string, string>()
  const privateValues = new Map<string, string>()
  const storage = (values: Map<string, string>) => ({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  })
  const normalSeed = makeSeed({ profileId: 'default' })
  const privateSeed = createNewtabPresentationSeed({
    ...makeSeed({ profileId: 'private' }),
    profile: {
      id: 'private',
      colorId: 'purple',
      colorHex: '#AC97E8',
      offTheRecord: true,
    },
  })

  cacheNewtabPresentationSeed(storage(normalValues), normalSeed)
  cacheNewtabPresentationSeed(storage(privateValues), privateSeed)

  assert.equal(readCachedNewtabPresentationSeed(storage(normalValues))?.profile.id, 'default')
  assert.equal(readCachedNewtabPresentationSeed(storage(privateValues))?.profile.id, 'private')
})
