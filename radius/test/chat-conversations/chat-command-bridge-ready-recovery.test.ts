import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readRadiusSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('chat bridge ready recovery keeps blank chat pages idle', () => {
  const bridgeSource = readRadiusSource('src/renderer/features/tabs/hooks/chat-command-bridge.ts')

  assert.match(
    bridgeSource,
    /const effectiveChatId = getSurfaceBinding\(\)\?\.conversationId[\s\S]*?\?\? chatId[\s\S]*?\?\? resolveReadyChatIdForActiveTab/,
    'handleReady should prefer an explicit surface binding, then route and restored tab metadata',
  )
  assert.match(
    bridgeSource,
    /const runChatReadyForUrl = \(url: string \| undefined, refreshHistory = true\) => \{[\s\S]*surface\?\.surfaceKind === 'sidechat'[\s\S]*handleReady\(surface\.conversationId\)[\s\S]*const urlChatId = parseChatPageUrl\(resolvedUrl\)[\s\S]*handleReady\(urlChatId, refreshHistory\)/,
    'ready recovery should call handleReady even for a bare radius://chat/ URL',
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

test('chat bridge resends the surface snapshot when the active tab switches worktrees', () => {
  const bridgeSource = readRadiusSource('src/renderer/features/tabs/hooks/chat-command-bridge.ts')

  // Selecting/attaching/clearing a project (worktree) updates the tab-extras
  // store but issues no chat:command, so the bridge must observe that store and
  // resend the snapshot — otherwise the chat surface keeps rendering the stale
  // `surface.project`, leaving the worktree dropdown pinned to the old workspace.
  assert.match(
    bridgeSource,
    /browserShellTabExtrasStore\.subscribe\(\(\) => \{[\s\S]*activeTabProjectAttachmentSignature\(\)[\s\S]*scheduleActiveTabSnapshotRefresh\(\)/,
    'the bridge should resend the snapshot when the active tab project attachment changes',
  )
  assert.match(
    bridgeSource,
    /const activeTabProjectAttachmentSignature = \(\): string => \{[\s\S]*browserShellTabExtrasStore\.getExtras\(activeTab\.tabId\)[\s\S]*extras\?\.projectPath[\s\S]*extras\?\.workspaceId/,
    'the project-attachment signature should key off the active tab worktree fields',
  )
  assert.match(
    bridgeSource,
    /const scheduleActiveTabSnapshotRefresh = \(\) => \{[\s\S]*runChatReadyForUrl\(getTab\(\)\?\.url, false\)/,
    'the deferred refresh should update this tab without reloading durable history on every settings or queue change',
  )
  assert.match(
    bridgeSource,
    /subscribeProjectGitSurfaceStatus\(\(projectPath\) => \{[\s\S]*getDeps\(\)\.getBrowserTabExtras\(/,
    'project-git updates should resolve tab extras through the bridge dependency accessor',
  )
})

test('chat bridge terminal fallback sends one toggle message', () => {
  const bridgeSource = readRadiusSource('src/renderer/features/tabs/hooks/chat-command-bridge.ts')
  const cellTopBarSource = readRadiusSource('src/renderer/features/shell/components/browser-cell-top-bar.tsx')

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
