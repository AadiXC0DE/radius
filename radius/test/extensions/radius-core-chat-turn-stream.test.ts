import test from 'node:test'
import assert from 'node:assert/strict'

import {
  isRadiusCoreHostApiPathAllowedForSurface,
  getRadiusCoreSurfaceAllowedSubscriptionPaths,
  getRadiusCoreSurfaceAllowedRequestPaths,
} from '../../src/shared/radius-core-surfaces/capabilities.ts'

// The chat surface owns its own reducer and subscribes directly to the raw
// turn-event stream relayed by the host. These capability paths are what make
// that subscription possible while keeping the per-surface boundary intact.

test('chat surface may subscribe to the raw turn-event stream', () => {
  assert.equal(isRadiusCoreHostApiPathAllowedForSurface('chat', 'chat.turnEvents', 'subscription'), true)
  assert.equal(isRadiusCoreHostApiPathAllowedForSurface('chat', 'chat.turnEnd', 'subscription'), true)
})

test('chat surface may resume a turn and discover its active turn', () => {
  assert.equal(isRadiusCoreHostApiPathAllowedForSurface('chat', 'chat.resumeTurn', 'request'), true)
  assert.equal(
    isRadiusCoreHostApiPathAllowedForSurface('chat', 'chat.activeTurnForConversation', 'request'),
    true,
  )
  assert.equal(
    isRadiusCoreHostApiPathAllowedForSurface('chat', 'chat.hydrateConversation', 'request'),
    true,
  )
})

test('turn-event stream is scoped to the chat surface only', () => {
  // The terminal surface must not be able to attach to chat turn streams.
  assert.equal(
    isRadiusCoreHostApiPathAllowedForSurface('terminal', 'chat.turnEvents', 'subscription'),
    false,
  )
  assert.equal(getRadiusCoreSurfaceAllowedSubscriptionPaths('terminal').includes('chat.turnEvents'), false)
})

test('chat surface subscription/request path sets include the new chat paths', () => {
  const subs = getRadiusCoreSurfaceAllowedSubscriptionPaths('chat')
  assert.ok(subs.includes('chat.turnEvents'))
  assert.ok(subs.includes('chat.turnEnd'))
  const reqs = getRadiusCoreSurfaceAllowedRequestPaths('chat')
  assert.ok(reqs.includes('chat.resumeTurn'))
  assert.ok(reqs.includes('chat.activeTurnForConversation'))
})
