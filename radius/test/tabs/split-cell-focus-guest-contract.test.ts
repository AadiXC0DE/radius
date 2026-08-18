import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const contentviewRuntimeSource = readFileSync(
  new URL('../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts', import.meta.url),
  'utf8',
)
const activeContentViewRegistrySource = readFileSync(
  new URL('../../src/renderer/features/tabs/state/active-contentview-registry.ts', import.meta.url),
  'utf8',
)

test('split cell focus synchronously focuses the bound native guest', () => {
  assert.match(activeContentViewRegistrySource, /getCell: \(cellId: string \| null \| undefined\)/)
  assert.match(contentviewRuntimeSource, /activeContentViewRegistry\.getCell\(cellId\)/)
  assert.match(contentviewRuntimeSource, /focusTerminalContentView\([\s\S]*focusedContentView \?\? targetHandle/)
  assert.match(contentviewRuntimeSource, /\|\| focusContentViewGuest\(focusedContentView\)/)
  assert.match(contentviewRuntimeSource, /focusSplitCell\.focusGuest/)
  assert.match(contentviewRuntimeSource, /cause: \{ source: 'radius', label: 'runtime\.focus-split-cell' \}/)
})
