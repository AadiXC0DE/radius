import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import {
  nextThemePreferenceForToggle,
  normalizeThemePreference,
  resolveEffectiveTheme,
  resolveEffectiveUiTheme,
} from '../../src/renderer/shared/hooks/use-appearance.ts'

const root = process.cwd()

function source(path: string): string {
  return readFileSync(join(root, path), 'utf8')
}

test('appearance preference resolves system, explicit themes, and shortcut toggles', () => {
  assert.equal(normalizeThemePreference('light'), 'light')
  assert.equal(normalizeThemePreference('dark'), 'dark')
  assert.equal(normalizeThemePreference('system'), 'system')
  assert.equal(normalizeThemePreference('purple'), 'system')
  assert.equal(normalizeThemePreference(null), 'system')

  assert.equal(resolveEffectiveTheme('system', true), 'dark')
  assert.equal(resolveEffectiveTheme('system', false), 'light')
  assert.equal(resolveEffectiveTheme('dark', false), 'dark')
  assert.equal(resolveEffectiveTheme('light', true), 'light')
  assert.equal(resolveEffectiveUiTheme('light'), 'light')
  assert.equal(resolveEffectiveUiTheme('light', 'dark'), 'dark')
  assert.equal(resolveEffectiveUiTheme('dark', 'dark'), 'dark')

  assert.equal(nextThemePreferenceForToggle('dark'), 'light')
  assert.equal(nextThemePreferenceForToggle('light'), 'dark')
})

test('renderer appearance wiring uses persisted settings and private root state', () => {
  const hook = source('src/renderer/shared/hooks/use-appearance.ts')
  const app = source('src/renderer/app/App.tsx')
  const main = source('src/main/index.ts')
  const profileFrameStyle = source('src/renderer/features/profiles/lib/profile-frame-style.ts')
  const styles = source('src/renderer/shared/styles/browser-shell.css')

  assert.match(hook, /getSettingsPreferences\(\)/)
  assert.match(hook, /onSettingsPreferencesUpdated/)
  assert.match(hook, /updateSettingsPreferences\(\{\s*themePreference: preference/s)
  assert.match(hook, /root\.classList\.toggle\('dark', isDark\)/)
  assert.match(hook, /root\.setAttribute\('data-theme', effectiveTheme\)/)
  assert.match(hook, /root\.setAttribute\('data-theme-preference', themePreference\)/)

  assert.match(app, /import \{ useAppearance \} from '@renderer\/shared\/hooks\/use-appearance'/)
  assert.doesNotMatch(app, /function useDarkMode\(/)
  assert.match(app, /import \{ buildProfileFrameStyle \} from '@renderer\/features\/profiles\/lib\/profile-frame-style'/)
  assert.doesNotMatch(app, /const PROFILE_TINT_OPACITY_PCT/)
  assert.doesNotMatch(profileFrameStyle, /PROFILE_TINT_OPACITY_PCT/)
  assert.doesNotMatch(profileFrameStyle, /--window-c-titlebar-background/)
  assert.match(profileFrameStyle, /GRAPHITE_GLASS_TINT_COLOR = '#D7D9E1'/)
  assert.match(profileFrameStyle, /GRAPHITE_GLASS_TINT_STRENGTH = '22%'/)
  assert.match(profileFrameStyle, /PROFILE_GLASS_TINT_STRENGTH = '30%'/)
  assert.match(profileFrameStyle, /\['--profile-glass-color' as string\]: glassColor/)
  assert.match(profileFrameStyle, /\['--profile-glass-tint-strength' as string\]: glassTintStrength/)
  assert.match(styles, /:root\s*\{[\s\S]*--window-profile-glass-tint:\s*var\(--glass-tint-subtle\);/)
  assert.match(styles, /:root\.dark\s*\{[\s\S]*--profile-glass-tint-strength-dark:\s*8%;/)
  assert.match(styles, /:root\.dark\s*\{[\s\S]*--window-glass-bottom-wash:\s*linear-gradient\([\s\S]*rgba\(0, 0, 0, 0\.16\) 100%[\s\S]*\);/)
  assert.match(styles, /\.window-frame\s*\{[\s\S]*--window-profile-glass-tint-strength:\s*var\(--profile-glass-tint-strength, 30%\);/)
  assert.match(styles, /\.window-frame\s*\{[\s\S]*--window-profile-glass-tint:\s*color-mix\([\s\S]*var\(--profile-glass-color, var\(--profile-color, transparent\)\) var\(--window-profile-glass-tint-strength\),[\s\S]*var\(--glass-tint-subtle\)[\s\S]*\);/)
  assert.match(styles, /:root\.dark \.window-frame\s*\{[\s\S]*--window-profile-glass-tint-strength:\s*var\(--profile-glass-tint-strength-dark, 8%\);/)
  assert.match(styles, /\.window-frame\s*\{[\s\S]*--window-c-titlebar-background:\s*var\(--window-titlebar-glass-highlight\), var\(--window-profile-glass-tint\);/)
  assert.match(app, /const privateBrowsing = currentProfile\?\.offTheRecord === true/)
  assert.match(app, /data-private-browsing=\{privateBrowsing \? 'true' : 'false'\}/)
  assert.match(app, /ActivePageTintFrameSync enabled=\{!isPwaWindow && !isSidebar && !privateBrowsing\}/)
  assert.match(app, /const \{ profiles, openProfileWindow, currentProfile \} = useProfiles\(\)/)
  assert.match(app, /forceTheme: privateBrowsing \? 'dark' : undefined/)

  assert.match(main, /nativeTheme/)
  assert.match(main, /nativeTheme\.themeSource = getNativeSettingsPreferences\(\)\.themePreference/)
})

test('native settings expose an Account Appearance menu backed by themePreference without a General tab', () => {
  const registry = source('src/shared/settings/registry.ts')
  const snapshot = source('src/main/features/settings/settings-snapshot-builder.ts')
  const account = source('native/macos-settings/src/controllers/render_account.inc.mm')
  const types = source('src/shared/settings/types.ts')

  assert.match(registry, /\{ id: 'account', label: 'Account', icon: 'account' \}/)
  assert.doesNotMatch(registry, /id: 'general'/)
  assert.match(snapshot, /const NATIVE_TOOLBAR_SECTION_ORDER[\s\S]*'account',\s+'tabs'/)
  assert.doesNotMatch(snapshot, /'general'/)
  assert.match(snapshot, /case 'account':[\s\S]*rows: \[[\s\S]*sectionHeader\('appearance-header', 'Appearance'\)[\s\S]*infoRow\('theme-preference', 'Appearance'[\s\S]*buildThemePreferenceMenuOptions/)
  assert.match(account, /NSDictionary\* appearanceRow = RowWithId\(rows, @"theme-preference"\)/)
  assert.match(account, /popup\.action = @selector\(settingsPopupSelectionChanged:\)/)
  assert.match(account, /settingsMenuIconImageForOption:option label:optionLabel/)
  assert.match(snapshot, /key: 'themePreference' as const/)
  assert.match(snapshot, /systemSymbol: 'circle\.lefthalf\.filled'/)
  assert.doesNotMatch(types, /\| 'general'/)
  assert.match(types, /export type ThemePreference = 'light' \| 'dark' \| 'system'/)
})

test('native settings dark appearance uses shared adaptive surfaces', () => {
  const drawing = source('native/macos-settings/src/common/drawing.inc.mm')
  const rows = source('native/macos-settings/src/controllers/render_rows.inc.mm')
  const account = source('native/macos-settings/src/controllers/render_account.inc.mm')
  const profiles = source('native/macos-settings/src/controllers/render_profiles.inc.mm')
  const chat = source('native/macos-settings/src/controllers/render_chat.inc.mm')
  const shortcuts = source('native/macos-settings/src/controllers/render_shortcuts.inc.mm')

  assert.match(drawing, /SettingsViewUsesDarkAppearance/)
  assert.match(drawing, /SettingsCardBackgroundColorForView/)
  assert.match(drawing, /SettingsListBackgroundColorForView/)
  assert.match(drawing, /SettingsViewUsesDarkAppearance\(view\) \? 0\.12 : 0\.18/)
  assert.match(drawing, /SettingsListFooterSeparator\(CGFloat width, NSView\* appearanceSourceView\)/)

  assert.match(rows, /SettingsCardBackgroundColorForView\(self\.paneContainer\)/)
  assert.match(rows, /SettingsCardBorderColorForView\(self\.paneContainer\)/)
  assert.doesNotMatch(rows, /card\.layer\.backgroundColor = HexColor\(0xE9E8EF\)/)

  assert.match(account, /SettingsCardBackgroundColorForView\(self\.paneContainer\)/)
  assert.match(account, /SettingsCardBorderColorForView\(self\.paneContainer\)/)
  assert.doesNotMatch(account, /card\.layer\.backgroundColor = HexColor\(0xE9E8EF\)/)

  assert.match(profiles, /SettingsListBackgroundColorForView\(self\.paneContainer\)/)
  assert.match(profiles, /SettingsListFooterBackgroundColorForView\(listContainer\)/)
  assert.match(profiles, /listContainer\.layer\.masksToBounds = YES/)
  assert.match(chat, /SettingsListBackgroundColorForView\(self\.paneContainer\)/)
  assert.match(chat, /SettingsCardBackgroundColorForView\(self\.paneContainer\)/)
  assert.doesNotMatch(chat, /color:HexColor\(0x312D2D\)/)
  assert.doesNotMatch(chat, /card\.layer\.backgroundColor = HexColor\(0xE9E8EF\)/)

  assert.match(shortcuts, /SettingsListBackgroundColorForView\(self\.paneContainer\)/)
  assert.match(shortcuts, /SettingsListBorderColorForView\(self\.paneContainer\)/)
})

test('private browsing theme is frame-scoped and token-driven', () => {
  const styles = source('src/renderer/shared/styles/browser-shell.css')
  const profileSwitcher = source('src/renderer/features/profiles/components/profile-switcher-button.tsx')
  const addressBar = source('src/renderer/features/navigation/components/address-bar.tsx')
  const hatGlasses = source('src/renderer/shared/icons/hat-glasses.ts')

  assert.match(
    styles,
    /\.window-frame\[data-private-browsing='true'\]:not\(\[data-app-mode='pwa'\]\)\s*\{[\s\S]*--private-accent:/,
  )
  assert.match(
    styles,
    /\.window-frame\[data-private-browsing='true'\]:not\(\[data-app-mode='pwa'\]\)\s*\{[\s\S]*--theme-surface-chrome:/,
  )
  assert.match(
    styles,
    /\.window-frame\[data-private-browsing='true'\]:not\(\[data-app-mode='pwa'\]\)\s*\{[\s\S]*--chat-canvas:/,
  )
  assert.match(
    styles,
    /:root\.dark \.window-frame\[data-private-browsing='true'\]:not\(\[data-app-mode='pwa'\]\)/,
  )
  assert.match(styles, /\.browser-private-site-badge/)
  assert.match(styles, /\.profile-switcher-pill\[data-private-browsing='true'\]/)
  assert.match(
    styles,
    /:root\.dark\s*\{[\s\S]*--browser-bookmarks-bar-bg:\s*color-mix\(in srgb, var\(--theme-surface-chrome\) 86%, transparent\);/,
  )
  assert.match(
    styles,
    /\.window-frame\[data-private-browsing='true'\]:not\(\[data-app-mode='pwa'\]\)\s*\{[\s\S]*--browser-bookmarks-bar-bg:\s*var\(--theme-surface-chrome\);/,
  )

  assert.match(hatGlasses, /createLucideIcon\('hat-glasses'/)
  assert.match(profileSwitcher, /HatGlasses/)
  assert.match(profileSwitcher, /data-private-browsing=\{privateBrowsing \? 'true' : 'false'\}/)
  assert.match(addressBar, /HatGlasses/)
  assert.match(addressBar, /privateBrowsing = currentProfile\?\.offTheRecord === true/)
  assert.match(addressBar, /browser-private-site-badge/)
})

test('profile switcher menu exposes incognito window action', () => {
  const nativeMenu = source('native/macos-settings/src/menus/profile_menu_napi.inc.mm')
  const menuHelper = source('native/macos-settings/src/menus/menu_helpers.inc.mm')
  const profileIpc = source('src/main/features/profiles/ipc/register-profile-ipc.ts')
  const contracts = source('src/shared/profiles/contracts.ts')
  const profileSwitcher = source('src/renderer/features/profiles/components/profile-switcher-button.tsx')

  assert.match(nativeMenu, /Incognito/)
  assert.match(nativeMenu, /@selector\(openPrivateWindow:\)/)
  assert.match(menuHelper, /self\.selectedAction = @"open-private-window"/)
  assert.match(profileIpc, /result\.action === 'open-private-window'/)
  assert.match(contracts, /action: 'open-private-window'/)
  assert.match(profileSwitcher, /window\.browserShell\.openPrivateWindow\(\)/)
})

test('native overlays receive explicit appearance payloads', () => {
  const nativeAppearance = source('src/main/lib/native-appearance.ts')
  const omnibarMain = source('src/main/features/navigation/omnibar-overlay.ts')
  const tabSearchMain = source('src/main/features/tabs/tab-search.ts')
  const splitWithTabMain = source('src/main/features/tabs/split-with-tab.ts')
  const tabTearoutMain = source('src/main/features/tabs/tab-tearout.ts')
  const omnibarNative = source('native/macos-omnibar-overlay/src/omnibar_overlay_bridge.mm')
  const tabSearchNative = source('native/macos-tab-search-popover/src/tab_search_popover_bridge.mm')
  const tabTearoutNative = source('native/macos-tab-tearout-preview/src/tab_tearout_preview_bridge.mm')

  assert.match(nativeAppearance, /nativeTheme\.shouldUseDarkColors/)
  assert.match(nativeAppearance, /getNativeAppearanceForWindow/)
  assert.match(nativeAppearance, /getPrivateBrowsingProfile\(profileId\)/)
  assert.match(nativeAppearance, /return 'dark'/)
  assert.match(omnibarMain, /getNativeAppearanceForWindow\(sourceWindow\)/)
  assert.match(tabSearchMain, /getNativeAppearanceForWindow\(sourceWindow\)/)
  assert.match(splitWithTabMain, /getNativeAppearanceForWindow\(sourceWindow\)/)
  assert.match(tabTearoutMain, /getSessionAppearance\(session\)/)
  assert.match(tabTearoutMain, /getNativeAppearanceForWindow\(sourceWindow\)/)

  assert.match(omnibarNative, /OmnibarPayloadUsesDarkAppearance/)
  assert.match(omnibarNative, /OmnibarAdaptiveColor/)
  assert.match(omnibarNative, /NSAppearanceNameDarkAqua/)
  assert.match(omnibarNative, /self\.panel\.appearance = overlayAppearance/)
  assert.match(omnibarNative, /kOmnibarInputFontSize = 15\.0/)
  assert.match(omnibarNative, /NSFontAttributeName: self\.textField\.font/)
  assert.match(tabSearchNative, /AppearanceForPayload/)
  assert.match(tabSearchNative, /\[menu respondsToSelector:@selector\(setAppearance:\)\]/)
  assert.match(tabSearchNative, /\[\(id\)menu setAppearance:appearance\]/)
  assert.match(tabTearoutNative, /kAppearanceKey/)
  assert.match(tabTearoutNative, /NativeAppearanceForPayload/)
  assert.match(tabTearoutNative, /\[view setDarkMode:PayloadUsesDarkAppearance\(session\.lastPayload\)\]/)
  assert.match(tabTearoutNative, /panel\.appearance = appearance/)
})

test('internal pages receive theme and private profile state', () => {
  const chatBridge = source('src/renderer/features/tabs/hooks/use-chat-internal-page-bridge.ts')
  const profileBridge = source('src/renderer/features/tabs/hooks/use-profile-color-bridge.ts')
  const theme = source('src/renderer/lib/internal-pages/theme.ts')
  const chatPage = source('src/renderer/internal-pages/chat/main.tsx')
  const newtabAccent = source('src/renderer/internal-pages/newtab/use-newtab-accent-sync.ts')
  const haloColor = source('src/renderer/internal-pages/newtab/helpers/halo-color.ts')
  const styles = source('src/renderer/shared/styles/browser-shell.css')

  assert.match(chatBridge, /postThemeToInternalPage/)
  assert.match(chatBridge, /subscribeToNewtabReady/)
  assert.match(chatBridge, /theme:changed/)
  assert.match(chatBridge, /forceTheme: privateBrowsing \? 'dark' : undefined/)
  assert.match(profileBridge, /offTheRecord: currentProfile\?\.offTheRecord === true/)
  assert.match(profileBridge, /subscribeToNewtabReady/)
  assert.match(profileBridge, /profiles:updated/)

  assert.match(theme, /applyInternalPageTheme/)
  assert.match(theme, /applyInternalPagePrivateState/)
  assert.match(theme, /persistInternalPageAppearance/)
  assert.match(theme, /sol:internal-page:appearance:v1/)
  assert.match(theme, /dataset\.privateBrowsing/)
  assert.match(chatPage, /profiles:updated/)
  assert.match(chatPage, /applyInternalPagePrivateState/)
  assert.match(chatPage, /persistInternalPageAppearance\(\{ colorHex \}\)/)
  assert.match(newtabAccent, /offTheRecord/)
  assert.match(newtabAccent, /applyInternalPagePrivateState/)
  assert.match(haloColor, /DEFAULT_HALO_HEX = '#7BD3A0'/)
  assert.match(styles, /:root\[data-private-browsing='true'\]/)
  assert.match(styles, /:root\[data-page='newtab'\]\[data-private-browsing='true'\]/)
  assert.match(styles, /--newtab-halo-rgb:\s*123,\s*211,\s*160;/)
})
