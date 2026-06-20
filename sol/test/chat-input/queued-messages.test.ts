import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const repoRoot = join(import.meta.dirname, '../../..')

test('chat input routes Enter to queueing and Command+Enter to steering while streaming', async () => {
  const [typesSource, inputSource, queuedPanelSource, pageAttachmentSource] = await Promise.all([
    readFile(join(repoRoot, 'packages/chat-ui/src/composer/composerTypes.ts'), 'utf8'),
    readFile(join(repoRoot, 'packages/chat-ui/src/composer/ChatInput.tsx'), 'utf8'),
    readFile(join(repoRoot, 'packages/chat-ui/src/composer/QueuedMessagesPanel.tsx'), 'utf8'),
    readFile(join(repoRoot, 'sol/src/renderer/features/chat/input/browser-shell-page-attachment.tsx'), 'utf8'),
  ])

  assert.match(typesSource, /export type ChatInputQueueFeature/)
  assert.doesNotMatch(typesSource, /imageCount\?: number/)
  assert.match(typesSource, /countsForSubmit\?: boolean/)
  assert.match(inputSource, /function attachmentCountsForSubmit\(item: ChatInputAttachmentItem\)/)
  assert.match(inputSource, /return item\.countsForSubmit !== false/)
  assert.match(inputSource, /const hasSubmitAttachments = attachmentItems\.some\(attachmentCountsForSubmit\)/)
  assert.match(inputSource, /const canSend = value\.trim\(\)\.length > 0 \|\| hasSubmitAttachments/)
  assert.match(pageAttachmentSource, /countsForSubmit: false/)
  assert.match(typesSource, /onQueueWithContent\?: \(content: \{ text: string; html: string \}\) => void/)
  assert.match(typesSource, /onSteerWithContent\?: \(content: \{ text: string; html: string \}\) => void/)
  assert.match(inputSource, /QueuedMessagesPanel/)
  assert.doesNotMatch(inputSource, /message\.imageCount/)
  assert.match(queuedPanelSource, /data-chat-queued-message/)
  assert.match(queuedPanelSource, /mx-auto w-\[calc\(100%-24px\)\] max-w-\[752px\]/)
  assert.match(queuedPanelSource, /className="relative shrink-0 pr-0\.5"/)
  assert.match(queuedPanelSource, /const \[openMenuId, setOpenMenuId\]/)
  assert.match(queuedPanelSource, /data-chat-queued-message-menu-content/)
  assert.match(queuedPanelSource, /data-chat-queued-message-edit/)
  assert.match(queuedPanelSource, /queueFeature\?\.onEdit\?\.\(message\.id\)/)
  assert.match(inputSource, /const actionQueuesWhileStreaming = isStreaming && canSend && typeof editor\?\.onQueueWithContent === 'function'/)
  assert.match(inputSource, /const actionIsStop = isStreaming && !actionQueuesWhileStreaming && typeof onStop === 'function'/)
  assert.match(inputSource, /if \(isStreaming\) \{[\s\S]*editor\?\.onQueueWithContent\?\.\(getCurrentEditorContent\(\)\)/)
  assert.match(inputSource, /event\.key === 'Enter'[\s\S]*isStreaming[\s\S]*canSend/)
  assert.match(inputSource, /const nextQueuedMessageId = queuedMessages\[0\]\?\.id/)
  assert.match(inputSource, /const canSteerQueuedMessage = Boolean\(nextQueuedMessageId && queueFeature\?\.onSteer\)/)
  assert.match(inputSource, /\(canSend \|\| canSteerQueuedMessage\)/)
  assert.match(inputSource, /event\.metaKey[\s\S]*editor\?\.onSteerWithContent/)
  assert.match(inputSource, /if \(!canSend && nextQueuedMessageId && queueFeature\?\.onSteer\) \{[\s\S]*queueFeature\.onSteer\(nextQueuedMessageId\)/)
  assert.match(inputSource, /if \(canSend && !event\.metaKey && !event\.ctrlKey && !event\.altKey && editor\?\.onQueueWithContent\)/)
  assert.match(inputSource, /editor\?\.onQueueWithContent/)
  assert.match(queuedPanelSource, /Edit message/)
  assert.match(queuedPanelSource, /Turn off queueing/)
})

test('transcript renders steer bubbles inside the active agent turn at the steering boundary', async () => {
  const [helpersSource, transcriptSource] = await Promise.all([
    readFile(join(repoRoot, 'sol/src/renderer/features/chat/components/chat-surface.helpers.ts'), 'utf8'),
    readFile(join(repoRoot, 'packages/chat-ui/src/shells/ChatScrollableTranscript.tsx'), 'utf8'),
  ])

  assert.match(helpersSource, /function isSteeringUserMessage/)
  assert.match(helpersSource, /message\.metadata\?\.delivery === 'steer'/)
  assert.match(helpersSource, /delivery: isSteeringUserMessage\(message\) \? 'steer' : undefined/)
  assert.match(helpersSource, /Math\.max\(0, turnIndex - 1\)/)
  assert.match(helpersSource, /if \(!isSteeringUserMessage\(message\)\) \{\s*turnIndex\+\+/)
  assert.match(transcriptSource, /function isSteeringTranscriptUserEntry/)
  assert.match(transcriptSource, /entry\.delivery === 'steer'/)
  assert.match(transcriptSource, /const topLevelUserEntries = userMessageEntries\.filter\(\(entry\) => !isSteeringTranscriptUserEntry\(entry\)\)/)
  assert.match(transcriptSource, /const intraTurnUserEntriesByTurn = new Map<number, TUser\[\]>\(\)/)
  assert.match(transcriptSource, /intraTurnUserEntries: intraTurnUserEntriesByTurn\.get\(item\.entry\.turnIndex\) \?\? \[\]/)
  assert.match(transcriptSource, /a\.entry\.messageIndex - b\.entry\.messageIndex/)
  assert.match(transcriptSource, /for \(let groupIndex = groups\.length - 1; groupIndex >= 0; groupIndex -= 1\)/)
  assert.match(transcriptSource, /function isTranscriptStatusItem/)
  assert.match(transcriptSource, /item\.kind === 'system' && item\.display === 'status'/)
  assert.match(transcriptSource, /!isFinalAssistantText &&\s*!isTranscriptStatusItem\(orderedAgentItem\) &&\s*!isPlanDocumentItem\(orderedAgentItem\)/)
  assert.match(transcriptSource, /const flushWorkEntries = \(hasFollowingContent: boolean\)/)
  assert.match(transcriptSource, /flushWorkEntries\(true\)[\s\S]*renderedItems\.push\(entry\.content\)/)
  assert.match(transcriptSource, /if \(isTranscriptStatusItem\(entry\.agentItem\)\) \{\s*renderNextIntraTurnUserEntry\(\)/)
  assert.match(transcriptSource, /lastRenderedContentKind = 'intra-turn-user'/)
  assert.match(transcriptSource, /if \(hasIntraTurnUserEntries && lastRenderedContentKind === 'agent'\) \{/)
  assert.match(transcriptSource, /renderTrailingCopyButton=\{!hasIntraTurnUserEntries\}/)
  assert.match(transcriptSource, /flushWorkEntries\(false\)/)
})

test('Sol composer prepares queued payloads once and drains them after the active turn', async () => {
  const [surfaceSource, sendHookSource, sessionHookSource, streamingServiceSource] = await Promise.all([
    readFile(join(repoRoot, 'sol/src/renderer/features/chat/components/chat-surface.tsx'), 'utf8'),
    readFile(join(repoRoot, 'sol/src/renderer/features/chat/host/hooks/use-chat-send.ts'), 'utf8'),
    readFile(join(repoRoot, 'sol/src/renderer/features/chat/host/hooks/use-browser-shell-chat-session.ts'), 'utf8'),
    readFile(join(repoRoot, 'packages/chat-core/src/StreamingSessionService.ts'), 'utf8'),
  ])

  assert.match(sendHookSource, /export interface PreparedChatSend/)
  assert.match(sendHookSource, /prepareSendText/)
  assert.match(sendHookSource, /handleSendPrepared/)
  assert.match(sendHookSource, /handleSendPrepared: \(prepared: PreparedChatSend\) => Promise<boolean>/)
  assert.match(sendHookSource, /if \(isStreaming\) return false/)
  assert.match(sendHookSource, /const implicitCurrentBrowserTab = opts\.getImplicitCurrentBrowserTab\s*\? opts\.getImplicitCurrentBrowserTab\(\)\s*: opts\.chatContext\.currentBrowserTab/)
  assert.match(sendHookSource, /const shouldDismissCurrentTabAttachment =\s*prepared\.usedImplicitCurrentTab \|\| opts\.hasVisibleCurrentTabAttachment\?\.\(\)/)
  assert.match(sendHookSource, /if \(prepareSend\) \{[\s\S]*await sendMessageWithPreflight[\s\S]*\} else \{[\s\S]*await sendMessage[\s\S]*\}\s*if \(shouldDismissCurrentTabAttachment\) \{\s*opts\.dismissCurrentTabAttachment\?\.\(activeConversation\.conversation\.id\)/)
  assert.match(sendHookSource, /handleSteerPrepared/)
  assert.match(sendHookSource, /const shouldDismissCurrentTabAttachment =\s*prepared\.usedImplicitCurrentTab \|\| opts\.hasVisibleCurrentTabAttachment\?\.\(\)[\s\S]*const steered = await steerMessage[\s\S]*if \(steered && shouldDismissCurrentTabAttachment\) \{\s*opts\.dismissCurrentTabAttachment\?\.\(opts\.activeConversation\.conversation\.id\)/)
  assert.match(surfaceSource, /type QueuedComposerMessage/)
  assert.match(surfaceSource, /inputText: string/)
  assert.match(surfaceSource, /html: string/)
  assert.match(surfaceSource, /getPreparedImageAttachments/)
  assert.match(surfaceSource, /function editorHtmlFromContent/)
  assert.match(surfaceSource, /function joinEditorHtmlFragments/)
  assert.match(surfaceSource, /function queuedMessageReferencesCurrentTab/)
  assert.match(surfaceSource, /prepareSendWithContent/)
  assert.match(surfaceSource, /const currentTabAttachmentContextRef = React\.useRef<BrowserTabContext \| null>\(null\)/)
  assert.match(surfaceSource, /currentTabAttachmentContextRef\.current = null\s*hostActions\.dismissCurrentTabAttachment\(conversationId\)/)
  assert.match(surfaceSource, /dismissCurrentTabAttachment: dismissSubmittedCurrentTabAttachment/)
  assert.match(surfaceSource, /getImplicitCurrentBrowserTab: \(\) => currentTabAttachmentContextRef\.current/)
  assert.match(surfaceSource, /hasVisibleCurrentTabAttachment: \(\) => currentTabAttachmentContextRef\.current !== null/)
  assert.match(surfaceSource, /function clearSubmittedComposerEditorContent/)
  assert.match(surfaceSource, /editor\?\.commands\?\.setContent\?\.\('', \{ emitUpdate: false \}\)/)
  assert.match(sendHookSource, /persistInput\(''\)\s*clearEditorContent\?\.\(\)\s*clearAttachments\(\)/)
  assert.match(sendHookSource, /opts\.persistInput\(''\)\s*opts\.clearEditorContent\?\.\(\)\s*opts\.clearAttachments\(\)/)
  assert.match(surfaceSource, /clearEditorContent: \(\) => clearSubmittedComposerEditorContent\(editorRef\)/)
  assert.match(surfaceSource, /commitInput\(''\)\s*clearSubmittedComposerEditorContent\(editorRef\)\s*clearAttachments\(\)\s*if \(prepared\.usedImplicitCurrentTab \|\| currentTabAttachmentContextRef\.current\) \{\s*dismissSubmittedCurrentTabAttachment\(activeConversation\.conversation\.id\)/)
  assert.match(surfaceSource, /setQueuedMessages/)
  assert.match(surfaceSource, /drainingQueuedMessageRef/)
  assert.match(surfaceSource, /const restoredHtml = joinEditorHtmlFragments\(queuedHtml, existingHtml\)/)
  assert.match(surfaceSource, /queuedMessageReferencesCurrentTab\(\s*queuedMessage\.prepared,\s*activeConversation\.browserTabId,\s*\)[\s\S]*hostActions\.restoreCurrentTabAttachment\(activeConversation\.conversation\.id\)/)
  assert.match(surfaceSource, /setContent\(restoredHtml \|\| nextInput/)
  assert.match(surfaceSource, /restoreAttachments\(queuedImageAttachments\)/)
  assert.doesNotMatch(surfaceSource, /imageCount: getPreparedImageAttachments\(message\.prepared\)\.length/)
  assert.match(surfaceSource, /if \(sent\) return[\s\S]*setQueuedMessages\(\(current\) => \[nextQueuedMessage, \.\.\.current\]\)/)
  assert.match(surfaceSource, /queue: queueFeature/)
  assert.match(surfaceSource, /queue=\{controller\.queue\}/)
  assert.match(sessionHookSource, /const effectiveIsStreaming = baseSession\.isStreaming \|\| solTurnSnapshot\.isStreaming/)
  assert.match(sessionHookSource, /window\.browserShell\.chatTurnCancel/)
  assert.match(sessionHookSource, /isStreaming: effectiveIsStreaming/)
  assert.match(sessionHookSource, /steerActiveBrowserShellChatTurn/)
  assert.match(sessionHookSource, /steerMessage: \(input: MessageInput/)
  assert.match(streamingServiceSource, /case 'append-message': \{[\s\S]*appendChunk\.message\.role === 'user'[\s\S]*assistantMessage = null/)
})
