import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const solRoot = resolve(import.meta.dirname, '../..')
const repoRoot = resolve(solRoot, '..')

function readSource(absolutePath: string): string {
  return readFileSync(absolutePath, 'utf8')
}

test('native Codex plan document keeps artifact controls and exposes the reply card separately', () => {
  const planDocumentSource = readSource(
    resolve(repoRoot, 'packages/chat-ui/src/tools/PlanDocument/Presentation.tsx'),
  )
  const replyCardSource = readSource(
    resolve(repoRoot, 'packages/chat-ui/src/tools/PlanDocument/ReplyCard.tsx'),
  )

  assert.match(planDocumentSource, /writeClipboardText/)
  assert.match(planDocumentSource, /saveTextFile/)
  assert.match(planDocumentSource, /normalizePlanMarkdown/)
  assert.match(planDocumentSource, /Decision-Complete Plan/)
  assert.doesNotMatch(planDocumentSource, /Implement this plan\?/)
  assert.match(replyCardSource, /data-plan-reply-card/)
  assert.match(replyCardSource, /Implement this plan\?/)
  assert.match(replyCardSource, /Yes, implement this plan/)
  assert.match(replyCardSource, /No, and tell the agent what to do differently/)
  assert.match(replyCardSource, /Dismiss/)
  assert.match(replyCardSource, /Submit/)
  assert.match(replyCardSource, /await onPlanReply\(/)
  assert.match(replyCardSource, /submitPlanReply\('execute'\)/)
  assert.match(replyCardSource, /handleGuidanceKeyDown/)
  assert.match(replyCardSource, /event\.stopPropagation\(\)/)
  assert.match(replyCardSource, /submitPlanReply\('revise'\)/)
  assert.match(replyCardSource, /shouldIgnoreGlobalEnterTarget/)
  assert.match(replyCardSource, /buildPlanReplyIdentity/)
  assert.match(replyCardSource, /submittedPlanIdentityRef/)
  assert.match(replyCardSource, /submitDisabled/)
  assert.match(replyCardSource, /handleCardKeyDown/)
  assert.match(replyCardSource, /event\.repeat/)
  assert.match(replyCardSource, /tabIndex=\{-1\}/)
  assert.doesNotMatch(replyCardSource, /document\.addEventListener\('keydown'/)
  assert.doesNotMatch(replyCardSource, /React\.useEffect/)
  assert.match(replyCardSource, /void submitPlanReply\(\)/)
  assert.match(replyCardSource, /onPlanDismiss/)
  assert.match(replyCardSource, /planKey/)
})

test('Sol plan actions replace the composer input and queue the correct mode', () => {
  const chatSurfaceSource = readSource(
    resolve(solRoot, 'src/renderer/features/chat/components/chat-surface.tsx'),
  )
  const internalChatPageSource = readSource(
    resolve(solRoot, 'src/renderer/internal-pages/chat/main.tsx'),
  )
  const internalChatBridgeSource = readSource(
    resolve(solRoot, 'src/renderer/features/tabs/hooks/use-chat-internal-page-bridge.ts'),
  )
  // The command-dispatch + session logic lives in the chat-command bridge
  // module (the hook is now just refs + a webContents-keyed connection effect).
  const chatCommandBridgeSource = readSource(
    resolve(solRoot, 'src/renderer/features/tabs/hooks/chat-command-bridge.ts'),
  )
  const internalChatContractSource = readSource(
    resolve(solRoot, 'src/shared/internal-pages/contracts/chat.ts'),
  )
  const planReplyFlowSource = readSource(
    resolve(solRoot, 'src/renderer/features/chat/components/use-plan-reply-flow.ts'),
  )
  const transportSource = readSource(
    resolve(solRoot, 'src/renderer/features/chat/transport/browser-shell-chat-transport.ts'),
  )

  assert.match(chatSurfaceSource, /usePlanReplyFlow/)
  assert.match(chatSurfaceSource, /PlanReplyCard/)
  assert.match(chatSurfaceSource, /activePlanReply/)
  assert.match(chatSurfaceSource, /handlePlanDismiss/)
  assert.match(planReplyFlowSource, /const chatMode: BrowserShellChatMode = reply\.action === 'execute' \? 'agent' : 'plan'/)
  assert.match(planReplyFlowSource, /Implement the plan\./)
  assert.doesNotMatch(planReplyFlowSource, /Proceed with the plan\./)
  assert.doesNotMatch(planReplyFlowSource, /Revise the plan with this feedback:/)
  assert.match(planReplyFlowSource, /setPendingPlanFollowup\(/)
  assert.match(planReplyFlowSource, /\(runtimeChatMode \?\? 'agent'\) !== pendingPlanFollowup\.chatMode/)
  assert.match(planReplyFlowSource, /lastTurnEnd/)
  assert.match(planReplyFlowSource, /shouldOfferCompletedPlanReply/)
  assert.match(transportSource, /endAbortedTurnInStore/)
  assert.match(transportSource, /end: \{ ok: false, reason: 'aborted' \}/)
  assert.match(planReplyFlowSource, /setPendingSeedForBrowserTab\(\s*pendingPlanFollowup\.browserTabId/s)
  assert.match(chatSurfaceSource, /inputContent: activePlanReply/s)
  assert.match(chatSurfaceSource, /planKey=\{activePlanReply\.item\.key\}/)
  assert.match(chatSurfaceSource, /suppressAgentRunCopyButton=\{Boolean\(activePlanReply\) \|\| fadeOutContent\}/)
  assert.match(chatSurfaceSource, /compactInputGap: Boolean\(activePlanReply\)/)
  assert.match(internalChatPageSource, /usePlanReplyFlow/)
  assert.match(internalChatPageSource, /PlanReplyCard/)
  assert.match(internalChatPageSource, /inputContent: composerInputContent/)
  assert.match(internalChatPageSource, /compactInputGap: Boolean\(activePlanReply\)/)
  assert.match(internalChatPageSource, /suppressAgentRunCopyButton=\{Boolean\(activePlanReply\)\}/)
  assert.match(internalChatPageSource, /onPlanReply: handlePlanReply/)
  assert.match(internalChatPageSource, /onPlanDismiss: handlePlanDismiss/)
  assert.match(internalChatBridgeSource, /installChatCommandBridge/)
  assert.match(chatCommandBridgeSource, /runtimeSelectionsEqual/)
  assert.match(chatCommandBridgeSource, /runtimeSelectionsEqual\(currentSelectedSession\.context\.runtime, context\.runtime\)/)
  assert.match(chatCommandBridgeSource, /lastTurnEnd: solTurnSnapshot\?\.end \?\? null/)
  assert.match(internalChatContractSource, /lastTurnEnd\?: BrowserShellChatEndPayload \| null/)
})

test('Sol derives the latest completed Codex plan from agent runs', () => {
  const helperSource = readSource(
    resolve(solRoot, 'src/renderer/features/chat/components/chat-surface.helpers.ts'),
  )
  const payloadSource = readSource(
    resolve(repoRoot, 'packages/chat-ui/src/tools/PlanDocument/payload.ts'),
  )

  assert.match(helperSource, /findLatestCompletedPlanSurface/)
  assert.match(helperSource, /PlanDocumentPayloadShape/)
  assert.match(helperSource, /item\.toolName\?\.toLowerCase\(\) !== 'codexplan'/)
  assert.match(helperSource, /item\.status !== 'completed'/)
  assert.match(payloadSource, /item\.toolName\?\.toLowerCase\(\) !== 'codexplan'/)
  assert.match(payloadSource, /planPayload\?\.result\?\.success\?\.markdown/)
  assert.match(payloadSource, /planPayload\?\.args\?\.markdown/)
})

test('Sol exposes host clipboard and save-file bridges for plan affordances', () => {
  const contractsSource = readSource(resolve(solRoot, 'src/shared/chat/contracts.ts'))
  const preloadSource = readSource(resolve(solRoot, 'src/preload/lib/browser-shell.ts'))
  const mainSource = readSource(resolve(solRoot, 'src/main/index.ts'))
  const globalSource = readSource(resolve(solRoot, 'src/renderer/global.d.ts'))

  assert.match(contractsSource, /BROWSER_SHELL_CLIPBOARD_WRITE_TEXT_CHANNEL/)
  assert.match(contractsSource, /BROWSER_SHELL_SAVE_TEXT_FILE_CHANNEL/)
  assert.match(preloadSource, /writeClipboardText: \(text: string\)/)
  assert.match(preloadSource, /saveTextFile: \(request: BrowserShellSaveTextFileRequest\)/)
  assert.match(mainSource, /clipboard\.writeText/)
  assert.match(mainSource, /dialog\.showSaveDialog/)
  assert.doesNotMatch(mainSource, /filters:\s*\[/)
  assert.match(globalSource, /writeClipboardText: \(text: string\) => Promise<boolean>/)
  assert.match(globalSource, /saveTextFile: \(request: BrowserShellSaveTextFileRequest\)/)
})

test('completed plan documents stay visible instead of collapsing into the Worked disclosure', () => {
  const transcriptSource = readSource(
    resolve(repoRoot, 'packages/chat-ui/src/shells/ChatScrollableTranscript.tsx'),
  )

  // Plan cards are turn results: they must be excluded from work-item
  // classification so the "Worked for Xs" auto-collapse never hides them.
  assert.match(transcriptSource, /function isPlanDocumentItem/)
  assert.match(transcriptSource, /item\.kind === 'tool' && extractPlanDocumentPayload\(item\) !== null/)
  assert.match(
    transcriptSource,
    /isWorkItem:\s*!isFinalAssistantText &&\s*!isTranscriptStatusItem\(orderedAgentItem\) &&\s*!isPlanDocumentItem\(orderedAgentItem\)/,
  )
  // Assistant text followed only by a plan card still counts as final text,
  // so it renders outside the collapsed work block as well.
  assert.match(
    transcriptSource,
    /!isContextCompactionItem\(item\) &&\s*!isPlanDocumentItem\(item\) &&\s*item\.kind !== 'assistant'/,
  )
})
