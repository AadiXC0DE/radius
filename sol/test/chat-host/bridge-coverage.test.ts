import test from 'node:test'
import assert from 'node:assert/strict'

import { CHAT_COMMAND_HANDLING } from '../../src/shared/internal-pages/chat-command-handling.ts'
import {
  SOL_CORE_REQUEST_PATHS,
  SOL_CORE_SUBSCRIPTION_PATHS,
  allConfiguredRequestPaths,
  allConfiguredSubscriptionPaths,
} from '../../src/shared/sol-core-surfaces/capabilities.ts'

/**
 * Single "we know the gaps" report for the chat surface bridges. The compile-time
 * guarantees (the exhaustive command handler map, the Record<…> registries, the
 * assertNever event/renderer switches) prevent silent drops at build time; this
 * test prints/locks the live inventory so an intentional change to the gap set is
 * a visible, reviewed diff rather than a quiet regression.
 */

// ---- Bridge 1: chat:command coverage -------------------------------------

// All chat:command variants are now wired. If a future command is left
// unhandled, add it here so the lock test documents the intentional gap.
const KNOWN_COMMAND_GAPS: readonly string[] = []

test('chat:command — every variant is classified handled or an explicit gap', () => {
  const gaps = Object.entries(CHAT_COMMAND_HANDLING)
    .filter(([, status]) => status !== true)
    .map(([type, reason]) => `${type}: ${reason}`)
  // Surface the live gap list in test output.
  console.log('[bridge-coverage] chat:command gaps:\n  ' + (gaps.join('\n  ') || '(none)'))

  // Every gap reason is a non-empty string.
  for (const [type, status] of Object.entries(CHAT_COMMAND_HANDLING)) {
    if (status !== true) {
      assert.equal(typeof status, 'string', `${type} gap must carry a reason`)
      assert.ok((status as string).length > 0, `${type} gap reason must be non-empty`)
    }
  }
})

test('chat:command — the known gap set is locked (wiring one requires updating this test)', () => {
  const gapTypes = Object.entries(CHAT_COMMAND_HANDLING)
    .filter(([, status]) => status !== true)
    .map(([type]) => type)
    .sort()
  assert.deepEqual(gapTypes, [...KNOWN_COMMAND_GAPS].sort())
})

// ---- Bridge 2: sol-core RPC path parity (types ↔ capabilities.json) -------

test('sol-core request paths: typed union matches capabilities.json', () => {
  assert.deepEqual(
    [...SOL_CORE_REQUEST_PATHS].sort(),
    [...allConfiguredRequestPaths()].sort(),
  )
})

test('sol-core subscription paths: typed union matches capabilities.json', () => {
  assert.deepEqual(
    [...SOL_CORE_SUBSCRIPTION_PATHS].sort(),
    [...allConfiguredSubscriptionPaths()].sort(),
  )
})

// ---- Bridge 3: snapshot input coverage (documentation-as-test) -----------

// Declarative record of which host stores feed ChatPageSnapshot and whether the
// host bridge subscribes to them (so a state change actually re-pushes). This is
// "loud + tested" rather than compile-time: full type enforcement of "pushed
// after every mutation" isn't expressible in TS.
const SNAPSHOT_INPUT_SUBSCRIBED: Record<string, boolean> = {
  streamingSession: true, // BrowserShellStreamingSessionService.subscribe
  solTurnStore: true, // browserShellSolTurnStore.subscribe (lifecycle-gated)
  projectGitSurface: true, // subscribeProjectGitSurfaceStatus
  favicon: true, // conversationFaviconStatusById (pushed with session/turn)
  runtimeSelection: false, // KNOWN GAP: update-runtime mutates host state but no subscription re-pushes
}

test('chat:snapshot — snapshot-input subscription status is documented', () => {
  const unsubscribed = Object.entries(SNAPSHOT_INPUT_SUBSCRIBED)
    .filter(([, subscribed]) => !subscribed)
    .map(([store]) => store)
  console.log('[bridge-coverage] snapshot inputs without a push subscription:\n  ' + (unsubscribed.join('\n  ') || '(none)'))
  // Locked: the runtime-selection store is the one known un-pushed input
  // (model/intelligence/speed/chatMode/permissionMode don't reflect until a turn
  // lifecycle event fires). Subscribing it should flip this to true.
  assert.deepEqual(unsubscribed, ['runtimeSelection'])
})
