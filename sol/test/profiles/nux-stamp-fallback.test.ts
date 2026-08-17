import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  BUNDLED_NUX_STAMP_CATALOG,
  BUNDLED_NUX_STAMP_OWNER_TAGS,
  getBundledFallbackStamp,
  getRandomBundledStampOwnerTag,
} from '../../src/main/features/nux/nux-stamps'

const repoRoot = resolve(import.meta.dirname, '../../..')

test('bundled NUX stamp fallback resolves every catalog asset', () => {
  assert.equal(
    BUNDLED_NUX_STAMP_CATALOG.reduce((total, stamp) => total + stamp.dropRatePercent, 0),
    100,
  )

  for (const stamp of BUNDLED_NUX_STAMP_CATALOG) {
    for (const variant of ['color', 'gray'] as const) {
      assert.equal(
        existsSync(resolve(repoRoot, 'website/public/stamps/nux', stamp.id, `${variant}.png`)),
        true,
        `${stamp.id} should include its ${variant} fallback asset`,
      )
    }
  }
})

test('bundled NUX stamp fallback honors reroll exclusions', () => {
  const excludedId = 'home'
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const stamp = getBundledFallbackStamp(
      (stampId, variant) => `/stamps/nux/${stampId}/${variant}.png`,
      { excludeId: excludedId },
    )
    assert.notEqual(stamp.id, excludedId)
    assert.equal(stamp.asset.url, `/stamps/nux/${stamp.id}/color.png`)
    assert.equal(stamp.grayAsset?.url, `/stamps/nux/${stamp.id}/gray.png`)
  }
})

test('bundled NUX stamp tag rerolls to a different developer phrase', () => {
  assert.ok(BUNDLED_NUX_STAMP_OWNER_TAGS.includes('Worktree Slinger'))
  assert.ok(BUNDLED_NUX_STAMP_OWNER_TAGS.includes('Contextmaxxer'))
  assert.ok(BUNDLED_NUX_STAMP_OWNER_TAGS.includes('Likes Pretty Apps'))

  for (const excludedTag of BUNDLED_NUX_STAMP_OWNER_TAGS) {
    assert.notEqual(getRandomBundledStampOwnerTag(excludedTag), excludedTag)
  }
})
