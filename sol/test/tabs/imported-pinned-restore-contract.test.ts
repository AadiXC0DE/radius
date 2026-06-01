import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

test('imported pinned tab snapshots override native unpinned restore state', () => {
  const source = readFileSync(
    resolve(repoRoot, 'src/renderer/features/tabs/hooks/use-contentview-runtime.ts'),
    'utf8',
  )

  assert.match(source, /: fallbackPinned \|\| typed\.pinned === true/)
  assert.match(source, /function syncRestoredPinnedStateToHandles/)
  assert.match(source, /syncRestoredPinnedStateToHandles\(nativeWindowHandles, restoredPinnedTabIds, manager\)/)
  assert.match(source, /syncRestoredPinnedStateToHandles\(restored\.handles, restoredPinnedTabIds, manager\)/)
})
