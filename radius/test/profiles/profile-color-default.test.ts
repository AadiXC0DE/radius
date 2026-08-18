import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  DEFAULT_PROFILE_COLOR_ID,
  getProfileColorDefinition,
  resolveProfileColor,
} from '../../src/shared/profiles/palette.ts'

const repoRoot = resolve(import.meta.dirname, '../..')

function readBrowserShellSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('profile color defaults to blue when no valid color is set', () => {
  assert.equal(DEFAULT_PROFILE_COLOR_ID, 'blue')
  assert.equal(getProfileColorDefinition(undefined).id, 'blue')
  assert.equal(getProfileColorDefinition('not-a-profile-color').id, 'blue')
  assert.equal(resolveProfileColor(null).id, 'blue')
  assert.equal(resolveProfileColor({ id: 'default' }).id, 'blue')
  assert.equal(resolveProfileColor({ id: 'work' }).id, 'blue')
  assert.equal(resolveProfileColor({ id: 'work', color: 'purple' }).id, 'purple')
})

test('profile creation uses the shared blue default instead of per-id colors', () => {
  const source = readBrowserShellSource('src/main/features/profiles/import/create-or-import-profile.ts')

  assert.match(source, /import \{ DEFAULT_PROFILE_COLOR_ID, isProfileColorId \} from '@shared\/profiles\/palette'/)
  assert.match(
    source,
    /const color = options\.color && isProfileColorId\(options\.color\)[\s\S]*\? options\.color[\s\S]*: DEFAULT_PROFILE_COLOR_ID/,
  )
  assert.doesNotMatch(source, /pickDeterministicProfileColorId/)
})
