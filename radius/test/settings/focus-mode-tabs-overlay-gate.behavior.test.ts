import assert from 'node:assert/strict'
import test from 'node:test'

import * as sidebarOverlayChannels from '../../src/shared/sidebar-overlay/contracts'
import { loadSourceDeclarations } from '../helpers/source-declarations'

// Runs the real focus-mode tabs overlay gate and the main-process overlay
// show/hide handlers with Electron and the native overlay bridge faked.

function gate(options: { env?: string; packaged: boolean; stored?: boolean | null }) {
  const { isFocusModeTabsOverlayEnabled } = loadSourceDeclarations('src/main/features/settings/feature-gates.ts',
    ['resolveGate', 'isFocusModeTabsOverlayEnabled'], {
      app: { isPackaged: options.packaged },
      process: { env: options.env === undefined ? {} : { RADIUS_FEATURE_FOCUS_MODE_TABS_OVERLAY: options.env } },
      getNativeSettingsPreferences: () => ({ focusModeTabsOverlay: options.stored ?? null }),
    })
  return isFocusModeTabsOverlayEnabled() as boolean
}

test('focus-mode tabs overlay: env override, then the saved choice, then on in dev and off in release', () => {
  assert.equal(gate({ packaged: false }), true, 'no choice yet: on in development')
  assert.equal(gate({ packaged: true }), false, 'no choice yet: off in release builds')
  assert.equal(gate({ packaged: true, stored: true }), true, 'the saved choice beats the build default')
  assert.equal(gate({ packaged: false, stored: false }), false)
  assert.equal(gate({ packaged: true, stored: false, env: '1' }), true, 'RADIUS_FEATURE_*=1 forces it on')
  assert.equal(gate({ packaged: false, stored: true, env: '0' }), false, 'RADIUS_FEATURE_*=0 forces it off')
  assert.equal(gate({ packaged: true, stored: true, env: 'yes' }), true, 'other env values are ignored')
})

function overlay(enabled: { value: boolean }) {
  const handlers = new Map<string, (event: unknown, request: unknown) => unknown>()
  const bridgeCalls: unknown[][] = []
  const sent: unknown[][] = []
  const { registerSidebarOverlayHandlers } = loadSourceDeclarations('src/main/features/sidebar/sidebar-overlay.ts',
    ['sanitizeRequest', 'registerSidebarOverlayHandlers'], {
      ...sidebarOverlayChannels,
      ipcMain: { handle: (channel: string, handler: (event: unknown, request: unknown) => unknown) => handlers.set(channel, handler) },
      BrowserWindow: { fromWebContents: () => ({ isDestroyed: () => false, getNativeWindowHandle: () => 'handle' }) },
      isFocusModeTabsOverlayEnabled: () => enabled.value,
      getNativeSidebarOverlayBridge: () => ({
        isAvailable: () => true,
        showSidebarOverlay: (promptId: string, _handle: unknown, request: unknown, onIntent: (intent: object) => void) => {
          bridgeCalls.push(['show', promptId, request])
          onIntent({ action: 'select', tabId: 7 })
          return true
        },
        hideSidebarOverlay: (promptId: string) => { bridgeCalls.push(['hide', promptId]); return true },
      }),
    })
  registerSidebarOverlayHandlers()
  const sender = { isDestroyed: () => false, send: (...args: unknown[]) => sent.push(args) }
  const invoke = (channel: string, request: unknown) => handlers.get(channel)!({ sender }, request)
  return { invoke, bridgeCalls, sent }
}

test('the native tabs overlay only opens while the gate is on, but can always be dismissed', () => {
  const enabled = { value: false }
  const { invoke, bridgeCalls, sent } = overlay(enabled)
  const request = { promptId: 'p1', activeTabId: 7, width: 9999, tabs: [{ tabId: 7, title: 'Docs', url: 'https://x.test', active: true }] }

  assert.equal(invoke(sidebarOverlayChannels.SIDEBAR_OVERLAY_SHOW_CHANNEL, request), false)
  assert.deepEqual(bridgeCalls, [], 'gated off: the native overlay is never summoned')

  enabled.value = true
  assert.equal(invoke(sidebarOverlayChannels.SIDEBAR_OVERLAY_SHOW_CHANNEL, request), true)
  const shown = bridgeCalls[0][2] as { width: number; tabs: Array<{ split: boolean }> }
  assert.equal(shown.width, 420, 'width is clamped')
  assert.equal(shown.tabs[0].split, false)
  assert.deepEqual(sent, [[sidebarOverlayChannels.SIDEBAR_OVERLAY_INTENT_EVENT, {
    promptId: 'p1', action: 'select', tabId: 7, screenX: undefined, screenY: undefined, width: undefined, height: undefined,
    phase: undefined, targetIndex: undefined, pointer: undefined, tabRect: undefined, stripRect: undefined,
    releasedOutside: undefined, tabBarRect: undefined, slots: undefined,
  }]], 'overlay intents go back to the renderer that opened it')

  // A live flip to off must still be able to dismiss an overlay that is open.
  enabled.value = false
  assert.equal(invoke(sidebarOverlayChannels.SIDEBAR_OVERLAY_HIDE_CHANNEL, 'p1'), true)
  assert.deepEqual(bridgeCalls.at(-1), ['hide', 'p1'])
})
