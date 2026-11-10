import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import {
  nextThemePreferenceForToggle,
  normalizeThemePreference,
  resolveAppearanceSnapshotForMode,
  resolveEffectiveTheme,
} from '../../src/renderer/shared/hooks/use-appearance.ts'
import {
  commitAppearanceToRegisteredInternalPages,
  registerInternalPageAppearanceSurface,
} from '../../src/renderer/shared/appearance/internal-page-appearance-registry.ts'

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
  const globalLight = {
    preference: 'light' as const,
    resolvedTheme: 'light' as const,
    revision: 1,
  }
  assert.deepEqual(resolveAppearanceSnapshotForMode(globalLight, 'standard'), globalLight)
  assert.deepEqual(resolveAppearanceSnapshotForMode(globalLight, 'private'), {
    ...globalLight,
    resolvedTheme: 'dark',
  })

  assert.equal(nextThemePreferenceForToggle('dark'), 'light')
  assert.equal(nextThemePreferenceForToggle('light'), 'dark')
})

test('registered internal pages receive the appearance commit synchronously', () => {
  const messages: unknown[] = []
  const surface = {
    id: 42,
    sendToInternalPage(channel: string, payload?: unknown) {
      if (channel === 'theme:changed') messages.push(payload)
    },
  }
  const unregister = registerInternalPageAppearanceSurface(surface)
  commitAppearanceToRegisteredInternalPages({
    preference: 'light',
    resolvedTheme: 'light',
    revision: 1,
  })
  assert.deepEqual(messages, [{
    preference: 'light',
    resolvedTheme: 'light',
    revision: 1,
  }])
  unregister()
  commitAppearanceToRegisteredInternalPages({
    preference: 'dark',
    resolvedTheme: 'dark',
    revision: 2,
  })
  assert.equal(messages.length, 1)
})

test('renderer appearance wiring uses persisted settings and private root state', () => {
  const hook = source('src/renderer/shared/hooks/use-appearance.ts')
  const store = source('src/renderer/shared/appearance/renderer-appearance-store.ts')
  const applicationService = source(
    'src/renderer/shared/appearance/renderer-appearance-application-service.ts',
  )
  const app = source('src/renderer/app/App.tsx')
  const nativeHostApp = source('src/renderer/app/native-browser-host-app.tsx')
  const rendererBaseProviders = source('src/renderer/app/browser-renderer-base-providers.tsx')
  const rendererMain = source('src/renderer/main.tsx')
  const framePresentation = source('src/renderer/app/browser-window-frame-presentation.ts')
  const main = source('src/main/index.ts')
  const controller = source('src/main/features/appearance/appearance-controller.ts')
  const contracts = source('src/shared/appearance/contracts.ts')
  const profileFrameStyle = source('src/renderer/features/profiles/lib/profile-frame-style.ts')
  const styles = source('src/renderer/shared/styles/browser-shell.css')
  const profilesContext = source('src/renderer/features/profiles/context/profiles-context.tsx')
  const profileActions = source('src/renderer/features/profiles/lib/profile-window-actions.ts')
  const profilePreload = source('src/preload/features/profiles/api.ts')
  const profileIpc = source('src/main/features/profiles/ipc/register-profile-ipc.ts')

  assert.match(store, /getSettingsPreferences\(\)/)
  assert.match(store, /onSettingsPreferencesUpdated/)
  assert.match(store, /updateSettingsPreferences\(\{ themePreference: preference \}\)/)
  assert.match(store, /parseAppearanceSnapshot\(preferences\?\.appearanceSnapshot\)/)
  assert.match(hook, /useSyncExternalStore\(/)
  assert.match(hook, /rendererAppearanceStore/)
  assert.match(applicationService, /root\.classList\.toggle\('dark', snapshot\.resolvedTheme === 'dark'\)/)
  assert.match(applicationService, /root\.setAttribute\('data-theme', snapshot\.resolvedTheme\)/)
  assert.match(applicationService, /root\.setAttribute\('data-theme-preference', snapshot\.preference\)/)
  assert.match(applicationService, /data-theme-switching/)
  assert.match(applicationService, /commitAppearanceToRegisteredInternalPages\(snapshot\)/)
  assert.match(applicationService, /resolveAppearanceSnapshotForMode/)
  assert.match(rendererMain, /initializeWindowRendererAppearanceApplication\(\)/)
  assert.match(hook, /AppearanceContext\.Provider/)

  assert.match(rendererBaseProviders, /AppearanceProvider/)
  assert.match(rendererBaseProviders, /<AppearanceProvider mode=/)
  assert.doesNotMatch(app, /function useDarkMode\(/)
  assert.match(framePresentation, /import \{ buildProfileFrameStyle \} from '@renderer\/features\/profiles\/lib\/profile-frame-style'/)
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
  assert.match(framePresentation, /privateBrowsing: currentProfile\?\.offTheRecord === true/)
  assert.match(app, /data-private-browsing=\{privateBrowsing \? 'true' : 'false'\}/)
  assert.match(nativeHostApp, /data-private-browsing=\{privateBrowsing \? 'true' : 'false'\}/)
  assert.match(app, /ActivePageTintFrameSync enabled=\{!isStandaloneWindow && !isSidebar && !privateBrowsing\}/)
  assert.match(rendererBaseProviders, /mode=\{currentProfile\?\.offTheRecord === true \? 'private' : 'standard'\}/)
  assert.doesNotMatch(nativeHostApp, /BrowserRendererBaseProviders/)
  assert.doesNotMatch(app, /forceTheme/)
  assert.match(profilesContext, /rendererProfilesStore/)
  assert.match(profilesContext, /useSyncExternalStore\(/)
  assert.match(profileActions, /window\.browserShell\.profiles\.getCurrentProfileSync\(\)/)
  assert.match(profilePreload, /ipcRenderer\.sendSync\(PROFILE_CURRENT_SYNC_CHANNEL\)/)
  assert.match(profileIpc, /ipcMain\.on\(PROFILE_CURRENT_SYNC_CHANNEL/)
  assert.match(main, /getNativeAppearanceForWindow\(window\) === 'dark'/)
  assert.match(styles, /@custom-variant dark \(&:where\(\.dark, \.dark \*\)\);/)

  assert.match(main, /initializeAppearanceController\(\)/)
  assert.match(main, /onAppearanceSnapshotChanged/)
  assert.match(controller, /nativeTheme\.themeSource = preference/)
  assert.match(controller, /nativeTheme\.shouldUseDarkColors/)
  assert.match(controller, /revision: \+\+revision/)
  assert.match(controller, /nativeTheme\.on\('updated', handleNativeThemeUpdated\)/)
  assert.match(contracts, /preference: ThemePreference/)
  assert.match(contracts, /resolvedTheme: ResolvedTheme/)
  assert.match(contracts, /revision: number/)
})

test('native settings expose an Account Appearance menu backed by themePreference without a General tab', () => {
  const registry = source('src/shared/settings/registry.ts')
  const snapshot = source('src/main/features/settings/settings-snapshot-builder.ts')
  const router = source('src/main/features/settings/settings-router.ts')
  const account = source('native/macos-settings/src/controllers/render_account.inc.mm')
  const lifecycle = source('native/macos-settings/src/controllers/lifecycle/snapshot_lifecycle.inc.mm')
  const nativeBridge = source('src/main/features/settings/native-settings-bridge.ts')
  const types = source('src/shared/settings/types.ts')

  assert.match(registry, /\{ id: 'account', label: 'Account', icon: 'account' \}/)
  assert.doesNotMatch(registry, /id: 'general'/)
  assert.match(snapshot, /const NATIVE_TOOLBAR_SECTION_ORDER[\s\S]*'account',\s+'sync',\s+'tabs'/)
  assert.doesNotMatch(snapshot, /'general'/)
  assert.match(snapshot, /case 'account':[\s\S]*rows: \[[\s\S]*sectionHeader\('appearance-header', 'Appearance'\)[\s\S]*infoRow\('theme-preference', 'Appearance'[\s\S]*buildThemePreferenceMenuOptions/)
  assert.match(account, /NSDictionary\* appearanceRow = RowWithId\(rows, @"theme-preference"\)/)
  assert.match(account, /popup\.action = @selector\(settingsPopupSelectionChanged:\)/)
  assert.match(account, /settingsMenuIconImageForOption:option label:optionLabel/)
  assert.match(snapshot, /key: 'themePreference' as const/)
  assert.match(snapshot, /systemSymbol: 'circle\.lefthalf\.filled'/)
  assert.match(router, /action\.key === 'themePreference'[\s\S]*setAppearancePreference\(action\.value\)/)
  assert.match(nativeBridge, /updateAppearance: \(appearance: AppearanceSnapshot\) => boolean/)
  assert.match(nativeBridge, /mod\.updateSettingsAppearance\(JSON\.stringify\(appearance\)\)/)
  assert.match(lifecycle, /updateAppearanceWithJson:/)
  assert.match(lifecycle, /DictionaryValue\(self\.snapshot, @"resolvedAppearance"\)/)
  assert.match(lifecycle, /NSAppearanceNameDarkAqua/)
  assert.match(lifecycle, /NSAppearanceNameAqua/)
  assert.doesNotMatch(lifecycle, /self\.window\.appearance = nil/)
  const appearanceUpdate = lifecycle.slice(
    lifecycle.indexOf('- (BOOL)updateAppearanceWithJson:'),
    lifecycle.indexOf('- (BOOL)showWithSnapshotJson:'),
  )
  assert.match(appearanceUpdate, /selectAppearancePopupPreference:preference/)
  assert.match(appearanceUpdate, /refreshAccountAppearanceSurfaces/)
  assert.doesNotMatch(appearanceUpdate, /rebuildToolbar/)
  assert.doesNotMatch(appearanceUpdate, /rebuildPaneContent/)
  assert.match(account, /self\.appearancePopup = popup/)
  assert.match(account, /refreshAccountAppearanceSurfaces/)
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

test('browser import flow text and titles stay NUX-styled across appearances', () => {
  const drawing = source('native/macos-settings/src/common/drawing.inc.mm')
  const nuxFonts = source('native/macos-settings/src/ui/nux_fonts.inc.mm')
  const dialog = source('native/macos-settings/src/controllers/dialogs/browser_import_dialog_window.inc.mm')
  const helper = source('native/macos-settings/src/dialogs/browser-import/dialog_helper_core.inc.mm')
  const profileSelection = source('native/macos-settings/src/dialogs/browser-import/profile_selection.inc.mm')
  const arcSpaces = source('native/macos-settings/src/dialogs/browser-import/arc_spaces.inc.mm')
  const safariAndProgress = source('native/macos-settings/src/dialogs/browser-import/safari_and_progress.inc.mm')
  const sourcePicker = dialog.slice(dialog.indexOf('NSTextField* sourceTitle'), dialog.indexOf('NSButton* nextButton'))
  const sourcePickerCards = dialog.slice(dialog.indexOf('NSScrollView* browserScroll'), dialog.indexOf('NSButton* nextButton'))
  const importFlowSources = [dialog, helper, profileSelection, arcSpaces, safariAndProgress]

  assert.match(drawing, /BrowserImportLightPrimaryTextColor\(void\)[\s\S]*?HexColor\(0x1D1D1F\)/)
  assert.match(drawing, /BrowserImportLightSecondaryTextColor\(void\)[\s\S]*?HexColor\(0x6C6C70\)/)
  assert.match(nuxFonts, /BrowserImportRegisterDisplayFont\(void\)[\s\S]*?@"fk\/FKGroteskTrial-Regular\.otf"/)
  assert.match(nuxFonts, /@"fk\/FKGroteskTrial-Medium\.otf"/)
  assert.match(nuxFonts, /@"fk\/FKRasterRomanCompactTrial-Blended\.otf"/)
  assert.match(nuxFonts, /@"dm-mono\/dm-mono-400\.ttf"/)
  assert.match(nuxFonts, /BrowserImportDisplayTitleFont\(CGFloat size, NSFontWeight weight\)[\s\S]*?RadiusNuxScreenTitleFont\(YES, size, weight\)/)
  assert.match(nuxFonts, /BrowserImportDisplayTitleText\(NSString\* string\)[\s\S]*?RadiusNuxScreenTitleText\(YES, string\)/)
  assert.match(dialog, /BrowserImportRegisterDisplayFont\(\)/)
  assert.match(dialog, /sourceTitle = \[NSTextField labelWithString:BrowserImportDisplayTitleText\(@"Bring your workspace with you"\)\]/)
  assert.match(dialog, /sourceBodyText = \[NSString stringWithFormat:@"Import tabs, profiles, bookmarks, passwords, and history from your current browser so %@ feels familiar right away\.", targetAppName\]/)
  assert.match(dialog, /passwordTitle = \[NSTextField labelWithString:BrowserImportDisplayTitleText\(@"Import your passwords"\)\]/)
  assert.match(dialog, /passwordIntro = \[NSTextField wrappingLabelWithString:\[NSString stringWithFormat:@"Bring over the passwords saved in your browser\. They stay secure on this device; %@ won't upload or view them\.", importAppName\]\]/)
  assert.match(profileSelection, /title = \[NSTextField labelWithString:@"Import from browser"\]/)
  assert.match(profileSelection, /title\.font = RadiusNuxSansFont\(23, NSFontWeightSemibold\)/)
  assert.match(profileSelection, /self\.profileSelectionTitle\.stringValue = \[NSString stringWithFormat:@"Import from %@", browserName\]/)
  assert.match(profileSelection, /self\.profileSelectionSubtitle\.stringValue = \[NSString stringWithFormat:@"Choose which profiles to bring into %@\.", self\.targetAppName \?: @"Radius"\]/)
  assert.match(profileSelection, /title = \[NSTextField labelWithString:@"Overwrite existing profile\?"\]/)
  assert.doesNotMatch(profileSelection, /BrowserImportDisplayTitle(?:Text|Font)/)
  assert.match(arcSpaces, /title = \[NSTextField labelWithString:BrowserImportDisplayTitleText\(@"Select spaces to import"\)\]/)
  assert.match(arcSpaces, /subtitleText = \[NSString stringWithFormat:@"Bring Arc spaces, tabs, and folders into %@\.", self\.targetAppName \?: @"Radius"\]/)
  assert.match(safariAndProgress, /title = \[NSTextField labelWithString:BrowserImportDisplayTitleText\(@"Import from Safari"\)\]/)
  assert.match(safariAndProgress, /introText = \[NSString stringWithFormat:@"Open Safari, export your browsing data, and bring passwords, history, and bookmarks into %@\.", self\.targetAppName \?: @"Radius"\]/)
  assert.match(safariAndProgress, /intro = \[NSTextField wrappingLabelWithString:introText\]/)
  assert.match(safariAndProgress, /title = \[NSTextField labelWithString:BrowserImportDisplayTitleText\(\[NSString stringWithFormat:@"Importing from %@", browserName\]\)\]/)
  assert.match(dialog, /sourceTitle\.textColor = BrowserImportLightPrimaryTextColor\(\)/)
  assert.match(dialog, /sourceBody\.textColor = BrowserImportLightSecondaryTextColor\(\)/)
  assert.match(dialog, /browserLabel\.textColor = BrowserImportLightPrimaryTextColor\(\)/)
  assert.match(dialog, /profileLabel\.textColor = BrowserImportLightSecondaryTextColor\(\)/)
  assert.match(dialog, /profileButton\.contentTintColor = BrowserImportLightSecondaryTextColor\(\)/)
  assert.match(helper, /button\.contentTintColor = BrowserImportLightSecondaryTextColor\(\)/)
  assert.match(helper, /button\.attributedTitle = \[\[NSAttributedString alloc\] initWithString:button\.title[\s\S]*?NSForegroundColorAttributeName : BrowserImportLightSecondaryTextColor\(\)/)
  assert.match(profileSelection, /title\.textColor = BrowserImportLightPrimaryTextColor\(\)/)
  assert.match(profileSelection, /subtitle\.textColor = BrowserImportLightSecondaryTextColor\(\)/)
  assert.match(profileSelection, /nameLabel\.textColor = BrowserImportLightPrimaryTextColor\(\)/)
  assert.match(profileSelection, /detailLabel\.textColor = BrowserImportLightSecondaryTextColor\(\)/)
  assert.match(profileSelection, /addNewButton\.contentTintColor = BrowserImportLightSecondaryTextColor\(\)/)
  assert.match(arcSpaces, /title\.textColor = BrowserImportLightPrimaryTextColor\(\)/)
  assert.match(arcSpaces, /subtitle\.textColor = BrowserImportLightSecondaryTextColor\(\)/)
  assert.match(arcSpaces, /skipButton\.contentTintColor = BrowserImportLightSecondaryTextColor\(\)/)
  assert.match(arcSpaces, /backButton\.contentTintColor = BrowserImportLightSecondaryTextColor\(\)/)
  assert.match(safariAndProgress, /title\.textColor = BrowserImportLightPrimaryTextColor\(\)/)
  assert.match(safariAndProgress, /intro\.textColor = BrowserImportLightSecondaryTextColor\(\)/)
  assert.match(safariAndProgress, /labelField\.textColor = BrowserImportLightPrimaryTextColor\(\)/)
  assert.match(safariAndProgress, /status\.textColor = BrowserImportLightSecondaryTextColor\(\)/)
  assert.match(sourcePickerCards, /manualPasswordLabel\.textColor = HexColor\(0x5C5C61\)/)
  assert.doesNotMatch(sourcePicker, /sourceTitle\.textColor = \[NSColor labelColor\]/)
  assert.doesNotMatch(sourcePicker, /sourceBody\.textColor = \[NSColor secondaryLabelColor\]/)
  assert.doesNotMatch(sourcePickerCards, /browserLabel\.textColor = \[NSColor labelColor\]/)
  assert.doesNotMatch(sourcePickerCards, /profileLabel\.textColor = \[NSColor secondaryLabelColor\]/)
  assert.doesNotMatch(sourcePickerCards, /profileButton\.contentTintColor = \[NSColor secondaryLabelColor\]/)
  for (const importFlowSource of importFlowSources) {
    assert.doesNotMatch(importFlowSource, /\[NSFont (?:systemFontOfSize|monospacedSystemFontOfSize|boldSystemFontOfSize):/)
    assert.doesNotMatch(importFlowSource, /\[NSColor (?:labelColor|secondaryLabelColor|tertiaryLabelColor)\]/)
    assert.doesNotMatch(importFlowSource, /NSColor\.(?:labelColor|secondaryLabelColor|tertiaryLabelColor)/)
    assert.doesNotMatch(importFlowSource, /NSForegroundColorAttributeName : \[NSColor (?:labelColor|secondaryLabelColor|tertiaryLabelColor)\]/)
  }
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
  assert.match(omnibarNative, /kOmnibarInputFontSize = 13\.0/)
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
  const chatBridge = source('src/renderer/features/tabs/runtime/renderer-chat-internal-page-runtime.ts')
  const chatRuntime = source('src/renderer/features/tabs/runtime/renderer-chat-internal-page-runtime-service.ts')
  const chatCommandBridge = source('src/renderer/features/tabs/hooks/chat-command-bridge.ts')
  const appearanceRegistry = source('src/renderer/shared/appearance/internal-page-appearance-registry.ts')
  const profileBridge = source('src/renderer/features/profiles/renderer-internal-page-profile-service.ts')
  const theme = source('src/renderer/lib/internal-pages/theme.ts')
  const chatPage = source('src/renderer/internal-pages/chat/main.tsx')
  const newtabAccent = source('src/renderer/internal-pages/newtab/use-newtab-accent-sync.ts')
  const haloColor = source('src/renderer/internal-pages/newtab/helpers/halo-color.ts')
  const styles = source('src/renderer/shared/styles/browser-shell.css')

  assert.match(chatBridge, /registerInternalPageAppearanceSurface/)
  assert.match(chatBridge, /postLatestAppearanceToInternalPage/)
  assert.match(chatBridge, /subscribeToNewtabReady/)
  assert.doesNotMatch(chatBridge, /React\./)
  assert.match(chatRuntime, /resolveAppearanceSnapshotForMode/)
  assert.match(chatRuntime, /internalPageProfilePayload\(currentProfile\)/)
  assert.match(chatCommandBridge, /postAppearanceToInternalPage/)
  assert.match(appearanceRegistry, /commitAppearanceToRegisteredInternalPages/)
  assert.match(appearanceRegistry, /postAppearanceToInternalPage/)
  assert.match(appearanceRegistry, /'theme:changed'/)
  assert.doesNotMatch(chatBridge, /forceTheme/)
  assert.match(profileBridge, /offTheRecord: currentProfile\?\.offTheRecord === true/)
  assert.match(profileBridge, /subscribeToNewtabReady/)
  assert.match(profileBridge, /profiles:updated/)

  assert.match(theme, /applyInternalPageAppearance/)
  assert.match(theme, /parseAppearanceSnapshot/)
  assert.match(theme, /latestAppearanceRevision/)
  assert.match(theme, /applyInternalPagePrivateState/)
  assert.match(theme, /resolveInternalPageTheme/)
  assert.match(theme, /return offTheRecord \? 'dark' : requestedTheme/)
  assert.match(theme, /persistInternalPageAppearance/)
  assert.match(theme, /radius:internal-page:appearance:v1/)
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
  assert.match(styles, /:root\[data-theme-switching='true'\] \*::before/)
  assert.match(styles, /animation-duration: 0s !important/)
})
