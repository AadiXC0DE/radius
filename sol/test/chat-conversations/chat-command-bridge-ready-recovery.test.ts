import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSolSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('chat bridge ready recovery resolves bare split chat pages', () => {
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
  assert.doesNotMatch(
    bridgeSource,
    /if \(urlChatId \|\| restoredChatId\) handleReady\(urlChatId\)/,
    'bare split chat pages must not wait forever for a recoverable URL chat id',
  )
})

test('chat bridge terminal fallback sends one toggle message', () => {
  const bridgeSource = readSolSource('src/renderer/features/tabs/hooks/chat-command-bridge.ts')
  const cellTopBarSource = readSolSource('src/renderer/features/shell/components/browser-cell-top-bar.tsx')

  assert.match(
    bridgeSource,
    /const postTerminalToggleToInternalPage = \(\) => \{[\s\S]*typeof wc\.internalPages\?\.postMessage === 'function'[\s\S]*wc\.internalPages\.postMessage\('newtab:toggle-terminal'[\s\S]*return[\s\S]*wc\.internalPages\?\.send\?\.\('newtab:toggle-terminal'/,
    'fallback terminal toggle should use one bridge transport with send only as a fallback',
  )
  assert.doesNotMatch(
    bridgeSource,
    /postMessage\?\.\('chat:toggle-terminal'[\s\S]*postMessage\?\.\('newtab:toggle-terminal'/,
    'chat and newtab aliases both toggle the same dock, so sending both cancels the click',
  )
  assert.match(
    cellTopBarSource,
    /typeof wc\?\.internalPages\?\.postMessage === 'function'[\s\S]*wc\.internalPages\.postMessage\('newtab:toggle-terminal'[\s\S]*return true[\s\S]*typeof wc\?\.internalPages\?\.send === 'function'[\s\S]*return true[\s\S]*typeof wc\?\.sendToInternalPage === 'function'[\s\S]*return true/,
    'chrome terminal button should also use exactly one available bridge transport',
  )
})
