import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentPermissionRequest } from '@inspector/chat-core'
import type { RuntimeAgentCanonicalEventInput } from '../../src/main/lib/agent-runtime/extensions/types.ts'
import { cancelPermissionsForRequest, resolvePermissionReply } from '../../src/main/lib/agent-runtime/permission-router.ts'
import { CodexCanonicalEventNormalizer } from '../../src/main/lib/codex/codex-canonical-events.ts'
import { handleCodexMcpApprovalRequest } from '../../src/main/lib/codex/mcp-approvals.ts'

function confirmation(meta: Record<string, unknown> = {}): Record<string, unknown> {
  // Captured from the bundled Codex 0.159.2 app-server with an isolated MCP.
  return {
    threadId: 'thread', turnId: 'turn', serverName: 'fixture', mode: 'form',
    message: 'Allow the fixture MCP server to run tool "search_notes"?',
    requestedSchema: { type: 'object', properties: {} },
    _meta: { codex_approval_kind: 'mcp_tool_call', tool_description: 'Search notes', tool_params: { query: 'synthetic' }, ...meta },
  }
}

function prompt(event: RuntimeAgentCanonicalEventInput): AgentPermissionRequest {
  assert.equal(event.kind, 'permission.requested')
  assert.equal(event.status, 'blocked')
  return event.payload.request as AgentPermissionRequest
}

for (const [decision, action] of [['allow_once', 'accept'], ['deny', 'decline']] as const) {
  test(`MCP ${decision} uses the shared permission router and returns native ${action}`, async () => {
    const result = await handleCodexMcpApprovalRequest({
      params: confirmation(), requestId: decision, normalizer: new CodexCanonicalEventNormalizer(), isCancelled: () => false,
      emit: (event) => {
        const request = prompt(event)
        assert.deepEqual(request.details?.mcp, { serverName: 'fixture', arguments: { query: 'synthetic' } })
        assert.equal(request.details?.reason, 'Search notes')
        assert.equal(request.defaultToNo, true)
        assert.equal(event.payload.toolName, 'CodexMcpApproval')
        assert.deepEqual(request.decisions.map((option) => option.id), ['allow_once', 'deny'])
        // A synchronous reply proves the waiter exists before event delivery.
        assert.equal(resolvePermissionReply({ requestId: decision, permissionId: request.permissionId, decision }), true)
      },
    })
    assert.deepEqual(result, { action })
  })
}

for (const persist of ['session', 'always', ['session', 'always']] as const) {
  test(`MCP only remembers the native offered scope ${JSON.stringify(persist)}`, async () => {
    const scope = Array.isArray(persist) ? 'session' : persist
    const result = await handleCodexMcpApprovalRequest({
      params: confirmation({ persist }), requestId: 'remember', normalizer: new CodexCanonicalEventNormalizer(), isCancelled: () => false,
      emit: (event) => {
        const request = prompt(event)
        assert.equal(request.decisions.find((option) => option.id === 'allow_always')?.label,
          scope === 'session' ? 'Allow for this session' : 'Always allow this tool')
        resolvePermissionReply({ requestId: request.requestId, permissionId: request.permissionId, decision: 'allow_always' })
      },
    })
    assert.deepEqual(result, { action: 'accept', _meta: { persist: scope } })
  })
}

test('MCP unoffered persistence cannot turn a reply into blanket approval', async () => {
  const result = await handleCodexMcpApprovalRequest({
    params: confirmation({ persist: 'everything' }), requestId: 'unoffered', normalizer: new CodexCanonicalEventNormalizer(), isCancelled: () => false,
    emit: (event) => {
      const request = prompt(event)
      resolvePermissionReply({ requestId: request.requestId, permissionId: request.permissionId, decision: 'allow_always' })
    },
  })
  assert.deepEqual(result, { action: 'decline' })
})

test('concurrent MCP confirmations retain independent identities; stale or wrong-turn replies cannot approve', async () => {
  const requests: AgentPermissionRequest[] = []
  let cancelled = false
  const start = () => handleCodexMcpApprovalRequest({
    params: confirmation(), requestId: 'concurrent', normalizer: new CodexCanonicalEventNormalizer(), isCancelled: () => cancelled,
    emit: (event) => { requests.push(prompt(event)) },
  })
  const first = start()
  const second = start()
  try {
    assert.notEqual(requests[0].permissionId, requests[1].permissionId)
    assert.equal(resolvePermissionReply({ requestId: 'wrong-turn', permissionId: requests[0].permissionId, decision: 'allow_once' }), false)
    assert.equal(resolvePermissionReply({ requestId: 'concurrent', permissionId: requests[1].permissionId, decision: 'allow_once' }), true)
    assert.deepEqual(await second, { action: 'accept' })
    assert.equal(resolvePermissionReply({ requestId: 'concurrent', permissionId: requests[1].permissionId, decision: 'allow_once' }), false)
    cancelled = true
    cancelPermissionsForRequest('concurrent')
    assert.deepEqual(await first, { action: 'cancel' })
  } finally { cancelPermissionsForRequest('concurrent') }
})

test('MCP teardown before delivery emits no orphan prompt', async () => {
  assert.deepEqual(await handleCodexMcpApprovalRequest({
    params: confirmation(), requestId: 'ended', normalizer: new CodexCanonicalEventNormalizer(), isCancelled: () => true,
    emit: () => assert.fail('cancelled turn must not present an approval'),
  }), { action: 'cancel' })
})

test('failed MCP prompt delivery removes only its own waiter', async () => {
  let permissionId = ''
  await assert.rejects(handleCodexMcpApprovalRequest({
    params: confirmation(), requestId: 'delivery', normalizer: new CodexCanonicalEventNormalizer(), isCancelled: () => false,
    emit: (event) => { permissionId = prompt(event).permissionId; throw new Error('closed sink') },
  }), /closed sink/)
  assert.equal(resolvePermissionReply({ requestId: 'delivery', permissionId, decision: 'allow_once' }), false)
})

test('unsupported MCP inputs and URL authentication are cancelled with a visible explanation', async () => {
  for (const override of [
    { mode: 'url', url: 'https://example.test/oauth' },
    { requestedSchema: { type: 'object', properties: { password: { type: 'string' } }, required: ['password'] } },
    { _meta: {} },
    { serverName: '' },
  ]) {
    const notices: RuntimeAgentCanonicalEventInput[] = []
    assert.deepEqual(await handleCodexMcpApprovalRequest({
      params: { ...confirmation(), ...override }, requestId: 'unsupported', normalizer: new CodexCanonicalEventNormalizer(),
      isCancelled: () => false, emit: (event) => { notices.push(event) },
    }), { action: 'cancel' })
    assert.equal(notices[0].kind, 'system.notice')
    assert.match(String(notices[0].payload.message), /cannot display yet/)
  }
})

test('failed native MCP calls preserve their actual error as a terminal failure', () => {
  const normalizer = new CodexCanonicalEventNormalizer()
  const [event] = normalizer.normalize({ method: 'item/completed', params: { item: {
    id: 'mcp-call', type: 'mcpToolCall', server: 'fixture', tool: 'search_notes',
    status: 'failed', result: null, error: { message: 'user rejected MCP tool call' },
  } } })
  assert.equal(event.kind, 'tool.completed')
  assert.equal(event.status, 'failed')
  assert.deepEqual(event.payload.result, { error: 'user rejected MCP tool call' })
})
