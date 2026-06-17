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
  const runtimeSource = readSolSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')

  assert.match(subscriptionSource, /forceNewConversation:\s*true/)
  assert.match(subscriptionSource, /transitionInPlace:\s*true/)
  assert.match(routingSource, /forceNewConversation\?:\s*boolean/)
  assert.match(routingSource, /transitionInPlace\?:\s*boolean/)
  assert.match(routingSource, /runtime\.replaceAddressInPlace\(chatUrl/)
  assert.match(runtimeSource, /function isSolCoreChatInPlaceRouteTransition/)
  assert.match(runtimeSource, /function canReplaceHistoryInPlace/)
  assert.match(
    runtimeSource,
    /isChatRouteTransition[\s\S]*window\.dispatchEvent\(new CustomEvent\('browser-shell:chat-route-replaced'/,
    'Sol Core chat route transitions should wake the mounted extension page without changing location',
  )
  assert.match(
    runtimeSource,
    /currentUrl: isChatRouteTransition \? toUserFacingInternalPageUrl\(wc\.url\) : displayTarget/,
    'Sol Core chat route transitions should keep the user-facing address at sol://chat/',
  )
  assert.match(
    runtimeSource,
    /!canReplaceHistoryInPlace\(wc\.url, loadTarget\)[\s\S]*loadAddress\(rawValue, \{ \.\.\.options, navigationMode: 'replace' \}\)/,
  )
  assert.match(
    routingSource,
    /options\.forceNewConversation && !options\.chatId[\s\S]*\? createConversation\(request\)[\s\S]*: openConversationForSurface/,
  )
})

test('Sol Core chat page owns the former newtab UI and conversation chats', () => {
  const chatContractSource = readSolSource('src/shared/internal-pages/contracts/chat.ts')
  const chatPageSource = readSolSource('src/renderer/internal-pages/chat/main.tsx')
  const registrationSource = readSolSource('src/main/lib/internal-pages/register-internal-pages.ts')
  const urlSource = readSolSource('src/shared/internal-pages/urls.ts')
  const stylesSource = readSolSource('src/renderer/shared/styles/browser-shell.css')
  const inputFrameHeightSource = readSolSource(
    'src/renderer/features/chat/host/hooks/use-input-frame-height-var.ts',
  )

  assert.match(chatContractSource, /outputDir:\s*'chat'/)
  assert.match(chatContractSource, /'newtab:start-chat': channel/)
  assert.match(chatPageSource, /browser-shell:chat-route-replaced/)
  assert.match(chatPageSource, /const \[chatId, setChatId\]/)
  assert.match(chatPageSource, /<ChatInternalPage chatId=\{chatId\} \/>/)
  assert.match(chatPageSource, /<ChatSurfaceCore/)
  assert.match(chatPageSource, /<ChatScrollableTranscript/)
  assert.match(chatPageSource, /<ChatComposerCore/)
  assert.match(chatPageSource, /useNewtabSnapshot\(info\)/)
  assert.match(chatPageSource, /NEWTAB_GLOBAL_SNAPSHOT_CHANNEL/)
  assert.match(chatPageSource, /NEWTAB_TAB_SNAPSHOT_CHANNEL/)
  assert.match(chatPageSource, /ProjectDropdown/)
  assert.match(chatPageSource, /sendNewtabAttachProject/)
  assert.match(chatPageSource, /sendNewtabSelectRecentProject/)
  assert.match(chatPageSource, /function projectAttachmentFromChatContext/)
  assert.match(chatPageSource, /hasProjectAttachment\(newtabTabSnapshot\.projectAttachment\)[\s\S]*\? newtabTabSnapshot\.projectAttachment[\s\S]*: contextProjectAttachment \?\? newtabTabSnapshot\.projectAttachment/)
  assert.match(chatPageSource, /useNewtabProjectBranchWorkflow/)
  assert.match(chatPageSource, /projectPath: projectAttachment\.projectPath/)
  assert.match(chatPageSource, /ProjectGitBranchMenu/)
  assert.match(chatPageSource, /const composerInputContent = \(/)
  assert.match(chatPageSource, /showBranchDropdown: false/)
  assert.doesNotMatch(chatPageSource, /imagePicker:/)
  assert.match(chatPageSource, /<BrowserShellUserMessage/)
  assert.match(chatPageSource, /const isInitialResolvedChat = previousChatId === null && chatId !== null/)
  assert.match(chatPageSource, /if \(isInitialResolvedChat\) \{[\s\S]*return[\s\S]*\}/)
  assert.match(chatPageSource, /draftHydratedRef/)
  assert.match(chatPageSource, /clearEditorContent\(editorRef\.current\)/)
  assert.match(chatPageSource, /data-internal-chat-start-transition/)
  assert.match(chatPageSource, /sessionLifecycle=\{isStartTransitioning \? \{/)
  assert.match(
    chatPageSource,
    /const surfaceMessagesContent = \([\s\S]*\{messagesContent\}[\s\S]*\{startScreenContent\}/,
    'the transcript should stay mounted behind the start overlay instead of being inserted after send',
  )
  assert.doesNotMatch(chatPageSource, /surfaceMessagesContent = isStartSurface/)
  assert.match(
    stylesSource,
    /\[data-internal-chat-start-transition='true'\][\s\S]*\[data-message-key\^='user-'\]/,
    'the visible first user row should keep animating even if the pending message is replaced by the persisted message',
  )
  assert.match(stylesSource, /--internal-chat-start-input-translate-y/)
  assert.match(
    stylesSource,
    /\.internal-chat-surface--start\[data-browser-shell-chat-presentation='fullscreen'\] \[data-chat-input-frame\] \{[\s\S]*transform: translateY\(var\(--internal-chat-start-input-translate-y\)\);[\s\S]*\}/,
    'start chat input placement should stay bottom-anchored and animate only via transform',
  )
  assert.match(
    stylesSource,
    /:root\[data-internal-chat-start-transition='true'\][\s\S]*\[data-chat-input-frame\] \{[\s\S]*transform var\(--internal-chat-start-motion-duration/,
    'the composer transform transition should only run during the send transition, not when the start page opens',
  )
  assert.match(stylesSource, /internalChatStartLogoEnter/)
  assert.match(stylesSource, /translate3d\(-50%, 150px, 0\)/)
  assert.match(
    stylesSource,
    /\.internal-chat-surface \[data-chat-input-shell\] button:not\(:disabled\):not\(\[aria-label='Send message'\]\):not\(\[aria-label='Stop run'\]\):hover/,
    'internal-page chat controls should keep newtab hover parity even when rendered by the shared chat-ui composer',
  )
  assert.doesNotMatch(stylesSource, /bottom:\s*auto\s*!important/)
  assert.match(inputFrameHeightSource, /--chat-input-frame-half-height/)
  assert.match(inputFrameHeightSource, /--internal-chat-start-input-translate-y/)
  assert.match(inputFrameHeightSource, /startBottomRef/)
  assert.match(inputFrameHeightSource, /Math\.round\(startCenterY - inputFrameHeight \/ 2\)/)
  assert.match(inputFrameHeightSource, /restingInputBottom/)
  assert.match(stylesSource, /--internal-chat-start-motion-duration:\s*325ms/)
  assert.match(urlSource, /buildSolCoreExtensionSurfaceUrl\('chat'/)
  assert.doesNotMatch(registrationSource, /NEWTAB_PAGE/)
  assert.doesNotMatch(registrationSource, /CHAT_PAGE/)
  assert.doesNotMatch(chatPageSource, /import NewTab from '..\/newtab\/NewTab'/)
  assert.doesNotMatch(chatPageSource, /return <NewTab \/>/)
  assert.doesNotMatch(chatPageSource, /key=\{chatId\}/)
  assert.doesNotMatch(chatPageSource, /dataset\.page = chatId \? 'chat' : 'newtab'/)
  assert.doesNotMatch(chatPageSource, /internal-chat-page/)
  assert.doesNotMatch(chatPageSource, /<textarea/)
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
  const newtabSource = readSolSource('src/renderer/internal-pages/newtab/NewTab.tsx')
  const chatLayoutSource = readSolSource('src/renderer/features/chat/components/chat-surface-layout.tsx')

  assert.match(chatSurfaceSource, /export interface ChatComposerCoreProps/)
  assert.match(chatSurfaceSource, /export interface ChatComposerController/)
  assert.match(chatSurfaceSource, /function ShellChatComposerControllerHost/)
  assert.match(chatSurfaceSource, /export const ChatComposerCore = React\.memo/)
  assert.match(chatSurfaceSource, /<ChatComposerCore/)
  assert.doesNotMatch(chatSurfaceSource, /<BrowserShellChatComposer/)
  assert.match(chatLayoutSource, /export function BrowserShellChatComposerFrame/)
  assert.match(newtabSource, /<TipTapEditor/)
  assert.match(newtabSource, /sendNewtabStartChat\(post/)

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
  assert.match(bridgeSource, /sessionState\?\.isStreaming \?\? solTurnSnapshot\?\.isStreaming \?\? faviconStatus === 'streaming'/)
  assert.match(bridgeSource, /browserShellSolTurnStore\.subscribe/)
  assert.match(bridgeSource, /BrowserShellStreamingSessionService\.subscribe/)
  assert.match(bridgeSource, /BrowserShellStreamingSessionService\.sendMessage/)
  assert.match(bridgeSource, /chat-bridge:send-message-resolved[\s\S]*sendChatSnapshot/)
  assert.match(bridgeSource, /chat-bridge:send-message-rejected[\s\S]*sendChatSnapshot/)
  assert.match(
    bridgeSource,
    /selectedSessionStillCurrent[\s\S]*selectedSession\.context\.identity\.scopeId === context\.identity\.scopeId[\s\S]*selectedSession\.context\.identity\.projectPath === context\.identity\.projectPath/,
    'send commands must refresh the cached live session after a project attachment migrates the same conversation into project scope',
  )
  assert.match(bridgeSource, /browserShellChatPersistence\.load/)
  assert.match(bridgeSource, /browserShellChatPersistence\.save/)
  assert.match(bridgeSource, /getPendingSeedForBrowserTab\(activeTab\.tabId\)/)
  assert.match(bridgeSource, /clearPendingSeedForBrowserTab\(session\.identity\.browserTabId\)/)
  assert.match(bridgeSource, /type === 'send' \|\| type === 'steer'/)
  assert.match(bridgeSource, /type === 'update-runtime'/)
  assert.match(bridgeSource, /type === 'set-draft'/)
  assert.match(chatContractSource, /export interface ChatPageSnapshot/)
  assert.match(chatContractSource, /export interface ChatPageConversationSnapshot/)
  assert.match(chatContractSource, /export interface ChatPageSessionSnapshot/)
  assert.match(chatContractSource, /messages\?: ChatMessage\[\]/)
  assert.match(chatContractSource, /agentRuns\?: AgentRunEntry\[\]/)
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
  assert.match(chatContractSource, /type: 'permission-reply'/)
  assert.match(chatContractSource, /type: 'open-settings'/)
  assert.match(chatContractSource, /'chat:command': channel<ChatPageCommand>/)
  assert.match(chatContractSource, /'chat:snapshot': channel<ChatPageSnapshot>/)
  assert.match(chatPageSource, /installSolCoreBrowserShellShim\(\)/)
  assert.match(chatPageSource, /function getSolCoreChatApi/)
  assert.match(chatPageSource, /postChatCommand\(\{ type: 'ready', chatId \}\)/)
  assert.match(chatPageSource, /chatApi\.onSnapshot/)
  assert.match(chatPageSource, /post\('chat:command', command\)/)
  assert.match(chatPageSource, /pendingUserMessages/)
  assert.match(chatPageSource, /buildPendingPermissionSurface/)
  assert.match(chatPageSource, /clientMessageId/)
  assert.match(chatPageSource, /pendingSeed/)
  assert.match(
    bridgeSource,
    /ready-newtab-open-chat-current-tab[\s\S]*openChatInCurrentTab\(\{[\s\S]*transitionInPlace:\s*true/,
    'bare sol://chat/ should resolve the conversation without reloading the extension page',
  )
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

test('Sol Core chat tabs use the contentview without a shell chat fallback', () => {
  const cellContentSource = readSolSource('src/renderer/features/shell/components/browser-cell-content.tsx')
  const sidePanelSource = readSolSource('src/renderer/features/chat/components/chat-side-panel.tsx')

  assert.match(cellContentSource, /\{webContents \? \(/)
  assert.match(cellContentSource, /<ContentViewportPane/)
  assert.doesNotMatch(cellContentSource, /StartChatSplitSurface/)
  assert.doesNotMatch(cellContentSource, /hasActiveChatConversation/)
  assert.doesNotMatch(cellContentSource, /shouldShowContentViewport/)
  assert.doesNotMatch(cellContentSource, /shouldShowStartChat/)
  assert.doesNotMatch(cellContentSource, /isNewtabUrl/)
  assert.doesNotMatch(cellContentSource, /import \{ ChatSplitSurface \}/)
  assert.doesNotMatch(cellContentSource, /<ChatSplitSurface/)
  assert.doesNotMatch(cellContentSource, /parseSolCoreExtensionSurfaceUrl/)
  assert.doesNotMatch(cellContentSource, /browser-chat-split-surface-layer/)
  assert.match(sidePanelSource, /<ChatSurface presentation="fullscreen" fadeOutContent=\{isNewChatFading\} \/>/)
})

test('chat cells do not keep legacy terminal host surfaces', () => {
  const cellContentSource = readSolSource('src/renderer/features/shell/components/browser-cell-content.tsx')

  assert.match(cellContentSource, /\{webContents \? \(/)
  assert.doesNotMatch(cellContentSource, /TerminalPopoutSurface/)
  assert.doesNotMatch(cellContentSource, /parseTerminalPopoutPageUrl/)
})
