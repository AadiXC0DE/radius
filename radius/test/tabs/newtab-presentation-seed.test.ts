import assert from 'node:assert/strict'
import test from 'node:test'

import {
  cacheNewtabPresentationSeed,
  createNewtabPresentationSeed,
  parseNewtabPresentationSeed,
  readCachedNewtabPresentationSeed,
  readNewtabPresentationSeedFromUrl,
  stripNewtabPresentationSeedFromUrl,
  withNewtabPresentationSeed,
} from '../../src/shared/internal-pages/newtab-presentation-seed.ts'

function makeSeed(options: { profileId?: string; colorHex?: string; model?: string } = {}) {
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
        permissionMode: 'ask',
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
