import test from 'node:test'
import assert from 'node:assert/strict'

import {
  isSurfaceStreaming,
  resolveSurfaceActiveTurnId,
} from '../../src/renderer/internal-pages/chat/surface-chat-turn-lifecycle.ts'
import type { BrowserShellChatEndPayload } from '../../src/shared/chat/contracts.ts'

// The surface attach/streaming decision is where the nasty turn-lifecycle races
// land (stop/end vs a stale hint, host activeTurnId going null). These pin the
// pure rules so the hook can't silently regress them.

test('the host-pushed hint wins, then a locally discovered turn, then null', () => {
  assert.equal(resolveSurfaceActiveTurnId('turn-hint', 'turn-discovered', null), 'turn-hint')
  assert.equal(resolveSurfaceActiveTurnId(null, 'turn-discovered', null), 'turn-discovered')
  assert.equal(resolveSurfaceActiveTurnId(undefined, null, null), null)
})

test('an ended turn is never resurrected, even when a stale id points back to it', () => {
  // After a stop, the host nulls activeTurnId; the hint falls back to a stale
  // discoveredTurnId that equals the just-ended turn. It must stay detached.
  assert.equal(resolveSurfaceActiveTurnId(null, 'turn-1', 'turn-1'), null)
  // And when the host re-surfaces the same ended id as a hint.
  assert.equal(resolveSurfaceActiveTurnId('turn-1', null, 'turn-1'), null)
})

test('a different live turn after one ended still attaches', () => {
  assert.equal(resolveSurfaceActiveTurnId('turn-2', 'turn-1', 'turn-1'), 'turn-2')
})

test('isSurfaceStreaming is true only while attached and not yet ended', () => {
  const end: BrowserShellChatEndPayload = { ok: true, reason: 'completed' }
  assert.equal(isSurfaceStreaming('turn-1', null), true)
  assert.equal(isSurfaceStreaming('turn-1', end), false)
  assert.equal(isSurfaceStreaming(null, null), false)
})
