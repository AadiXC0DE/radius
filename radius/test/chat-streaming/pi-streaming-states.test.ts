import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import * as toolDetectionModule from '../../../packages/chat-core/src/agent/tool-detection.ts'
import * as groupInterleavedModule from '../../../packages/chat-core/src/agent/group-interleaved.ts'

const repoRoot = join(import.meta.dirname, '../../..')
const { isInterleavedAdapter } = (
  toolDetectionModule as typeof toolDetectionModule & { default?: typeof toolDetectionModule }
).default ?? toolDetectionModule
const { groupInterleavedBatches } = (
  groupInterleavedModule as typeof groupInterleavedModule & { default?: typeof groupInterleavedModule }
).default ?? groupInterleavedModule

function readTool(status: 'started' | 'completed' = 'started') {
  return {
    kind: 'tool',
    key: 'tool-1',
    runId: 'pi-run-1',
    callId: 'read-1',
    toolName: 'Read',
    label: 'Reading src/app.ts',
    status,
    payload: { args: { path: 'src/app.ts' } },
  } as const
}

test('Pi is treated as an interleaved adapter for Codex-style streaming rows', () => {
  assert.equal(isInterleavedAdapter('pi'), true)
})

test('Codex bridge is treated as an interleaved adapter for harness-normalized events', () => {
  assert.equal(isInterleavedAdapter('codex-bridge'), true)
})

test('active Pi exploration groups thinking and tools into one streaming row', () => {
  const tool = readTool('started')
  const grouped = groupInterleavedBatches(
    [tool],
    new Map([
      ['pi-run-1', [{
        items: [
          { kind: 'thinking-segment', key: 'thinking-segment-0', text: 'Inspecting the workspace' },
          tool,
        ],
        startedAtMs: 1_000,
        isComplete: false,
        startKeyNum: 0,
      }]],
    ]),
    new Set(['tool-1']),
  )

  assert.equal(grouped.length, 1)
  assert.equal(grouped[0].kind, 'interleaved-explore')
  assert.equal(grouped[0].isActive, true)
  assert.equal(grouped[0].items.length, 2)
  assert.equal(grouped[0].items[0].kind, 'thinking-segment')
  assert.equal(grouped[0].items[1].kind, 'tool')
})

test('completed Pi exploration stays before the assistant reply and stops shimmering', () => {
  const tool = readTool('completed')
  const assistant = {
    kind: 'assistant',
    key: 'assistant-2',
    runId: 'pi-run-1',
    segmentId: 'message-1',
    text: 'Done.',
    isFinal: false,
  } as const

  const grouped = groupInterleavedBatches(
    [tool, assistant],
    new Map([
      ['pi-run-1', [{
        items: [tool],
        startedAtMs: 1_000,
        completedAtMs: 2_500,
        isComplete: true,
        startKeyNum: 1,
      }]],
    ]),
    new Set(['tool-1']),
  )

  assert.equal(grouped.length, 2)
  assert.equal(grouped[0].kind, 'interleaved-explore')
  assert.equal(grouped[0].isActive, false)
  assert.equal(grouped[1].kind, 'assistant')
  assert.equal(grouped[1].text, 'Done.')
})

test('Pi no-token prompt failures stream an auth fallback banner event', async () => {
  const runnerSource = await readFile(join(repoRoot, 'radius/src/main/lib/pi/pi-runner.ts'), 'utf8')
  const turnServiceSource = await readFile(join(repoRoot, 'radius/src/main/lib/chat/chat-turn-service.ts'), 'utf8')

  assert.match(turnServiceSource, /CHAT_AUTH_FALLBACK_EVENT/)
  assert.match(turnServiceSource, /reason: 'no-stored-tokens'/)
  assert.match(runnerSource, /hasPiProviderAuth\(selectedModel\.provider\)/)
  assert.match(runnerSource, /isPiAuthError\(message\)/)
  assert.match(runnerSource, /sink\.authFallback\(message\)/)
})

test('Pi plan mode is passed to the hosted runtime and enforced by the extension', async () => {
  const runnerSource = await readFile(join(repoRoot, 'radius/src/main/lib/pi/pi-runner.ts'), 'utf8')
  const runtimeExtensionDir = join(repoRoot, 'radius/src/main/lib/pi/runtime-extension')
  const indexSource = await readFile(join(runtimeExtensionDir, 'index.ts'), 'utf8')
  const toolNamesSource = await readFile(join(runtimeExtensionDir, 'tools/tool-names.ts'), 'utf8')
  const planModeSource = await readFile(join(runtimeExtensionDir, 'policies/plan-mode.ts'), 'utf8')
  const contractsSource = await readFile(
    join(repoRoot, 'radius/src/shared/agent-runtime/agent-host-contracts.ts'),
    'utf8',
  )

  assert.match(contractsSource, /chatMode: BrowserShellChatMode/)
  assert.match(runnerSource, /chatMode: request\.context\.runtime\.chatMode === 'plan' \? 'plan' : 'agent'/)
  assert.match(toolNamesSource, /PLAN_MODE_TOOLS/)
  assert.match(toolNamesSource, /NORMAL_MODE_TOOLS/)
  assert.match(indexSource, /runtimeChatMode\(\) === 'plan'/)
  assert.match(
    indexSource,
    /pi\.setActiveTools\(\s*planModeEnabled\s*\?\s*PLAN_MODE_TOOLS\s*:\s*NORMAL_MODE_TOOLS\.concat\(activeBrowserHarnessToolNames\(\)\)/,
  )
  // Non-plan mode activates the browser-harness + hosted web-search tools; the
  // set is composed by activeBrowserHarnessToolNames() (which also adds the
  // Figma tools on figma.com tabs).
  assert.match(
    indexSource,
    /function activeBrowserHarnessToolNames\(\)[\s\S]*?BROWSER_HARNESS_TOOL_NAMES[\s\S]*?HOSTED_WEB_SEARCH_TOOL_NAMES/,
  )
  assert.match(planModeSource, /\[PLAN MODE ACTIVE\]/)
  assert.match(indexSource, /Plan mode: command blocked because it is not read-only/)
})

test('Pi side surface mode is passed to the hosted runtime and injected into the extension context', async () => {
  const runnerSource = await readFile(join(repoRoot, 'radius/src/main/lib/pi/pi-runner.ts'), 'utf8')
  const runtimeExtensionDir = join(repoRoot, 'radius/src/main/lib/pi/runtime-extension')
  const indexSource = await readFile(join(runtimeExtensionDir, 'index.ts'), 'utf8')
  const runtimeOptionsSource = await readFile(join(runtimeExtensionDir, 'runtime-options.ts'), 'utf8')
  const promptMarkdown = await readFile(join(runtimeExtensionDir, 'agent-system-prompt.md'), 'utf8')
  const contractsSource = await readFile(
    join(repoRoot, 'radius/src/shared/agent-runtime/agent-host-contracts.ts'),
    'utf8',
  )

  assert.match(contractsSource, /'surfaceMode'/)
  assert.match(contractsSource, /'attachedPages'/)
  assert.match(runnerSource, /surfaceMode: chatRequest\.surfaceMode \?\? request\.context\.surfaceMode/)
  assert.match(runnerSource, /attachedPages: chatRequest\.attachedPages\?\.length/)
  assert.match(runtimeOptionsSource, /export function runtimeSurfaceMode/)
  assert.match(indexSource, /SIDE_MODE_CONTEXT_MESSAGE/)
  assert.match(indexSource, /surfaceMode === 'side' \|\| surfaceMode === 'btw'/)
  assert.match(promptMarkdown, /\[SIDE OR BTW MODE ACTIVE\]/)
})

test('Pi steering uses the active Radius turn and emits a visible steering event', async () => {
  const [
    contractsSource,
    mainSource,
    preloadSource,
    turnServiceSource,
    runnerSource,
    managerSource,
    hostEntrySource,
    transportSource,
  ] = await Promise.all([
    readFile(join(repoRoot, 'radius/src/shared/chat/contracts.ts'), 'utf8'),
    readFile(join(repoRoot, 'radius/src/main/index.ts'), 'utf8'),
    readFile(join(repoRoot, 'radius/src/preload/lib/browser-shell.ts'), 'utf8'),
    readFile(join(repoRoot, 'radius/src/main/lib/chat/chat-turn-service.ts'), 'utf8'),
    readFile(join(repoRoot, 'radius/src/main/lib/pi/pi-runner.ts'), 'utf8'),
    readFile(join(repoRoot, 'radius/src/main/lib/agent-runtime/host/agent-host-manager.ts'), 'utf8'),
    readFile(join(repoRoot, 'radius/src/main/lib/agent-runtime/host/agent-host-entry.ts'), 'utf8'),
    readFile(join(repoRoot, 'radius/src/renderer/features/chat/transport/browser-shell-chat-transport.ts'), 'utf8'),
  ])

  assert.match(contractsSource, /CHAT_TURN_STEER_CHANNEL = 'browser-shell:chat\.turn\.steer'/)
  assert.match(contractsSource, /interface BrowserShellChatTurnSteerRequest/)
  assert.match(mainSource, /ipcMain\.handle\(\s*CHAT_TURN_STEER_CHANNEL/)
  assert.match(preloadSource, /chatTurnSteer: \(request/)
  assert.match(turnServiceSource, /steerTurn\(request: BrowserShellChatTurnSteerRequest\)/)
  // Steer emits the "Steered conversation" marker once the harness accepted
  // the message (steer-delivery contract); the renderer treats it as a
  // collapsible work item (Codex steering model).
  assert.match(turnServiceSource, /appendServiceEvent\(active, 'system\.notice', \{\s*level: 'info',\s*message: 'Steered conversation',\s*display: 'status',\s*presentation: 'steering',\s*details: \{\s*steeringSource: parseAsyncQuestionReplies\(message\) \? 'question-answer' : 'user',\s*\},\s*\}\)/)
  assert.doesNotMatch(turnServiceSource, /pendingSteerPivot/)
  assert.doesNotMatch(turnServiceSource, /steer-anchor/)
  assert.doesNotMatch(turnServiceSource, /\[info\] Steered/)
  assert.doesNotMatch(turnServiceSource, /Steered the current turn\./)
  assert.match(turnServiceSource, /!message && !request\.images\?\.length/)
  assert.match(turnServiceSource, /normalizeProviderImagesForPi\(request\.images\)/)
  assert.match(turnServiceSource, /const steeredMessage = \[message, \.\.\.normalizedImages\.sourceTextParts\]/)
  // Pi steers dispatch through the shared per-provider hook.
  assert.match(turnServiceSource, /await this\.dispatchSteerToHarness\(active, steeredMessage, normalizedImages\.images\)/)
  assert.match(turnServiceSource, /steerPiRun\(active\.requestId, message, images\)/)
  assert.match(runnerSource, /export async function steerPiRun/)
  assert.match(managerSource, /type: 'steer_pi_turn'/)
  assert.match(managerSource, /case 'pi_turn_steered'/)
  assert.match(hostEntrySource, /type: 'pi_turn_steered'/)
  assert.match(hostEntrySource, /type: 'steer'/)
  const steerFunctionStart = hostEntrySource.indexOf('function steerPiTurn(')
  const steerFunctionEnd = hostEntrySource.indexOf('\nfunction resetIdlePiSessions(', steerFunctionStart)
  const steerFunctionSource = hostEntrySource.slice(steerFunctionStart, steerFunctionEnd)
  const rpcDispatchIndex = steerFunctionSource.indexOf('sendPiRpcCommand(session, {')
  const acceptedAckIndex = steerFunctionSource.indexOf("type: 'pi_turn_steered'", rpcDispatchIndex)
  assert.ok(rpcDispatchIndex > 0, 'Pi steer uses the response-tracked RPC command path')
  assert.ok(acceptedAckIndex > rpcDispatchIndex, 'Pi reports acceptance only after the RPC resolves')
  assert.match(steerFunctionSource, /sendPiRpcCommand\(session, \{[\s\S]*?\}\)\.then\(\(\) => \{[\s\S]*?type: 'pi_turn_steered'/)
  assert.match(hostEntrySource, /if \(run\.pendingFinalization\) \{[\s\S]*deferPiRunFinalization\(session, run, PI_CONTINUATION_FALLBACK_MS\)/)
  assert.match(transportSource, /type: 'append-message'/)
  assert.match(transportSource, /window\.browserShell\.chatTurnSteer/)
})
