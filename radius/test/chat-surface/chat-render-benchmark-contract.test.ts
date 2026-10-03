import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const chatMainSource = readFileSync(
  new URL('../../src/renderer/internal-pages/chat/main.tsx', import.meta.url),
  'utf8',
)
const chatTranscriptSource = readFileSync(
  new URL('../../../packages/chat-ui/src/shells/ChatScrollableTranscript.tsx', import.meta.url),
  'utf8',
)
const chatTurnVirtualizationSource = readFileSync(
  new URL('../../../packages/chat-ui/src/shells/chatTurnVirtualization.ts', import.meta.url),
  'utf8',
)
const chatContractSource = readFileSync(
  new URL('../../src/shared/internal-pages/contracts/chat.ts', import.meta.url),
  'utf8',
)
const chatVisibilityBridgeSource = readFileSync(
  new URL('../../src/renderer/features/tabs/runtime/renderer-chat-page-visibility-service.ts', import.meta.url),
  'utf8',
)
const benchmarkPageSource = readFileSync(
  new URL('../../src/renderer/internal-pages/chat/chat-render-benchmark.tsx', import.meta.url),
  'utf8',
)
const benchmarkDataSource = readFileSync(
  new URL('../../src/renderer/internal-pages/chat/chat-render-benchmark-data.ts', import.meta.url),
  'utf8',
)
const benchmarkRunnerSource = readFileSync(
  new URL('../../scripts/radius-chat-render-benchmark.mjs', import.meta.url),
  'utf8',
)
const packageJsonSource = readFileSync(
  new URL('../../package.json', import.meta.url),
  'utf8',
)

test('chat internal page exposes a radius://chat render benchmark mode', () => {
  assert.match(chatMainSource, /isChatRenderBenchmarkMode/)
  assert.match(chatMainSource, /<ChatRenderBenchmarkPage \/>/)
  assert.match(benchmarkPageSource, /BENCHMARK_SEARCH_PARAM = 'benchmark'/)
  assert.match(benchmarkPageSource, /BENCHMARK_SEARCH_VALUE = 'render'/)
  assert.match(benchmarkPageSource, /chatRenderBenchmark'\) === '1'/)
})

test('chat render benchmark drives the real transcript surface with deterministic data', () => {
  assert.match(benchmarkPageSource, /ChatSurfaceCore/)
  assert.match(benchmarkPageSource, /ChatScrollableTranscript/)
  assert.match(benchmarkPageSource, /AgentItemRenderer/)
  assert.match(benchmarkDataSource, /CHAT_RENDER_BENCHMARK_PRESETS/)
  assert.match(benchmarkDataSource, /'background-stress'/)
  assert.match(benchmarkDataSource, /hiddenTailTurnCount/)
  assert.match(benchmarkDataSource, /suspendHiddenAgentContent/)
  assert.match(benchmarkDataSource, /deferHistoricalAgentContent/)
  assert.match(benchmarkDataSource, /deferredAgentTailTurnCount/)
  assert.match(benchmarkDataSource, /generateChatRenderBenchmarkTranscript/)
  assert.match(benchmarkDataSource, /applyChatRenderBenchmarkStreamingFrame/)
  assert.match(benchmarkPageSource, /agentItemRenderCount/)
  assert.match(benchmarkPageSource, /recordAgentItemRender/)
  assert.match(benchmarkPageSource, /offscreenContainedTurnGroupCount/)
  assert.match(benchmarkPageSource, /mountedTurnGroupCount/)
  assert.match(benchmarkPageSource, /renderWindowHiddenTurnGroupCount/)
  assert.match(benchmarkPageSource, /deferredAgentContentCount/)
  assert.match(benchmarkPageSource, /suspendedAgentContentCount/)
  assert.match(benchmarkPageSource, /containOffscreenTurnGroups={hidden}/)
  assert.match(benchmarkPageSource, /virtualizeTurnGroups={hidden \? undefined : \{\}}/)
})

test('chat render benchmark exposes an automation API and Radius runner', () => {
  assert.match(benchmarkPageSource, /window\.__radiusChatRenderBenchmark = api/)
  assert.match(benchmarkPageSource, /runBenchmark/)
  assert.match(benchmarkPageSource, /settleAnimationFrames/)
  assert.match(benchmarkPageSource, /setTimeout\(finish, 50\)/)
  assert.match(benchmarkPageSource, /visibilitychange/)
  assert.match(benchmarkPageSource, /document\.visibilityState/)
  assert.match(benchmarkPageSource, /BENCHMARK_BACKGROUND_SEARCH_PARAM = 'benchmarkBackground'/)
  assert.match(benchmarkPageSource, /readBenchmarkStartsHidden/)
  assert.match(benchmarkRunnerSource, /radius:\/\/chat\//)
  assert.match(benchmarkRunnerSource, /benchmark', 'render'/)
  assert.match(benchmarkRunnerSource, /autostart', '0'/)
  assert.match(benchmarkRunnerSource, /benchmarkTab/)
  assert.match(benchmarkRunnerSource, /benchmarkBackground', '1'/)
  assert.match(benchmarkRunnerSource, /benchmarkTabIndexForTarget/)
  assert.match(benchmarkRunnerSource, /if \(value === null\) return 0/)
  assert.match(benchmarkRunnerSource, /sortBenchmarkTargets/)
  assert.match(benchmarkRunnerSource, /isBenchmarkTargetBackground/)
  assert.match(benchmarkRunnerSource, /buildBenchmarkExtensionUrl/)
  assert.match(benchmarkRunnerSource, /ensureChatBenchmarkApi/)
  assert.match(benchmarkRunnerSource, /--browser-tab-count/)
  assert.match(benchmarkRunnerSource, /waitForTargets/)
  assert.match(benchmarkRunnerSource, /aggregateBenchmarkSnapshots/)
  assert.match(benchmarkRunnerSource, /initialSnapshots/)
  assert.match(benchmarkRunnerSource, /benchmarks/)
  assert.match(benchmarkRunnerSource, /initialSnapshot/)
  assert.match(benchmarkRunnerSource, /Performance\.enable/)
  assert.match(benchmarkRunnerSource, /HeapProfiler\.collectGarbage/)
  assert.match(benchmarkRunnerSource, /collectPerformanceMetrics/)
  assert.match(benchmarkRunnerSource, /diffProcessPressure/)
  assert.match(benchmarkRunnerSource, /chat\.configureBenchmark/)
  assert.match(benchmarkRunnerSource, /--hidden-tail-turn-count/)
  assert.match(benchmarkRunnerSource, /--no-suspend-hidden-agent-content/)
  assert.match(benchmarkRunnerSource, /--deferred-agent-tail-turn-count/)
  assert.match(benchmarkRunnerSource, /--no-defer-historical-agent-content/)
  assert.match(benchmarkRunnerSource, /hiddenTailTurnCount'[\s\S]*parseNonNegativeInt/)
  assert.match(benchmarkRunnerSource, /agent item renders/)
  assert.match(benchmarkRunnerSource, /mounted turn groups/)
  assert.match(benchmarkRunnerSource, /windowed hidden turn groups/)
  assert.match(benchmarkRunnerSource, /contained turn groups/)
  assert.match(benchmarkRunnerSource, /deferred agent bodies/)
  assert.match(benchmarkRunnerSource, /suspended agent bodies/)
  assert.match(benchmarkRunnerSource, /RSS delta/)
  assert.match(benchmarkRunnerSource, /JS heap used delta/)
  assert.match(benchmarkRunnerSource, /browser tabs/)
  assert.match(benchmarkRunnerSource, /__radiusChatRenderBenchmark\.runBenchmark/)
  assert.match(packageJsonSource, /"benchmark:chat-render": "node scripts\/radius-chat-render-benchmark\.mjs"/)
})

test('production chat tabs receive host visibility state for background rendering', () => {
  assert.match(chatContractSource, /interface ChatPageVisibilityStatePayload/)
  assert.match(chatContractSource, /'chat:visibility-state': channel<ChatPageVisibilityStatePayload>/)
  assert.match(chatVisibilityBridgeSource, /class RendererChatPageVisibilityService/)
  assert.match(chatVisibilityBridgeSource, /isChatPageUrl/)
  assert.match(chatVisibilityBridgeSource, /pageVisible/)
  assert.match(chatVisibilityBridgeSource, /lifecycleVisibility/)
  assert.match(chatVisibilityBridgeSource, /whenReady/)
  assert.match(chatVisibilityBridgeSource, /subscribeToNewtabReady/)
  assert.match(chatVisibilityBridgeSource, /fanOutInternalPageMessage/)
  assert.match(chatVisibilityBridgeSource, /'chat:visibility-state'/)
  assert.match(chatMainSource, /hostVisibilityState/)
  assert.match(chatMainSource, /isInternalChatPageVisible/)
  assert.doesNotMatch(chatMainSource, /renderWindow={transcriptRenderWindow}/)
  assert.match(chatMainSource, /containOffscreenTurnGroups={false}/)
  assert.match(chatMainSource, /virtualizeTurnGroups={transcriptVirtualization}/)
  assert.match(chatMainSource, /onVisibleTurnIndexesChange: handleVirtualizedTurnIndexesChange/)
  assert.match(chatMainSource, /ensureRichSurfaceTurns/)
  assert.doesNotMatch(chatMainSource, /suspendAgentContent={suspendAgentContent}/)
  assert.match(chatMainSource, /scrollToBottomOnMount={isInternalChatPageVisible}/)
})

test('foreground history uses the lightweight message projection without a manual window', () => {
  assert.match(chatMainSource, /mergeHistoricalAndLiveAgentRuns\(visibleHistoricalMessageAgentRuns, liveAgentRuns\)/)
  assert.doesNotMatch(chatMainSource, /const transcriptRenderWindow = !isInternalChatPageVisible/)
  assert.doesNotMatch(chatMainSource, /maxTurnGroups: Math\.max\(1, surfaceTurns\.hydratedTurnCount\)/)
  assert.doesNotMatch(chatTranscriptSource, /onClick={renderWindow\.onShowEarlier}/)
  assert.doesNotMatch(chatTranscriptSource, /`Show \$\{hiddenTurnGroupCount\} earlier turns`/)
})

test('foreground chat uses measured-height turn virtualization with arithmetic anchoring', () => {
  assert.match(chatTranscriptSource, /data-chat-virtual-row="true"/)
  assert.match(chatTranscriptSource, /data-chat-virtual-top-spacer="true"/)
  assert.match(chatTranscriptSource, /data-chat-virtual-bottom-spacer="true"/)
  assert.match(chatTranscriptSource, /containOffscreenTurnGroups && !virtualizeTurnGroupsEnabled/)
  assert.match(chatTurnVirtualizationSource, /computeChatVirtualOffsets/)
  assert.match(chatTurnVirtualizationSource, /findChatVirtualVisibleRange/)
  assert.match(chatTurnVirtualizationSource, /findChatVirtualPrefetchRange/)
  assert.match(chatTurnVirtualizationSource, /dropStaleChatVirtualMeasurements/)
  assert.match(chatTurnVirtualizationSource, /resolveChatVirtualAnchorScrollTop/)
  assert.match(chatTranscriptSource, /CHAT_VIRTUAL_SCROLL_SETTLE_MS = 120/)
  assert.match(chatMainSource, /deferPublication: intent\.isScrolling/)
  assert.match(chatMainSource, /incrementalPublication: true/)
})
