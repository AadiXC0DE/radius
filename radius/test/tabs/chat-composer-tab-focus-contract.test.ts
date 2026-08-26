import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

function source(relativePath: string): string {
  return readFileSync(new URL(`../../${relativePath}`, import.meta.url), 'utf8')
}

const runtimeSource = source('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
const tabManagerSource = source('src/renderer/features/tabs/runtime/tab-manager.ts')
const tabsBarSource = source('src/renderer/features/tabs/components/tabs-bar.tsx')
const tabsContextSource = source('src/renderer/features/tabs/context/tabs-context.tsx')
const chatPageSource = source('src/renderer/internal-pages/chat/main.tsx')
const sidebarDragSource = source(
  'src/renderer/features/tabs/hooks/use-sidebar-tab-drag-controller.ts',
)
const benchmarkSource = source('scripts/radius-multitab-benchmark.mjs')
const packageJson = JSON.parse(source('package.json'))

test('chat tab activation owns native guest and composer focus as one operation', () => {
  assert.match(
    runtimeSource,
    /const focusMode = resolveActiveGuestFocusMode\(request\.focusMode, request\.targetUrl\)/,
  )
  assert.doesNotMatch(runtimeSource, /await activeContentView\.whenReady\?\.\(\)/)
  assert.match(runtimeSource, /focusNativeContentView\(activeContentView\)/)
  assert.match(
    runtimeSource,
    /request\.focusMode === 'chat-composer'[\s\S]*fanOutInternalPageMessage\([\s\S]*'newtab:focus-input'/,
  )
  assert.match(runtimeSource, /targetLeaf\?\.tabId !== request\.targetTabId/)
})

test('grouped blank-tab creation requests composer focus without changing normal new-tab focus', () => {
  assert.match(
    runtimeSource,
    /const destination = workspaceModel\.resolveNewTabGroupDestination\(groupId, placement\)[\s\S]*const createResult = await createOrAdoptActiveTab\(rawValue, \{\s*source: 'runtime\.add-tab-to-group-right',\s*focus: 'preserve',\s*group: destination\.group,[\s\S]*placement,[\s\S]*workspaceGroupId: destination\.workspaceGroupId/s,
  )
  assert.match(
    runtimeSource,
    /isBlankTabCreation[\s\S]*options\.focus !== 'chat-composer'[\s\S]*options\.focus !== 'preserve'[\s\S]*scheduleBlankTabAddressBarFocus/,
  )
  assert.match(
    runtimeSource,
    /activeContentViewRegistry\.setActiveCellId\(nextLayout\.focusedCellId, \{\s*deferNotificationUntilBound: true,[\s\S]*scheduleActiveContentViewFocus\(\{\s*focusMode: \(rawValue\?\.trim\(\) \?\? ''\) === '' \? 'chat-composer' : undefined,\s*reason: 'active-tab-create',[\s\S]*targetCellId: null,\s*targetTabId: tabId/s,
  )
  assert.match(
    runtimeSource,
    /keeper\.adopt\(\{[\s\S]*adoptSurface: \(handle\) => \{[\s\S]*options\.onTabPrepared\?\.\(handle\.id\)[\s\S]*adoptWarmNewtabSurfaceNow\(handle, \{[\s\S]*focus: options\.focus,[\s\S]*group: options\.group,[\s\S]*placement: options\.placement/,
  )
  assert.match(
    tabsContextSource,
    /const workspace = projectToWorkspaceTabDescriptor\(project\)[\s\S]*runtime\.addTabToGroupRight\(groupId, undefined, \{[\s\S]*onTabPrepared: \(tabId\) => \{[\s\S]*attachWorkspaceToBrowserTab\(tabId, workspace\)/,
  )
  assert.doesNotMatch(
    runtimeSource,
    /runtime:add-tab-to-group-right:created[\s\S]*addTabToGroup\(tabId, groupId/,
    'final group membership must be part of create/promotion, not a follow-up transaction',
  )
  assert.match(
    tabManagerSource,
    /applyTabTransaction\(\{[\s\S]*type: 'promoteDetachedTab'[\s\S]*type: 'groupTabs'[\s\S]*ref: 'finalGroup'/,
    'warm grouped creation must publish promotion and final group membership as one native transaction',
  )
  assert.match(
    tabManagerSource,
    /type: 'setTabMetadata' as const,[\s\S]*type: 'groupTabs'/,
    'persistent group/project identity must be stamped before the final grouped snapshot',
  )
  assert.match(
    runtimeSource,
    /resolveNewTabGroupDestination\(groupId, placement\)/,
    'empty and pinned groups must provide their final section placement to native creation',
  )
  assert.match(
    runtimeSource,
    /createResult\.outcome === 'created'[\s\S]*createdChatFocusAwaitingObservedUrlRef\.current\.add\(tabId\)/,
  )
  assert.match(
    runtimeSource,
    /createdChatFocusAwaitingObservedUrlRef\.current\.delete\(currentActiveTabId\)[\s\S]*activeGuestFocus\.observedCreateConfirmationSkipped/,
    'cold create URL confirmation must not replay the create focus handoff',
  )
})

test('chat page consumes focus as durable editor readiness state without timers', () => {
  const start = chatPageSource.indexOf('const focusChatInput = React.useCallback')
  const end = chatPageSource.indexOf('const closeMenuRef', start)
  assert.notEqual(start, -1)
  assert.notEqual(end, -1)
  const focusChatInput = chatPageSource.slice(start, end)
  assert.match(focusChatInput, /pendingChatInputFocusRef\.current = true/)
  assert.match(focusChatInput, /if \(!editor && !editorDom\) return/)
  assert.doesNotMatch(focusChatInput, /requestAnimationFrame|setTimeout/)
  assert.match(
    chatPageSource,
    /didAutoFocusComposerRef\.current && !pendingChatInputFocusRef\.current/,
  )
})

test('tab chrome clicks force the already-active chat surface through the activation focus path', () => {
  assert.match(tabsBarSource, /setActiveTab\(tabId, \{ \.\.\.options, forceFocus: true \}\)/)
  assert.match(
    sidebarDragSource,
    /setActiveTab\(tabId, \{ \.\.\.options, forceFocus: true \}\)/,
  )
})

test('restored split windows focus only the native active chat leaf', () => {
  assert.match(
    runtimeSource,
    /restoredActiveHandle[\s\S]*focusMode: 'chat-composer'[\s\S]*reason: 'window-restore'[\s\S]*targetTabId: restoredActiveId/,
  )
  assert.match(
    runtimeSource,
    /const targetCellId = request\.targetCellId === undefined\s*\? tabSlotsRef\.current\.focusedCellId\s*: request\.targetCellId/,
  )
  assert.match(
    runtimeSource,
    /activeContentViewRegistry\.getCell\(request\.targetCellId\)/,
  )
  assert.match(
    runtimeSource,
    /focusSplitCell[\s\S]*resolveActiveGuestFocusMode\(undefined, targetHandle\?\.url\)[\s\S]*'newtab:focus-input'/,
    'split focus must transfer native ownership and composer focus in one operation',
  )
})

test('performance suite covers every chat composer focus route with guest-side assertions', () => {
  assert.match(benchmarkSource, /--probe-chat-focus/)
  assert.match(benchmarkSource, /command-n-grouped-chat-create/)
  assert.match(
    benchmarkSource,
    /Group creation publishes its canonical native snapshot asynchronously[\s\S]*requestAnimationFrame\(\(\) => requestAnimationFrame\(resolve\)\)/,
  )
  assert.match(benchmarkSource, /ctrl-tab-conversation-commit/)
  assert.match(benchmarkSource, /click-conversation-tab/)
  assert.match(benchmarkSource, /reclick-active-conversation-tab/)
  assert.match(benchmarkSource, /rapid-chat-focus-handoff/)
  assert.match(benchmarkSource, /split-chat-cell-/)
  assert.match(benchmarkSource, /activeGuestFocus\.readyHandoff/)
  assert.match(benchmarkSource, /composerFocused/)
  assert.match(benchmarkSource, /documentHasFocus/)
  assert.match(benchmarkSource, /maxChatFocusFailures/)
  assert.match(benchmarkSource, /maxChatFocusFrameP95Ms/)
  assert.match(benchmarkSource, /maxChatFocusFrameP99Ms/)
  assert.match(packageJson.scripts['benchmark:radius-multitab:budgets'], /--probe-chat-focus/)
  assert.match(packageJson.scripts['benchmark:radius-multitab:chat-focus'], /--probe-chat-focus/)
})
