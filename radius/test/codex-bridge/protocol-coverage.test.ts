import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

// Diffs the committed app-server protocol snapshot (see
// scripts/snapshot-codex-protocol.mjs) against what Radius's codex integration
// actually handles, so a codex bump that changes the wire contract fails here
// with named methods instead of surfacing as silent chat-surface bugs.

const snapshotPath = join(
  import.meta.dirname,
  'protocol-snapshot/codex_app_server_protocol.v2.schemas.json',
)
const normalizerPath = join(
  import.meta.dirname,
  '../../src/main/lib/codex/codex-canonical-events.ts',
)
const runnerPath = join(
  import.meta.dirname,
  '../../src/main/lib/codex/codex-bridge-runner.ts',
)

// Methods from older app-server protocols that Radius still references for
// back-compat but that no longer exist in the pinned schema. A method listed
// here must NOT be in the snapshot; drop the entry once the reference goes.
const LEGACY_NOTIFICATION_METHODS = new Set([
  'approval/granted',
  'approval/requested',
  'item/delta',
  'item/reasoning/completed',
  'item/reasoning/contentPartAdded',
  'item/reasoning/contentPartDone',
  'item/reasoning/summaryPartDone',
  'thread/created',
  'thread/updated',
  'turn/failed',
  'turn/progress',
])

type SchemaUnion = {
  oneOf: Array<{ properties: { method: { enum: string[] } } }>
}

function unionMethods(union: SchemaUnion): Set<string> {
  return new Set(union.oneOf.map((variant) => variant.properties.method.enum[0]))
}

const schema = JSON.parse(readFileSync(snapshotPath, 'utf8')) as {
  definitions: {
    ServerNotification: SchemaUnion
    ClientRequest: SchemaUnion
    ThreadItem: { oneOf: Array<{ properties: { type: { enum: string[] } } }> }
    MessagePhase: { oneOf: Array<{ enum: string[] }> }
  }
}
const serverNotificationMethods = unionMethods(schema.definitions.ServerNotification)
const clientRequestMethods = unionMethods(schema.definitions.ClientRequest)

const normalizerSource = readFileSync(normalizerPath, 'utf8')
const runnerSource = readFileSync(runnerPath, 'utf8')

function quotedStrings(source: string, pattern: RegExp): Set<string> {
  const matches = new Set<string>()
  for (const match of source.matchAll(pattern)) {
    matches.add(match[1])
  }
  return matches
}

const explicitlyHandled = quotedStrings(normalizerSource, /method === '([^']+)'/g)
const ignoredBlock = normalizerSource.match(
  /IGNORED_CODEX_NOTIFICATION_METHODS = new Set\(\[([^\]]+)\]\)/,
)?.[1]
assert.ok(ignoredBlock, 'normalizer defines IGNORED_CODEX_NOTIFICATION_METHODS')
const explicitlyIgnored = quotedStrings(ignoredBlock, /'([^']+)'/g)

// Known unrendered item variants, not a claim of complete item support. Unlike
// notification-name coverage, this inventory catches new variants inside the
// existing item/started and item/completed envelopes. See the upgrade audit for
// the native subagent/compaction gaps and the distinction from Radius agents.
const UNRENDERED_THREAD_ITEM_TYPES = new Set([
  'hookPrompt',
  'functionCallOutput',
  'collabAgentToolCall',
  'subAgentActivity',
  'imageView',
  'sleep',
  'imageGeneration', // Disabled at app-server launch.
  'enteredReviewMode',
  'exitedReviewMode',
  'contextCompaction',
])

test('protocol snapshot includes the experimental API enabled by the client', () => {
  const meta = JSON.parse(readFileSync(join(import.meta.dirname, 'protocol-snapshot/meta.json'), 'utf8'))
  assert.equal(meta.experimentalApi, true)
  assert.ok(clientRequestMethods.has('thread/sample'))
})

test('every thread item variant is normalized or recorded as an unrendered surface', () => {
  const handledItems = quotedStrings(normalizerSource, /case '([^']+)':/g)
  handledItems.add('userMessage') // Deliberately omitted: Radius owns user-message presentation.
  const itemTypes = schema.definitions.ThreadItem.oneOf.map((variant) => variant.properties.type.enum[0])
  const unrendered = itemTypes.filter((type) => !handledItems.has(type)).sort()
  assert.deepEqual(unrendered, [...UNRENDERED_THREAD_ITEM_TYPES].sort(),
    'Review new item variants or remove newly supported variants from the known gaps inventory.')
})

test('every assistant message phase survives normalization', () => {
  const phases = schema.definitions.MessagePhase.oneOf.flatMap((variant) => variant.enum).sort()
  const handled = quotedStrings(normalizerSource, /item\.phase === '([^']+)'/g)
  assert.deepEqual([...handled].sort(), phases)
})

test('every app-server notification method is handled or explicitly ignored', () => {
  // No item/* family exemption: a new item notification must be explicitly
  // handled or explicitly ignored — the generic item branch silently drops
  // item shapes normalizeItemEvent does not understand, which is exactly the
  // failure mode this gate exists to catch.
  const uncovered = [...serverNotificationMethods].filter((method) => (
    !explicitlyHandled.has(method) &&
    !explicitlyIgnored.has(method)
  )).sort()

  assert.deepEqual(
    uncovered,
    [],
    'New app-server notification methods appeared in the protocol snapshot. '
    + 'Handle them in codex-canonical-events.ts or add them to '
    + 'IGNORED_CODEX_NOTIFICATION_METHODS as a deliberate decision.',
  )
})

test('normalizer does not reference notification methods the protocol dropped', () => {
  const referenced = [...explicitlyHandled, ...explicitlyIgnored]
  const stale = referenced.filter((method) => (
    method.includes('/') &&
    !serverNotificationMethods.has(method) &&
    !LEGACY_NOTIFICATION_METHODS.has(method)
  )).sort()

  assert.deepEqual(
    stale,
    [],
    'These methods are referenced by the normalizer but absent from the pinned '
    + 'protocol snapshot. Remove them or record them in LEGACY_NOTIFICATION_METHODS.',
  )

  const resurrected = [...LEGACY_NOTIFICATION_METHODS]
    .filter((method) => serverNotificationMethods.has(method))
    .sort()
  assert.deepEqual(
    resurrected,
    [],
    'These methods are marked legacy but exist in the pinned protocol snapshot.',
  )
})

test('every request method the runner sends exists in the protocol', () => {
  const sentMethods = quotedStrings(runnerSource, /client\.request(?:<[^>]+>)?\('([^']+)'/g)
  assert.ok(sentMethods.size >= 5, `expected runner request methods, found ${sentMethods.size}`)
  const missing = [...sentMethods].filter((method) => !clientRequestMethods.has(method)).sort()
  assert.deepEqual(
    missing,
    [],
    'The runner sends request methods that do not exist in the pinned protocol snapshot.',
  )
})
