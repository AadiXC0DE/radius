import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  NATIVE_BROWSER_SHELL_COMMAND_RESULT_CHANNEL,
  NATIVE_BROWSER_SHELL_COMMAND_STATUSES,
  NATIVE_BROWSER_SHELL_DROP_POSITIONS,
  NATIVE_BROWSER_SHELL_GROUP_COMMANDS,
  NATIVE_BROWSER_SHELL_INTENT_ACTIONS,
  NATIVE_BROWSER_SHELL_INTENT_ENVELOPE_FIELDS,
  NATIVE_BROWSER_SHELL_INTENT_FIELDS,
  NATIVE_BROWSER_SHELL_MODEL_FIELDS,
  NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
  NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH,
  NATIVE_BROWSER_SHELL_TAB_COMMANDS,
  NATIVE_BROWSER_SHELL_VIEWPORT_DIAGNOSTICS_CHANNEL,
} from '../../src/shared/native-shell/contracts.ts'
import { parseNativeBrowserShellIntent } from '../../src/shared/native-shell/intents.ts'
import {
  sanitizeNativeBrowserShellCommandResult,
  sanitizeNativeBrowserShellGeometry,
  sanitizeNativeBrowserShellState,
} from '../../src/shared/native-shell/sanitize.ts'

const radiusRoot = resolve(import.meta.dirname, '../..')
const protocolSchema = JSON.parse(readFileSync(
  resolve(radiusRoot, 'src/shared/native-shell/protocol-schema.json'),
  'utf8',
)) as {
  protocolVersion: number
  defaults: { sidebarWidth: number }
  channels: { commandResult: string; viewportDiagnostics: string }
  commands: { tab: string[]; group: string[]; dropPosition: string[]; commandStatus: string[] }
  models: Record<string, string[]>
  intentEnvelopeFields: string[]
  intents: Array<{ action: string; fields: string[]; example: Record<string, unknown> }>
  stateFixture: Record<string, unknown>
}

function sortedKeys(value: Record<string, unknown>): string[] {
  return Object.keys(value).sort()
}

function assertModelFields(model: keyof typeof NATIVE_BROWSER_SHELL_MODEL_FIELDS, value: unknown) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value))
  assert.deepEqual(
    sortedKeys(value as Record<string, unknown>),
    [...NATIVE_BROWSER_SHELL_MODEL_FIELDS[model]].sort(),
  )
}

test('generated native shell vocabulary is synchronized with the canonical schema', () => {
  assert.equal(NATIVE_BROWSER_SHELL_PROTOCOL_VERSION, protocolSchema.protocolVersion)
  assert.equal(NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH, protocolSchema.defaults.sidebarWidth)
  assert.equal(NATIVE_BROWSER_SHELL_COMMAND_RESULT_CHANNEL, protocolSchema.channels.commandResult)
  assert.equal(
    NATIVE_BROWSER_SHELL_VIEWPORT_DIAGNOSTICS_CHANNEL,
    protocolSchema.channels.viewportDiagnostics,
  )
  assert.deepEqual(NATIVE_BROWSER_SHELL_TAB_COMMANDS, protocolSchema.commands.tab)
  assert.deepEqual(NATIVE_BROWSER_SHELL_GROUP_COMMANDS, protocolSchema.commands.group)
  assert.deepEqual(NATIVE_BROWSER_SHELL_DROP_POSITIONS, protocolSchema.commands.dropPosition)
  assert.deepEqual(NATIVE_BROWSER_SHELL_COMMAND_STATUSES, protocolSchema.commands.commandStatus)
  assert.deepEqual(
    NATIVE_BROWSER_SHELL_INTENT_ACTIONS,
    protocolSchema.intents.map(({ action }) => action),
  )
  assert.deepEqual(NATIVE_BROWSER_SHELL_MODEL_FIELDS, protocolSchema.models)
  assert.deepEqual(NATIVE_BROWSER_SHELL_INTENT_ENVELOPE_FIELDS, protocolSchema.intentEnvelopeFields)
  assert.deepEqual(
    NATIVE_BROWSER_SHELL_INTENT_FIELDS,
    Object.fromEntries(protocolSchema.intents.map(({ action, fields }) => [action, fields])),
  )
})

test('native shell command results are versioned and revision-fenced', () => {
  const result = sanitizeNativeBrowserShellCommandResult({
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    shellId: 'shell-contract-fixture',
    commandId: 'command-contract',
    sourceRevision: 17,
    sourceNativeRevision: 13,
    sourceNativeLayoutRevision: 5,
    status: 'accepted',
    acceptedRevision: 14,
    acceptedLayoutRevision: 6,
    message: null,
  })
  assert.deepEqual(result, {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    shellId: 'shell-contract-fixture',
    commandId: 'command-contract',
    sourceRevision: 17,
    sourceNativeRevision: 13,
    sourceNativeLayoutRevision: 5,
    status: 'accepted',
    acceptedRevision: 14,
    acceptedLayoutRevision: 6,
    message: null,
  })
  assertModelFields('commandResult', result)
  assert.equal(sanitizeNativeBrowserShellCommandResult({
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION + 1,
    shellId: 'shell-contract-fixture',
    commandId: 'command-contract',
    sourceRevision: 17,
    sourceNativeRevision: 13,
    sourceNativeLayoutRevision: 5,
    status: 'accepted',
    acceptedRevision: 14,
    acceptedLayoutRevision: 6,
    message: null,
  }), null)
  assert.equal(sanitizeNativeBrowserShellCommandResult({
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    shellId: 'shell-contract-fixture',
    commandId: 'command-contract',
    sourceRevision: 17,
    sourceNativeRevision: 13,
    sourceNativeLayoutRevision: 5,
    status: 'accepted',
    acceptedRevision: 12,
    acceptedLayoutRevision: 6,
    message: null,
  }), null)
})

test('sanitized native shell snapshots expose exactly the canonical wire fields', () => {
  const state = sanitizeNativeBrowserShellState(protocolSchema.stateFixture)
  assertModelFields('state', state)
  assertModelFields('chatPanel', state.chatPanel)
  assert.deepEqual(state.chatPanel, {
    mode: 'docked',
    surfaceId: 'sidechat:browser-view-contract',
    browserViewId: 'browser-view-contract',
    conversationId: 'conversation-contract',
  })
  assertModelFields('singlePaneLayout', state.singlePaneLayout)
  assert.equal(state.splitPaneToolbars.length, 2)
  assertModelFields('splitPaneToolbar', state.splitPaneToolbars[0])
  assert.equal(state.singlePaneLayout.enabled, false)
  assert.equal(state.splitPaneToolbars[0]?.cellId, 'cell-primary')
  assert.equal(state.splitPaneToolbars[0]?.tabId, 11)
  assertModelFields('addressBarPresentation', state.addressBarPresentation)
  assertModelFields('tab', state.tabs[0])
  assertModelFields('tabGroup', state.tabGroups[0])
  assertModelFields('tabSection', state.tabSections[0])
  assertModelFields('tabLayout', state.splitLayout)
  assertModelFields('tabSlot', state.splitLayout.slots[0])

  const root = state.splitLayout.slots[0]?.root
  assert.equal(root?.kind, 'split')
  if (!root || root.kind !== 'split') return
  assertModelFields('tabSlotSplit', root)
  assertModelFields('tabSlotLeaf', root.children[0])
})

test('native Chat panel identity is canonical and malformed open state closes safely', () => {
  const malformedSurface = structuredClone(protocolSchema.stateFixture)
  ;(malformedSurface.chatPanel as Record<string, unknown>).surfaceId = 'sidechat:other-view'
  assert.deepEqual(sanitizeNativeBrowserShellState(malformedSurface).chatPanel, {
    mode: 'closed',
    surfaceId: null,
    browserViewId: null,
    conversationId: null,
  })

  const missingConversation = structuredClone(protocolSchema.stateFixture)
  ;(missingConversation.chatPanel as Record<string, unknown>).conversationId = null
  assert.deepEqual(sanitizeNativeBrowserShellState(missingConversation).chatPanel, {
    mode: 'closed',
    surfaceId: null,
    browserViewId: null,
    conversationId: null,
  })

  const closed = structuredClone(protocolSchema.stateFixture)
  closed.chatPanel = {
    mode: 'closed',
    surfaceId: 'sidechat:browser-view-contract',
    browserViewId: 'browser-view-contract',
    conversationId: 'conversation-contract',
  }
  assert.deepEqual(sanitizeNativeBrowserShellState(closed).chatPanel, {
    mode: 'closed',
    surfaceId: null,
    browserViewId: null,
    conversationId: null,
  })
})

test('split-pane toolbar snapshots are identity-filtered and derive the focused compatibility view', () => {
  const fixture = structuredClone(protocolSchema.stateFixture)
  const valid = sanitizeNativeBrowserShellState(fixture)
  assert.deepEqual(valid.splitPaneToolbars.map((toolbar) => toolbar.cellId), [
    'cell-primary',
    'cell-secondary',
  ])
  assert.equal(valid.splitPaneToolbars.find(
    (toolbar) => toolbar.cellId === valid.splitLayout.focusedCellId,
  )?.tabId, 11)
  const inactive = valid.splitPaneToolbars.find((toolbar) => toolbar.cellId === 'cell-secondary')
  assert.equal(inactive?.extensionToolbarVisible, true)
  assert.equal(inactive?.extensionActions[0]?.extensionId, 'cccccccccccccccccccccccccccccccc')
  assert.equal(inactive?.trailingExtensionActionCount, 2)
  assert.equal(inactive?.trailingTerminalActionVisible, true)
  assert.equal(inactive?.trailingCloseSplitVisible, true)
  assert.equal(inactive?.splitActionVisible, true)
  assert.equal(inactive?.splitActionEnabled, true)
  assert.equal(inactive?.bookmarkActionVisible, true)
  assert.equal(inactive?.bookmarkActionEnabled, true)
  assert.equal(inactive?.bookmarkActionBookmarked, false)
  assert.equal(inactive?.closeSplitVisible, true)
  assert.equal(inactive?.closeSplitEnabled, true)

  const mismatchedCell = structuredClone(fixture)
  ;(mismatchedCell.splitPaneToolbars[0] as Record<string, unknown>).cellId = 'missing-cell'
  assert.deepEqual(
    sanitizeNativeBrowserShellState(mismatchedCell).splitPaneToolbars.map((toolbar) => toolbar.cellId),
    ['cell-secondary'],
  )
  assert.equal(sanitizeNativeBrowserShellState(mismatchedCell).splitPaneToolbars.some(
    (toolbar) => toolbar.cellId === 'cell-primary',
  ), false)

  const mismatchedTab = structuredClone(fixture)
  ;(mismatchedTab.splitPaneToolbars[0] as Record<string, unknown>).tabId = 12
  assert.equal(sanitizeNativeBrowserShellState(mismatchedTab).splitPaneToolbars.some(
    (toolbar) => toolbar.cellId === 'cell-primary',
  ), false)

  const mismatchedAddress = structuredClone(fixture)
  const focused = mismatchedAddress.splitPaneToolbars[0] as Record<string, unknown>
  ;(focused.addressBarPresentation as Record<string, unknown>).tabId = 12
  assert.equal(sanitizeNativeBrowserShellState(mismatchedAddress).splitPaneToolbars.some(
    (toolbar) => toolbar.cellId === 'cell-primary',
  ), false)

  const competingSinglePane = structuredClone(fixture)
  const singlePane = competingSinglePane.singlePaneLayout as Record<string, unknown>
  singlePane.enabled = true
  singlePane.targetWebContentsId = 11
  assert.deepEqual(sanitizeNativeBrowserShellState(competingSinglePane).splitPaneToolbars, [])
})

test('native shell geometry is versioned and rejects incomplete enabled payloads', () => {
  const geometry = sanitizeNativeBrowserShellGeometry({
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    shellId: 'shell-contract-fixture',
    layoutRevision: 4,
    nativeLayoutRevision: 5,
    sequence: 9,
    enabled: true,
    targetWebContentsId: 11,
    windowContentBounds: { x: 0, y: 0, width: 1200, height: 800 },
    mainRendererFrame: { x: 780, y: 0, width: 420, height: 800 },
    sidebarFrame: { x: 0, y: 0, width: 248, height: 800 },
    browserCardFrame: { x: 254, y: 6, width: 940, height: 788 },
    chatPanelFrame: { x: 780, y: 0, width: 420, height: 800 },
    chatResizeHandleFrame: { x: 773, y: 0, width: 14, height: 800 },
    toolbarFrame: { x: 254, y: 6, width: 940, height: 38 },
    addressBarFrame: { x: 260, y: 9, width: 928, height: 31 },
    omniboxActivationFrame: { x: 260, y: 9, width: 824, height: 31 },
    splitControlFrame: { x: 1092, y: 12.5, width: 24, height: 24 },
    tearOutTargetLayout: {
      orientation: 'vertical',
      tabBarRect: { x: 0, y: 132, width: 248, height: 210 },
      slots: [{
        tabId: 7,
        tabIds: [7, 8],
        rect: { x: 8, y: 132, width: 238, height: 32 },
      }],
    },
    bookmarksFrame: null,
    viewportRect: { x: 254, y: 44, width: 940, height: 750 },
    splitViewports: [],
    viewportVisibilityAuthoritative: true,
    managedViewportTargetWebContentsIds: [11],
    visibleViewportTargetWebContentsIds: [11],
  })
  assert.ok(geometry)
  assertModelFields('geometry', geometry)
  assert.deepEqual(geometry.tearOutTargetLayout?.slots[0]?.tabIds, [7, 8])
  assert.equal(sanitizeNativeBrowserShellGeometry({
    ...geometry,
    viewportRect: null,
  }), null)
  assert.equal(sanitizeNativeBrowserShellGeometry({
    ...geometry,
    tearOutTargetLayout: {
      ...geometry.tearOutTargetLayout,
      slots: [{ tabId: 7, tabIds: [8], rect: { x: 8, y: 132, width: 238, height: 32 } }],
    },
  }), null)

  const splitGeometry = sanitizeNativeBrowserShellGeometry({
    ...geometry,
    enabled: false,
    targetWebContentsId: null,
    viewportRect: null,
    splitViewports: [{
      cellId: 'cell-primary',
      tabId: 11,
      targetWebContentsId: 11,
      viewportRect: { x: 263, y: 54, width: 455, height: 730 },
    }],
  })
  assert.equal(splitGeometry?.nativeLayoutRevision, 5)
  assert.equal(splitGeometry?.splitViewports[0]?.cellId, 'cell-primary')
  assert.equal(sanitizeNativeBrowserShellGeometry({
    ...splitGeometry,
    splitViewports: [
      splitGeometry?.splitViewports[0],
      splitGeometry?.splitViewports[0],
    ],
  }), null)
  assert.equal(sanitizeNativeBrowserShellGeometry({
    ...geometry,
    visibleViewportTargetWebContentsIds: [12],
  }), null)
})

test('every canonical native intent fixture is accepted without shape drift', () => {
  const fixtures = protocolSchema.intents.map(({ action, example }, index) => ({
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: `protocol-fixture-${index + 1}`,
    sourceRevision: protocolSchema.stateFixture.revision,
    sourceNativeRevision: protocolSchema.stateFixture.nativeRevision,
    sourceNativeLayoutRevision: protocolSchema.stateFixture.nativeLayoutRevision,
    shellId: 'shell-contract-fixture',
    action,
    ...example,
  }))

  for (const fixture of fixtures) {
    const parsed = parseNativeBrowserShellIntent(JSON.stringify(fixture))
    assert.deepEqual(parsed, fixture, `Parser drifted for ${fixture.action}`)
    assert.deepEqual(
      sortedKeys(parsed as unknown as Record<string, unknown>),
      [
        ...NATIVE_BROWSER_SHELL_INTENT_ENVELOPE_FIELDS,
        ...NATIVE_BROWSER_SHELL_INTENT_FIELDS[fixture.action as keyof typeof NATIVE_BROWSER_SHELL_INTENT_FIELDS],
      ].sort(),
    )
  }
})
