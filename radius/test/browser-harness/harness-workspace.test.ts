import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { harnessWorkspaceForChat } from '../../src/main/lib/chat/harness-workspace.ts'

const repoRoot = join(import.meta.dirname, '../../..')
const harness = { INSPECTOR_AGENT_HARNESS: '1', INSPECTOR_AGENT_HARNESS_WORKSPACE_ROOT: '/attempt/workspaces' }

test('eval harness chats each get their own working directory under the harness root', () => {
  const first = harnessWorkspaceForChat('agent-harness-live-ody-aaa', harness)
  const second = harnessWorkspaceForChat('agent-harness-live-ody-bbb', harness)
  assert.equal(first, '/attempt/workspaces/agent-harness-live-ody-aaa')
  assert.notEqual(first, second)
})

test('a chat id cannot name a directory outside the root', () => {
  assert.equal(harnessWorkspaceForChat('../../etc/passwd', harness), '/attempt/workspaces/-..-etc-passwd')
  assert.equal(harnessWorkspaceForChat('..', harness), '/attempt/workspaces/chat')
  assert.equal(harnessWorkspaceForChat('a/b c', harness), '/attempt/workspaces/a-b-c')
})

test('the workspace root is ignored outside harness runs and when unset', () => {
  assert.equal(harnessWorkspaceForChat('chat-1', { INSPECTOR_AGENT_HARNESS_WORKSPACE_ROOT: '/attempt/workspaces' }), null)
  assert.equal(harnessWorkspaceForChat('chat-1', { INSPECTOR_AGENT_HARNESS: '1' }), null)
  assert.equal(harnessWorkspaceForChat('chat-1', { INSPECTOR_AGENT_HARNESS: '1', INSPECTOR_AGENT_HARNESS_WORKSPACE_ROOT: '  ' }), null)
})

test('the chat directory resolver consults the harness workspace before the dated Documents folder', async () => {
  const source = await readFile(join(repoRoot, 'radius/src/main/lib/chat/chat-cwd.ts'), 'utf8')
  const harnessBranch = source.indexOf('harnessWorkspaceForChat(chatId)')
  assert.ok(harnessBranch > 0 && harnessBranch < source.indexOf("join(homedir(), 'Documents', 'Radius')"))
})
