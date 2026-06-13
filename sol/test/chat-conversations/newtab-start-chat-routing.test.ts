import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSolSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('newtab start-chat forces a fresh conversation in the current tab', () => {
  const subscriptionSource = readSolSource(
    'src/renderer/features/tabs/hooks/use-newtab-start-chat-subscription.ts',
  )
  const routingSource = readSolSource('src/renderer/features/tabs/hooks/use-chat-tab-routing.ts')

  assert.match(subscriptionSource, /forceNewConversation:\s*true/)
  assert.match(subscriptionSource, /transitionInPlace:\s*true/)
  assert.match(routingSource, /forceNewConversation\?:\s*boolean/)
  assert.match(routingSource, /transitionInPlace\?:\s*boolean/)
  assert.match(routingSource, /runtime\.replaceAddressInPlace\(chatUrl/)
  assert.match(
    routingSource,
    /options\.forceNewConversation && !options\.chatId[\s\S]*\? createConversation\(request\)[\s\S]*: openConversationForSurface/,
  )
})

test('empty chat page owns the former newtab UI while conversation chats stay shell-rendered', () => {
  const chatContractSource = readSolSource('src/shared/internal-pages/contracts/chat.ts')
  const chatPageSource = readSolSource('src/renderer/internal-pages/chat/main.tsx')
  const registrationSource = readSolSource('src/main/lib/internal-pages/register-internal-pages.ts')

  assert.match(chatContractSource, /outputDir:\s*'chat'/)
  assert.match(chatContractSource, /'newtab:start-chat': channel/)
  assert.match(chatPageSource, /import NewTab from '..\/newtab\/NewTab'/)
  assert.match(chatPageSource, /browser-shell:chat-route-replaced/)
  assert.match(chatPageSource, /const \[chatId, setChatId\]/)
  assert.match(chatPageSource, /return <NewTab \/>/)
  assert.doesNotMatch(registrationSource, /NEWTAB_PAGE/)
  assert.doesNotMatch(chatPageSource, /ChatInput/)
})

test('rich chat surface exposes core and shell adapter seams without changing the public surface', () => {
  const chatSurfaceSource = readSolSource('src/renderer/features/chat/components/chat-surface.tsx')

  assert.match(chatSurfaceSource, /export function ChatSurface\(/)
  assert.match(chatSurfaceSource, /<ShellChatSurfaceAdapter/)
  assert.match(chatSurfaceSource, /export function ShellChatSurfaceAdapter/)
  assert.match(chatSurfaceSource, /export interface ChatSurfaceController/)
  assert.match(chatSurfaceSource, /export function ChatSurfaceCore/)
  assert.match(chatSurfaceSource, /function ShellChatSurfaceControllerHost/)

  const coreBody = chatSurfaceSource.slice(
    chatSurfaceSource.indexOf('export function ChatSurfaceCore'),
    chatSurfaceSource.indexOf('interface ChatSurfaceDragHandlers'),
  )
  assert.doesNotMatch(coreBody, /useBrowserShellChatHost|useBrowserShellChatSession|useChatPanel|useChatConversations/)

  const shellControllerBody = chatSurfaceSource.slice(
    chatSurfaceSource.indexOf('function ShellChatSurfaceControllerHost'),
    chatSurfaceSource.indexOf('type BrowserShellChatSession'),
  )
  assert.match(shellControllerBody, /useBrowserShellChatHost/)
  assert.match(shellControllerBody, /useBrowserShellChatSession/)
})

test('rich chat composer is promoted to a reusable core implementation', () => {
  const chatSurfaceSource = readSolSource('src/renderer/features/chat/components/chat-surface.tsx')
  const startSurfaceSource = readSolSource('src/renderer/features/shell/components/start-chat-split-surface.tsx')
  const chatLayoutSource = readSolSource('src/renderer/features/chat/components/chat-surface-layout.tsx')

  assert.match(chatSurfaceSource, /export interface ChatComposerCoreProps/)
  assert.match(chatSurfaceSource, /export interface ChatComposerController/)
  assert.match(chatSurfaceSource, /function ShellChatComposerControllerHost/)
  assert.match(chatSurfaceSource, /export const ChatComposerCore = React\.memo/)
  assert.match(chatSurfaceSource, /<ChatComposerCore/)
  assert.doesNotMatch(chatSurfaceSource, /<BrowserShellChatComposer/)
  assert.match(chatLayoutSource, /export function BrowserShellChatComposerFrame/)
  assert.match(startSurfaceSource, /<BrowserShellChatComposerFrame/)
  assert.match(startSurfaceSource, /inputContent=\{<ChatComposerCore controller=\{controller\} \/>\}/)

  const composerCoreBody = chatSurfaceSource.slice(
    chatSurfaceSource.indexOf('export const ChatComposerCore'),
  )
  assert.doesNotMatch(composerCoreBody, /useChatConversations|useDraftInput|useChatSend|useTabs|useChatHostActions/)

  const shellComposerBody = chatSurfaceSource.slice(
    chatSurfaceSource.indexOf('function ShellChatComposerControllerHost'),
    chatSurfaceSource.indexOf('export const ChatComposerCore'),
  )
  assert.match(shellComposerBody, /useDraftInput/)
  assert.match(shellComposerBody, /useChatSend/)
  assert.match(shellComposerBody, /useTabs/)
})

test('chat internal-page bridge exposes one snapshot stream and one command lane', () => {
  const bridgeSource = readSolSource('src/renderer/features/tabs/hooks/use-chat-internal-page-bridge.ts')
  const chatContractSource = readSolSource('src/shared/internal-pages/contracts/chat.ts')
  const chatPageSource = readSolSource('src/renderer/internal-pages/chat/main.tsx')

  assert.match(bridgeSource, /chat:snapshot/)
  assert.match(bridgeSource, /chat:command/)
  assert.match(bridgeSource, /conversation: toConversationSnapshot\(selected\)/)
  assert.match(bridgeSource, /runtime: context\.runtime/)
  assert.match(bridgeSource, /sessionState\?\.isStreaming \?\? faviconStatus === 'streaming'/)
  assert.match(bridgeSource, /BrowserShellStreamingSessionService\.subscribe/)
  assert.match(bridgeSource, /BrowserShellStreamingSessionService\.sendMessage/)
  assert.match(bridgeSource, /browserShellChatPersistence\.load/)
  assert.match(bridgeSource, /browserShellChatPersistence\.save/)
  assert.doesNotMatch(
    bridgeSource,
    /clearPendingSeedForBrowserTab\(activeTab\.tabId\)/,
    'hidden chat internal-page bridge must not consume the shell chat seed before the visible surface sends it',
  )
  assert.match(bridgeSource, /type === 'send' \|\| type === 'steer'/)
  assert.match(bridgeSource, /type === 'update-runtime'/)
  assert.match(bridgeSource, /type === 'set-draft'/)
  assert.match(chatContractSource, /export interface ChatPageSnapshot/)
  assert.match(chatContractSource, /export interface ChatPageConversationSnapshot/)
  assert.match(chatContractSource, /export interface ChatPageSessionSnapshot/)
  assert.match(chatContractSource, /messages\?: ChatMessage\[\]/)
  assert.match(chatContractSource, /export interface ChatPageComposerSnapshot/)
  assert.match(chatContractSource, /export type ChatPageCommand/)
  assert.match(chatContractSource, /clientMessageId\?: string/)
  assert.match(chatContractSource, /type: 'send'/)
  assert.match(chatContractSource, /type: 'steer'/)
  assert.match(chatContractSource, /type: 'cancel'/)
  assert.match(chatContractSource, /type: 'continue'/)
  assert.match(chatContractSource, /type: 'update-runtime'/)
  assert.match(chatContractSource, /type: 'set-draft'/)
  assert.match(chatContractSource, /type: 'pick-files'/)
  assert.match(chatContractSource, /type: 'open-settings'/)
  assert.match(chatContractSource, /'chat:command': channel<ChatPageCommand>/)
  assert.match(chatContractSource, /'chat:snapshot': channel<ChatPageSnapshot>/)
  assert.match(chatPageSource, /post\('chat:command', \{ type: 'ready', chatId \}\)/)
  assert.match(chatPageSource, /'chat:snapshot':/)
  assert.match(chatPageSource, /pendingUserMessages/)
  assert.match(chatPageSource, /clientMessageId/)
  assert.match(chatPageSource, /pendingSeed/)
})

test('newtab explicit Pi browser harness tasks stay full-screen when browser navigation starts', () => {
  const subscriptionSource = readSolSource(
    'src/renderer/features/tabs/hooks/use-newtab-start-chat-subscription.ts',
  )
  const routingSource = readSolSource('src/renderer/features/tabs/hooks/use-chat-tab-routing.ts')

  assert.doesNotMatch(subscriptionSource, /isExplicitPiBrowserHarnessTask\(prompt\)/)
  assert.doesNotMatch(subscriptionSource, /runtime\?\.provider === 'pi'/)
  assert.doesNotMatch(subscriptionSource, /surface,\s*\n\s*runtime,/)
  assert.doesNotMatch(routingSource, /surface\?: 'current-tab' \| 'docked'/)
  assert.doesNotMatch(routingSource, /options\.surface === 'docked'/)
})

test('chat tabs keep the full shell chat surface until the internal page reaches parity', () => {
  const cellContentSource = readSolSource('src/renderer/features/shell/components/browser-cell-content.tsx')
  const sidePanelSource = readSolSource('src/renderer/features/chat/components/chat-side-panel.tsx')
  const stylesSource = readSolSource('src/renderer/shared/styles/browser-shell.css')

  assert.match(cellContentSource, /<StartChatSplitSurface/)
  assert.match(cellContentSource, /\{webContents && !chatId && !isNewtab && !terminalPopout \? \(/)
  assert.match(cellContentSource, /ChatSplitSurface/)
  assert.match(cellContentSource, /browser-chat-split-surface-layer/)
  assert.match(sidePanelSource, /<ChatSurface presentation="fullscreen" \/>/)
  assert.match(stylesSource, /\.browser-chat-split-surface-layer\s*\{[\s\S]*position:\s*absolute;[\s\S]*z-index:\s*1;/)
})

test('chat cells unmount the native contentview while rendering the React chat surface', () => {
  const cellContentSource = readSolSource('src/renderer/features/shell/components/browser-cell-content.tsx')
  const sidePanelSource = readSolSource('src/renderer/features/chat/components/chat-side-panel.tsx')
  const stylesSource = readSolSource('src/renderer/shared/styles/browser-shell.css')

  assert.match(cellContentSource, /<StartChatSplitSurface/)
  assert.match(cellContentSource, /\{webContents && !chatId && !isNewtab && !terminalPopout \? \(/)
  assert.match(cellContentSource, /ChatSplitSurface/)
  assert.match(cellContentSource, /browser-chat-split-surface-layer/)
  assert.match(sidePanelSource, /<ChatSurface presentation="fullscreen" \/>/)
  assert.match(stylesSource, /\.browser-chat-split-surface-layer\s*\{[\s\S]*position:\s*absolute;[\s\S]*z-index:\s*1;/)
})
