import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const repoRoot = join(import.meta.dirname, '../../..')

/**
 * Queued-messages contract: queued composer messages belong to a conversation,
 * not to a mounted composer. They survive tab/conversation switches and
 * surface unmounts, and they keep draining in the background — a turn ending
 * while the user is on another tab still sends the next queued message and
 * starts the next turn. The pieces:
 *
 *  1. A host-renderer module store keyed by scopeId:conversationId holds the
 *     queue plus a chatContext snapshot for headless sends.
 *  2. A mounted composer registers itself and owns its conversation's drain
 *     (interactive path adds title generation / activity marking); the store's
 *     background drainer only touches unregistered conversations, waking on
 *     streaming-session state changes and sending through
 *     BrowserShellStreamingSessionService (the chat command bridge's headless
 *     send pattern).
 *  3. Both paths single-flight through the store, and failed sends requeue —
 *     never drop — with background retries capped by suspension.
 */

test('queued messages live in a per-conversation module store with a background drainer', async () => {
  const storeSource = await readFile(
    join(repoRoot, 'sol/src/renderer/features/chat/host/browser-shell-queued-messages-store.ts'),
    'utf8',
  )

  // Keyed per conversation; entries carry the identities a headless send needs.
  assert.match(storeSource, /return `\$\{scopeId\}:\$\{conversationId\}`/)
  assert.match(storeSource, /scopeId: string\s*\n\s*sessionId: string\s*\n\s*conversationId: string/)
  assert.match(storeSource, /chatContext: BrowserShellChatContextPayload/)

  // Background drain defers to any mounted composer and single-flights.
  assert.match(storeSource, /if \(this\.composerRegistrations\.has\(key\)\) return/)
  assert.match(storeSource, /beginDrain\(scopeId: string, conversationId: string\): boolean/)

  // Wakes on streaming-session state changes and sends through the session
  // service directly (no composer required).
  assert.match(storeSource, /BrowserShellStreamingSessionService\.subscribe\(scopeId, sessionId/)
  assert.match(storeSource, /BrowserShellStreamingSessionService\.sendMessage\(/)
  assert.match(storeSource, /bodyWithChatContext\(entry\.prepared\.body, entry\.chatContext\)/)

  // Failed background sends requeue (never drop) and suspend after repeated
  // failures; a returning composer lifts suspensions to retry interactively.
  assert.match(storeSource, /this\.requeueFront\(\{ \.\.\.next, backgroundSendAttempts: attempts, suspended \}\)/)
  assert.match(storeSource, /attempts >= MAX_BACKGROUND_SEND_ATTEMPTS/)
  assert.match(storeSource, /suspended: false, backgroundSendAttempts: 0/)
})

test('backgrounded chat-page tabs keep a live command bridge with own-tab resolution', async () => {
  const [installerSource, bridgeSource, pageSource] = await Promise.all([
    readFile(join(repoRoot, 'sol/src/renderer/features/tabs/hooks/use-chat-internal-page-bridge.ts'), 'utf8'),
    readFile(join(repoRoot, 'sol/src/renderer/features/tabs/hooks/chat-command-bridge.ts'), 'utf8'),
    readFile(join(repoRoot, 'sol/src/renderer/internal-pages/chat/main.tsx'), 'utf8'),
  ])

  // The chat page's queue drains post chat:command to the host. The bridge
  // used to exist only for the ACTIVE tab's webContents, so every command a
  // backgrounded chat page posted was silently dropped (message consumed from
  // the queue, no turn started, drain wedged). Bridges must exist for every
  // chat-hosting tab, not just the active one.
  assert.match(installerSource, /isChatPageUrl\(wcUrl\) && !isChatPageUrl\(tab\.url\)/)
  assert.match(installerSource, /installChatCommandBridge\(wc, getTabForBridge/)
  assert.doesNotMatch(installerSource, /\}, \[webContentsId\]\)/)

  // Each bridge resolves ITS OWN tab, never the window's active tab —
  // resolving sessions through the active tab misrouted or dropped commands
  // from hidden chat pages.
  assert.match(bridgeSource, /getTab: \(\) => BrowserTab \| null/)
  assert.doesNotMatch(bridgeSource, /getActiveTab/)

  // Anti-wedge: a drained send that never starts a turn must not stall the
  // queue forever; the watchdog clears the draining ref (without restoring
  // the chip — a false positive on a slow start must not double-send).
  assert.match(pageSource, /QUEUED_DRAIN_WATCHDOG_MS/)
  assert.match(pageSource, /internal-page:queued-drain-watchdog-cleared/)
})

test('the composer reads and drains the store instead of holding queue state', async () => {
  const surfaceSource = await readFile(
    join(repoRoot, 'sol/src/renderer/features/chat/components/chat-surface.tsx'),
    'utf8',
  )

  // Queue state is store-backed, not component useState — that is what makes
  // it survive conversation switches and unmounts.
  assert.match(surfaceSource, /React\.useSyncExternalStore\(\s*browserShellQueuedMessagesStore\.subscribe/)
  assert.doesNotMatch(surfaceSource, /useState<QueuedComposerMessage\[\]>/)
  // The old behavior discarded queues on conversation switch; that reset must
  // not come back.
  assert.doesNotMatch(surfaceSource, /queued-messages-discarded-on-conversation-switch/)

  // Enqueue snapshots the send context for headless background delivery.
  assert.match(surfaceSource, /browserShellQueuedMessagesStore\.enqueue\(\{[\s\S]*?chatContext,\s*\}\)/)

  // The mounted composer claims its conversation's drain and single-flights
  // through the shared store guard; failures requeue.
  assert.match(surfaceSource, /browserShellQueuedMessagesStore\.registerComposer\(/)
  assert.match(surfaceSource, /if \(!browserShellQueuedMessagesStore\.beginDrain\(scopeId, conversationId\)\) return/)
  assert.match(surfaceSource, /browserShellQueuedMessagesStore\.requeueFront\(nextQueuedMessage\)/)
  assert.match(surfaceSource, /browserShellQueuedMessagesStore\.endDrain\(scopeId, conversationId\)/)
})
