import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const contentviewRuntimeSource = readFileSync(
  new URL('../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts', import.meta.url),
  'utf8',
)

test('active page navigation and tab switches schedule native guest focus', () => {
  assert.match(contentviewRuntimeSource, /scheduleActiveContentViewFocus\(\{\s*focusMode: options\?\.focus,\s*reason: 'active-tab-navigation'/s)
  assert.match(contentviewRuntimeSource, /scheduleActiveContentViewFocus\(\{\s*focusMode: options\.focus,\s*reason: 'tab-switch'/s)
  assert.match(contentviewRuntimeSource, /reason: 'observed-active-tab-navigation'/)
  assert.match(contentviewRuntimeSource, /activeContentViewRegistry\.getActive\(\)/)
  assert.match(contentviewRuntimeSource, /focusContentViewGuest\(activeContentView\)/)
})
