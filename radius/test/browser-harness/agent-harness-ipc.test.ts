import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const repoRoot = join(import.meta.dirname, '../../..')

async function source(path: string): Promise<string> {
  return readFile(join(repoRoot, path), 'utf8')
}

test('agent harness IPC is gated and returns browser RPC config with a synthetic control lease', async () => {
  const contracts = await source('radius/src/shared/browser-harness/agent-harness-contracts.ts')
  const ipc = await source('radius/src/main/features/browser-harness/rpc/agent-harness-ipc.ts')
  const feature = await source('radius/src/main/features/browser-harness/register-browser-harness-feature.ts')
  const main = await source('radius/src/main/index.ts')
  const preloadApi = await source('radius/src/preload/features/browser-harness/api.ts')
  const preload = await source('radius/src/preload/lib/browser-shell.ts')

  assert.match(contracts, /AGENT_HARNESS_CREATE_SESSION_CHANNEL/)
  assert.match(contracts, /AGENT_HARNESS_RELEASE_SESSION_CHANNEL/)
  assert.match(ipc, /process\.env\.INSPECTOR_AGENT_HARNESS === '1'/)
  assert.match(ipc, /browserHarnessRpcServer\.ensureStarted\(\)/)
  assert.match(ipc, /createBrowserHarnessControlLease/)
  assert.match(ipc, /refreshBrowserHarnessControlLease/)
  assert.match(ipc, /SYNTHETIC_LEASE_REFRESH_MS/)
  assert.match(ipc, /controlLease/)
  assert.match(ipc, /releaseBrowserHarnessControlLease/)
  assert.match(feature, /registerAgentHarnessIpcHandlers\(\)/)
  assert.match(main, /registerBrowserHarnessFeature\(\)/)
  assert.match(preloadApi, /createBrowserHarnessSession/)
  assert.match(preloadApi, /releaseBrowserHarnessSession/)
  assert.match(preload, /agentHarnessApi/)
})

test('conversation disposal reaches the browser session registry end to end', async () => {
  const contracts = await source('radius/src/shared/browser-harness/agent-harness-contracts.ts')
  const ipc = await source('radius/src/main/features/browser-harness/rpc/agent-harness-ipc.ts')
  const preloadApi = await source('radius/src/preload/features/browser-harness/api.ts')
  const chatHost = await source('radius/src/renderer/features/chat/host/browser-shell-chat-host.tsx')
  const main = await source('radius/src/main/index.ts')

  assert.match(contracts, /BROWSER_HARNESS_CONVERSATION_DISPOSED_CHANNEL/)
  assert.match(contracts, /reason: 'closed' \| 'deleted'/)
  assert.match(preloadApi, /notifyConversationDisposed/)
  // Closing a conversation hands agent tabs to the user; deleting closes them.
  assert.match(chatHost, /notifyConversationDisposed\?\.\(\{\s*scopeId,\s*conversationId,\s*reason: 'closed',\s*\}\)/)
  assert.match(chatHost, /notifyConversationDisposed\?\.\(\{\s*scopeId,\s*conversationId,\s*reason: 'deleted',\s*\}\)/)
  assert.match(ipc, /disposeByConversation/)
  assert.match(ipc, /payload\.reason === 'deleted' \? 'conversation-deleted' : 'conversation-closed'/)
  // App quit detaches CDP across all sessions.
  assert.match(main, /browserSessions\.disposeAll\('quit'\)/)
})
