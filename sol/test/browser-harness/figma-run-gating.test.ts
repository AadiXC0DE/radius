import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  BROWSER_HARNESS_DEFAULT_ACTIVE_TOOL_NAMES,
  BROWSER_HARNESS_TOOL_NAMES,
  SKILL_GATED_TOOL_NAMES,
} from '../../src/main/lib/pi/runtime-extension/tools/tool-names.ts'

// figma_run is the Track B editing tier. It must be REGISTERED (so it can be activated once the
// agent reads the figma skill) but NOT active by default (so it doesn't exist for the model on
// unrelated tasks). These assertions guard that gating contract.

test('figma_run is registered (present in BROWSER_HARNESS_TOOL_NAMES)', () => {
  assert.ok(
    (BROWSER_HARNESS_TOOL_NAMES as readonly string[]).includes('figma_run'),
    'figma_run must stay in BROWSER_HARNESS_TOOL_NAMES so registerBrowserHarnessTools registers it',
  )
})

test('figma_run is NOT in the default-active tool set', () => {
  assert.ok(
    !BROWSER_HARNESS_DEFAULT_ACTIVE_TOOL_NAMES.includes('figma_run'),
    'figma_run must be excluded from the default-active set — it is skill-gated',
  )
})

test('figma_run is the skill-gated tool', () => {
  assert.deepEqual([...SKILL_GATED_TOOL_NAMES], ['figma_run'])
})

test('default-active set is exactly the registered set minus the gated tools', () => {
  const expected = (BROWSER_HARNESS_TOOL_NAMES as readonly string[]).filter(
    (name) => !(SKILL_GATED_TOOL_NAMES as readonly string[]).includes(name),
  )
  assert.deepEqual([...BROWSER_HARNESS_DEFAULT_ACTIVE_TOOL_NAMES], expected)
})
