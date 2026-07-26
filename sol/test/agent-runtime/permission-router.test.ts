import test from 'node:test'
import assert from 'node:assert/strict'

import type { AgentPermissionDecisionOption } from '@inspector/chat-core'

import {
  awaitPermissionDecision,
  cancelPermissionsForRequest,
  resolvePermissionReply,
} from '../../src/main/lib/agent-runtime/permission-router.ts'

const DECISIONS: AgentPermissionDecisionOption[] = [
  { id: 'allow_once', label: 'Allow once' },
  { id: 'allow_always', label: 'Always allow' },
  { id: 'deny', label: 'Deny' },
]

test('permission router carries denial guidance from the renderer reply', async () => {
  const result = awaitPermissionDecision({
    requestId: 'request-guidance',
    permissionId: 'permission-guidance',
    decisions: DECISIONS,
  })

  assert.equal(resolvePermissionReply({
    requestId: 'request-guidance',
    permissionId: 'permission-guidance',
    decision: 'deny',
    guidance: 'Use a safer command instead.',
  }), true)

  assert.deepEqual(await result, {
    decision: 'deny',
    guidance: 'Use a safer command instead.',
    answers: undefined,
  })
})

test('permission router ignores guidance for allow decisions', async () => {
  const result = awaitPermissionDecision({
    requestId: 'request-allow',
    permissionId: 'permission-allow',
    decisions: DECISIONS,
  })

  resolvePermissionReply({
    requestId: 'request-allow',
    permissionId: 'permission-allow',
    decision: 'allow_once',
    guidance: 'This text should not be forwarded.',
  })

  assert.deepEqual(await result, {
    decision: 'allow_once',
    guidance: undefined,
    answers: undefined,
  })
})

test('permission router cancels pending prompts as deny without guidance', async () => {
  const result = awaitPermissionDecision({
    requestId: 'request-cancel',
    permissionId: 'permission-cancel',
    decisions: DECISIONS,
  })

  cancelPermissionsForRequest('request-cancel')

  assert.deepEqual(await result, { decision: 'deny' })
})

test('permission router reports whether a reply reached a live waiter', () => {
  assert.equal(resolvePermissionReply({
    requestId: 'missing-request',
    permissionId: 'missing-permission',
    decision: 'allow_once',
  }), false)
})
