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

test('host split-cell focus synchronously focuses the bound native guest', () => {
  assert.match(activeContentViewRegistrySource, /getCell: \(cellId: string \| null \| undefined\)/)
  assert.match(contentviewRuntimeSource, /activeContentViewRegistry\.getCell\(cellId\)/)
  assert.match(contentviewRuntimeSource, /const shouldFocusGuest = options\.origin !== 'native-guest-focus'/)
  assert.match(contentviewRuntimeSource, /focusTerminalContentView\([\s\S]*focusedContentView \?\? targetHandle/)
  assert.match(contentviewRuntimeSource, /\|\| focusContentViewGuest\(focusedContentView\)/)
  assert.match(contentviewRuntimeSource, /focusSplitCell\.focusGuest/)
  assert.match(contentviewRuntimeSource, /cause: \{ source: 'radius', label: 'runtime\.focus-split-cell' \}/)
})

test('native split-cell focus observations cannot refocus a guest or race the focused-state guard', () => {
  const alreadyFocusedGuardIndex = contentviewRuntimeSource.indexOf('const alreadyFocused =')
  const contentViewLookupIndex = contentviewRuntimeSource.indexOf(
    'const focusedContentView = activeContentViewRegistry.getCell(cellId)',
  )
  const guestFocusGateIndex = contentviewRuntimeSource.indexOf(
    "const shouldFocusGuest = options.origin !== 'native-guest-focus'",
  )
  const guestFocusCallIndex = contentviewRuntimeSource.indexOf('focusTerminalContentView(', guestFocusGateIndex)

  assert.notEqual(alreadyFocusedGuardIndex, -1)
  assert.notEqual(contentViewLookupIndex, -1)
  assert.notEqual(guestFocusGateIndex, -1)
  assert.notEqual(guestFocusCallIndex, -1)
  assert.ok(alreadyFocusedGuardIndex < contentViewLookupIndex)
  assert.ok(guestFocusGateIndex < guestFocusCallIndex)
  assert.match(contentviewRuntimeSource, /const focusedGuest = shouldFocusGuest && \(/)
  assert.match(contentviewRuntimeSource, /shouldFocusGuest &&\s*focusMode === 'chat-composer'/)
  assert.match(contentviewRuntimeSource, /focusOrigin: options\.origin \?\? 'host-intent'/)
})
