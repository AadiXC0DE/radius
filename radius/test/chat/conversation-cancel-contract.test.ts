import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const repoRoot = join(import.meta.dirname, '../../..')

/**
 * The composer's stop button only knows the chat id, and the live turn may be
 * an agent-initiated one the renderer never started (a background-task
 * follow-up). Stop therefore cancels by conversation: every hop of that chain
 * must stay wired or stop silently regresses to "only cancels host-started
 * turns" (the square button never reverts).
 */
test('stop cancels by conversation so agent-initiated turns are reachable', async () => {
  const [contractsSource, mainSource, preloadSource, bridgeSource, serviceSource] = await Promise.all([
    readFile(join(repoRoot, 'radius/src/shared/chat/contracts.ts'), 'utf8'),
    readFile(join(repoRoot, 'radius/src/main/index.ts'), 'utf8'),
    readFile(join(repoRoot, 'radius/src/preload/lib/browser-shell.ts'), 'utf8'),
    readFile(join(repoRoot, 'radius/src/renderer/features/tabs/hooks/chat-command-bridge.ts'), 'utf8'),
    readFile(join(repoRoot, 'radius/src/main/lib/chat/chat-turn-service.ts'), 'utf8'),
  ])

  assert.match(contractsSource, /CHAT_CONVERSATION_CANCEL_CHANNEL = 'browser-shell:chat\.conversation\.cancel'/)
  assert.match(contractsSource, /interface BrowserShellChatConversationCancelRequest \{\s*conversationId: string\s*\}/)

  assert.match(mainSource, /ipcMain\.on\(CHAT_CONVERSATION_CANCEL_CHANNEL/)
  assert.match(mainSource, /chatTurnService\.cancelConversation\(/)

  assert.match(preloadSource, /chatConversationCancel: \(request: BrowserShellChatConversationCancelRequest\) => \{\s*ipcRenderer\.send\(CHAT_CONVERSATION_CANCEL_CHANNEL, request\)/)

  // The host cancel command still stops its own streaming session, but must
  // also route to main so turns it never started get cancelled.
  assert.match(bridgeSource, /cancel: \(command\) => \{[\s\S]*?chatConversationCancel\(\{ conversationId: session\.identity\.conversation\.id \}\)[\s\S]*?return \{ handled: true \}/)

  // Service side: conversation cancel enumerates every active turn of the
  // conversation and funnels through the same per-turn cancel as cancelTurn.
  assert.match(serviceSource, /cancelConversation\(conversationId: string\): void/)
  assert.match(serviceSource, /active\.conversationId === conversationId/)
  const cancelActiveTurnCalls = serviceSource.match(/this\.cancelActiveTurn\(active\)/g) ?? []
  assert.ok(cancelActiveTurnCalls.length >= 2, 'cancelTurn and cancelConversation share cancelActiveTurn')
})
