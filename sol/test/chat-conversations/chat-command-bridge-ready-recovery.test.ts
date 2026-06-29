import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSolSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('chat bridge ready recovery keeps blank chat pages idle', () => {
  const bridgeSource = readSolSource('src/renderer/features/tabs/hooks/chat-command-bridge.ts')

  assert.match(
    bridgeSource,
    /const effectiveChatId = chatId \?\? resolveReadyChatIdForActiveTab/,
    'handleReady should still prefer restored chat metadata when it exists',
  )
  assert.match(
    bridgeSource,
    /const runChatReadyForUrl = \(url: string \| undefined\) => \{[\s\S]*const urlChatId = parseChatPageUrl\(resolvedUrl\)[\s\S]*handleReady\(urlChatId\)/,
    'ready recovery should call handleReady even for a bare sol://chat/ URL',
  )
  assert.match(
    bridgeSource,
    /if \(!effectiveChatId\) \{[\s\S]*sendChatSnapshot\(null, true, DEFAULT_CHAT_CHROME_TITLE,[\s\S]*startContext\)[\s\S]*return/,
    'blank chat pages should publish an idle snapshot instead of creating a conversation on ready',
  )
  assert.doesNotMatch(
    bridgeSource,
    /ready-newtab-open-chat-current-tab/,
    'blank chat pages must not be promoted to conversation chats just because the page became ready',
  )
  assert.doesNotMatch(
    bridgeSource,
    /void openChatInCurrentTab\(\{[\s\S]*transitionInPlace: true/,
    'ready handling must not navigate the tab in place unless the user actually starts a chat',
  )
})

test('chat bridge terminal fallback sends one toggle message', () => {
  const bridgeSource = readSolSource('src/renderer/features/tabs/hooks/chat-command-bridge.ts')
  const cellTopBarSource = readSolSource('src/renderer/features/shell/components/browser-cell-top-bar.tsx')

  assert.match(
    bridgeSource,
    /const postTerminalToggleToInternalPage = \(options: \{ focusIfOpen\?: boolean \} = \{\}\) => \{[\s\S]*const payload = options\.focusIfOpen === true \? \{ focusIfOpen: true \} : \{\}[\s\S]*typeof wc\.sendToInternalPage === 'function'[\s\S]*wc\.sendToInternalPage\('newtab:toggle-terminal', payload\)[\s\S]*return[\s\S]*typeof wc\.internalPages\?\.postMessage === 'function'[\s\S]*wc\.internalPages\.postMessage\('newtab:toggle-terminal', payload\)[\s\S]*return[\s\S]*typeof wc\.internalPages\?\.send === 'function'[\s\S]*wc\.internalPages\.send\('newtab:toggle-terminal', payload\)/,
    'fallback terminal toggle should prefer the host-to-page transport while still sending exactly one toggle message',
  )
  assert.doesNotMatch(
    bridgeSource,
    /postMessage\?\.\('chat:toggle-terminal'[\s\S]*postMessage\?\.\('newtab:toggle-terminal'/,
    'chat and newtab aliases both toggle the same dock, so sending both cancels the click',
  )
  assert.match(
    cellTopBarSource,
    /typeof wc\?\.sendToInternalPage === 'function'[\s\S]*wc\.sendToInternalPage\('newtab:toggle-terminal'[\s\S]*return true[\s\S]*typeof wc\?\.internalPages\?\.postMessage === 'function'[\s\S]*return true[\s\S]*typeof wc\?\.internalPages\?\.send === 'function'[\s\S]*return true/,
    'chrome terminal button should also use exactly one available bridge transport',
  )
  assert.doesNotMatch(
    cellTopBarSource,
    /executeJavaScript[\s\S]*newtab:toggle-terminal/,
    'terminal toggles should stay on the internal-page bridge instead of injecting DOM events',
  )
})
