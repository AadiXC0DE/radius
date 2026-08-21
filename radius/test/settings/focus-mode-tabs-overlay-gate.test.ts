import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const FEATURE_GATES_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/features/settings/feature-gates.ts'),
  'utf8',
)
const PREFERENCES_STORE_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/features/settings/settings-preferences-store.ts'),
  'utf8',
)
const PREFERENCES_PAYLOAD_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/features/settings/settings-preferences-payload.ts'),
  'utf8',
)
const SIDEBAR_OVERLAY_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/features/sidebar/sidebar-overlay.ts'),
  'utf8',
)
const APP_SHELL_SOURCE = readFileSync(
  join(process.cwd(), 'src/renderer/app/App.tsx'),
  'utf8',
)
const RENDERER_GATE_HOOK_SOURCE = readFileSync(
  join(
    process.cwd(),
    'src/renderer/features/sidebar-overlay/hooks/use-focus-mode-tabs-overlay-gate.ts',
  ),
  'utf8',
)

test('preferences store keeps focusModeTabsOverlay tri-state so the build default can keep applying', () => {
  assert.match(PREFERENCES_STORE_SOURCE, /focusModeTabsOverlay: boolean \| null/)
  assert.match(PREFERENCES_STORE_SOURCE, /focusModeTabsOverlay: null,/)
  assert.match(
    PREFERENCES_STORE_SOURCE,
    /typeof next\.focusModeTabsOverlay === 'boolean' \? next\.focusModeTabsOverlay : null/,
  )
})

test('feature gate resolves env override, then stored preference, then dev-only default', () => {
  const envIndex = FEATURE_GATES_SOURCE.indexOf("envValue === '1'")
  const storedIndex = FEATURE_GATES_SOURCE.indexOf("typeof storedPreference === 'boolean'")
  const defaultIndex = FEATURE_GATES_SOURCE.indexOf('return !app.isPackaged')
  assert.ok(envIndex >= 0, 'env override branch exists')
  assert.ok(storedIndex > envIndex, 'stored preference is consulted after the env override')
  assert.ok(defaultIndex > storedIndex, 'build-type default is the final fallback')
  assert.match(FEATURE_GATES_SOURCE, /RADIUS_FEATURE_FOCUS_MODE_TABS_OVERLAY/)
})

test('settings payload exposes the resolved gate to the renderer', () => {
  assert.match(
    PREFERENCES_PAYLOAD_SOURCE,
    /focusModeTabsOverlayEnabled: isFocusModeTabsOverlayEnabled\(preferences\)/,
  )
})

test('main-process show handler refuses to summon the native overlay while gated off', () => {
  const gateCheck = SIDEBAR_OVERLAY_SOURCE.indexOf(
    'if (!isFocusModeTabsOverlayEnabled()) return false',
  )
  const bridgeShow = SIDEBAR_OVERLAY_SOURCE.indexOf('bridge.showSidebarOverlay(')
  assert.ok(gateCheck >= 0, 'show handler checks the gate')
  assert.ok(bridgeShow > gateCheck, 'gate check happens before the native bridge show call')
})

test('hide channel stays ungated so a live gate flip can dismiss an open overlay', () => {
  const hideHandler = SIDEBAR_OVERLAY_SOURCE.slice(
    SIDEBAR_OVERLAY_SOURCE.indexOf('SIDEBAR_OVERLAY_HIDE_CHANNEL, ('),
  )
  assert.ok(!hideHandler.includes('isFocusModeTabsOverlayEnabled'))
})

test('renderer overlay entry points only mount when the gate is on', () => {
  assert.match(APP_SHELL_SOURCE, /useFocusModeTabsOverlayGate\(\)/)
  assert.match(
    APP_SHELL_SOURCE,
    /focusModeTabsOverlayEnabled && !isStandaloneWindow && isSidebar && sidebarCollapsed/,
  )
})

test('collapsed sidebar does not expose an edge-hover overlay trigger', () => {
  assert.doesNotMatch(APP_SHELL_SOURCE, /sidebar-overlay-hot-zone/)
})

test('renderer gate hook hydrates from the payload and tracks live preference updates', () => {
  assert.match(
    RENDERER_GATE_HOOK_SOURCE,
    /preferences\?\.focusModeTabsOverlayEnabled === true/,
  )
  assert.match(RENDERER_GATE_HOOK_SOURCE, /onSettingsPreferencesUpdated/)
})
