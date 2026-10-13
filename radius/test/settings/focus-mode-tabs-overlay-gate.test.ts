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
const NATIVE_SHELL_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/features/native-shell/native-browser-shell.ts'),
  'utf8',
)
const NATIVE_SHELL_BRIDGE_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/features/native-shell/native-browser-shell-bridge.ts'),
  'utf8',
)
const MAIN_SOURCE = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
const SHORTCUTS_SOURCE = readFileSync(
  join(process.cwd(), 'src/shared/shortcuts/contracts.ts'),
  'utf8',
)
const SHORTCUT_TRANSPORT_SOURCE = readFileSync(
  join(process.cwd(), 'src/renderer/lib/shortcuts/renderer-browser-shortcut-transport.ts'),
  'utf8',
)
const APP_SHELL_SOURCE = readFileSync(
  join(process.cwd(), 'src/renderer/app/App.tsx'),
  'utf8',
)
const LEGACY_SIDEBAR_ENTRY_POINTS_SOURCE = readFileSync(
  join(process.cwd(), 'src/renderer/app/legacy-sidebar-entry-points.tsx'),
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

test('native-shell windows route tab search directly from main into Swift', () => {
  assert.match(
    SHORTCUTS_SOURCE,
    /id: 'tabs\.search',[\s\S]*?target: 'main'/,
  )
  assert.match(
    MAIN_SOURCE,
    /'tabs\.search': \(options\) => \{[\s\S]*?getNativeBrowserShellIdForWebContents\(sender\)[\s\S]*?openNativeBrowserShellTabSearch\(sender, isFocusModeTabsOverlayEnabled\(\)\)/,
  )
  assert.match(
    NATIVE_SHELL_SOURCE,
    /export function openNativeBrowserShellTabSearch\([\s\S]*?getNativeBrowserShellBridge\(\)\.openTabSearch/,
  )
  assert.match(NATIVE_SHELL_SOURCE, /openTabSearch/)
  assert.match(
    NATIVE_SHELL_BRIDGE_SOURCE,
    /openNativeBrowserShellTabSearch/,
  )
  assert.doesNotMatch(NATIVE_SHELL_BRIDGE_SOURCE, /hideCollapsedSidebarOverlay/)
})

test('native tab-search dispatch never falls through to the legacy overlay presenter', () => {
  const nativeOwnerBranch = MAIN_SOURCE.match(
    /if \(getNativeBrowserShellIdForWebContents\(sender\)\) \{([\s\S]*?)\n[ ]{8}\}/,
  )
  assert.ok(nativeOwnerBranch, 'native-shell ownership branch exists')
  assert.match(
    nativeOwnerBranch[1],
    /openNativeBrowserShellTabSearch\(sender, isFocusModeTabsOverlayEnabled\(\)\)/,
  )
  assert.match(nativeOwnerBranch[1], /return/)
  assert.doesNotMatch(SIDEBAR_OVERLAY_SOURCE, /NativeBrowserShell/)
})

test('renderer overlay entry points live only in the compatibility root', () => {
  assert.match(APP_SHELL_SOURCE, /import\('\.\/legacy-sidebar-entry-points'\)/)
  assert.doesNotMatch(APP_SHELL_SOURCE, /useFocusModeTabsOverlayGate/)
  assert.match(LEGACY_SIDEBAR_ENTRY_POINTS_SOURCE, /useFocusModeTabsOverlayGate\(\)/)
  assert.match(
    LEGACY_SIDEBAR_ENTRY_POINTS_SOURCE,
    /enabled=\{focusModeTabsOverlayEnabled && sidebarCollapsed\}/,
  )
  assert.doesNotMatch(APP_SHELL_SOURCE, /useNativeBrowserShell/)
  assert.doesNotMatch(APP_SHELL_SOURCE, /NativeSidebarOverlayEntryPoint/)
  assert.doesNotMatch(APP_SHELL_SOURCE, /activeTabId: null,[\s\S]*?openTabSearch: true/)
})

test('website keybinding fallback can re-enter main-owned shortcuts without a feature component', () => {
  assert.match(
    SHORTCUT_TRANSPORT_SOURCE,
    /entry\.target === 'main'[\s\S]*?runBrowserShortcut\(entry\.id\)/,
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
