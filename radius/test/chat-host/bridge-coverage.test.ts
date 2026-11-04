import test from 'node:test'
import assert from 'node:assert/strict'

import { CHAT_COMMAND_HANDLING } from '../../src/shared/internal-pages/chat-command-handling.ts'
import {
  RADIUS_CORE_REQUEST_PATHS,
  RADIUS_CORE_SUBSCRIPTION_PATHS,
  allConfiguredRequestPaths,
  allConfiguredSubscriptionPaths,
} from '../../src/shared/radius-core-surfaces/capabilities.ts'
import capabilitiesConfig from '../../src/shared/radius-core-surfaces/capabilities.json'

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

// ---- Bridge 2: radius-core RPC path parity (types ↔ capabilities.json) -------

// Some paths are granted per surface instead of through a shared group (for
// example fs.write is only granted to the files surface via its `requestPaths`),
// so parity has to include those surface-level grants too.
type SurfacePathDeclaration = { requestPaths?: readonly string[]; subscriptionPaths?: readonly string[] }
const surfaceDeclarations = Object.values(
  capabilitiesConfig.surfaces as Record<string, SurfacePathDeclaration>,
)

function configuredPaths(groupPaths: readonly string[], key: keyof SurfacePathDeclaration): string[] {
  return [...new Set([
    ...groupPaths,
    ...surfaceDeclarations.flatMap((surface) => surface[key] ?? []),
  ])].sort()
}

test('radius-core request paths: typed union matches capabilities.json', () => {
  assert.deepEqual(
    [...RADIUS_CORE_REQUEST_PATHS].sort(),
    configuredPaths(allConfiguredRequestPaths(), 'requestPaths'),
  )
})

test('radius-core subscription paths: typed union matches capabilities.json', () => {
  assert.deepEqual(
    [...RADIUS_CORE_SUBSCRIPTION_PATHS].sort(),
    configuredPaths(allConfiguredSubscriptionPaths(), 'subscriptionPaths'),
  )
})

// ---- Bridge 3: snapshot input coverage (documentation-as-test) -----------

// Declarative record of which host stores feed ChatPageSnapshot and whether the
// host bridge subscribes to them (so a state change actually re-pushes). This is
// "loud + tested" rather than compile-time: full type enforcement of "pushed
// after every mutation" isn't expressible in TS.
const SNAPSHOT_INPUT_SUBSCRIBED: Record<string, boolean> = {
  streamingSession: true, // BrowserShellStreamingSessionService.subscribe
  radiusTurnStore: true, // browserShellRadiusTurnStore.subscribe (lifecycle-gated)
  projectGitSurface: true, // subscribeProjectGitSurfaceStatus
  favicon: true, // conversationFaviconStatusById (pushed with session/turn)
  runtimeSelection: true, // runtimeSelectionRevision schedules an active chat snapshot refresh
}

test('chat:snapshot — snapshot-input subscription status is documented', () => {
  const unsubscribed = Object.entries(SNAPSHOT_INPUT_SUBSCRIBED)
    .filter(([, subscribed]) => !subscribed)
    .map(([store]) => store)
  console.log('[bridge-coverage] snapshot inputs without a push subscription:\n  ' + (unsubscribed.join('\n  ') || '(none)'))
  assert.deepEqual(unsubscribed, [])
})
