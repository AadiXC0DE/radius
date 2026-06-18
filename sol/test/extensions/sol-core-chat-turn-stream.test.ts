import test from 'node:test'
import assert from 'node:assert/strict'

import {
  isSolCoreHostApiPathAllowedForSurface,
  getSolCoreSurfaceAllowedSubscriptionPaths,
  getSolCoreSurfaceAllowedRequestPaths,
} from '../../src/shared/sol-core-surfaces/capabilities.ts'

// The chat surface owns its own reducer and subscribes directly to the raw
// turn-event stream relayed by the host. These capability paths are what make
// that subscription possible while keeping the per-surface boundary intact.

test('chat surface may subscribe to the raw turn-event stream', () => {
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'chat.turnEvents', 'subscription'), true)
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'chat.turnEnd', 'subscription'), true)
})

test('chat surface may resume a turn and discover its active turn', () => {
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'chat.resumeTurn', 'request'), true)
  assert.equal(
    isSolCoreHostApiPathAllowedForSurface('chat', 'chat.activeTurnForConversation', 'request'),
    true,
  )
  // Existing chat request path is preserved.
  assert.equal(isSolCoreHostApiPathAllowedForSurface('chat', 'chat.generateTitle', 'request'), true)
})

test('turn-event stream is scoped to the chat surface only', () => {
  // The terminal surface must not be able to attach to chat turn streams.
  assert.equal(
    isSolCoreHostApiPathAllowedForSurface('terminal', 'chat.turnEvents', 'subscription'),
    false,
  )
  assert.equal(getSolCoreSurfaceAllowedSubscriptionPaths('terminal').includes('chat.turnEvents'), false)
})

test('chat surface subscription/request path sets include the new chat paths', () => {
  const subs = getSolCoreSurfaceAllowedSubscriptionPaths('chat')
  assert.ok(subs.includes('chat.turnEvents'))
  assert.ok(subs.includes('chat.turnEnd'))
  const reqs = getSolCoreSurfaceAllowedRequestPaths('chat')
  assert.ok(reqs.includes('chat.resumeTurn'))
  assert.ok(reqs.includes('chat.activeTurnForConversation'))
})
