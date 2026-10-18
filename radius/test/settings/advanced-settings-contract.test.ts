import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

function readSourceTree(directory: string): string {
  const chunks: string[] = []

  function collectSources(currentDirectory: string): void {
    for (const entry of readdirSync(currentDirectory).sort()) {
      const fullPath = join(currentDirectory, entry)
      if (statSync(fullPath).isDirectory()) {
        collectSources(fullPath)
      } else if (entry.endsWith('.mm')) {
        chunks.push(readFileSync(fullPath, 'utf8'))
      }
    }
  }

  collectSources(directory)
  return chunks.join('\n')
}

const SETTINGS_SNAPSHOT_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/features/settings/settings-snapshot-builder.ts'),
  'utf8',
)
const SETTINGS_ROUTER_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/features/settings/settings-router.ts'),
  'utf8',
)
const SETTINGS_PRESENTER_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/features/settings/settings-presenter.ts'),
  'utf8',
)
const SETTINGS_PREFERENCES_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/features/settings/settings-preferences-store.ts'),
  'utf8',
)
const NATIVE_CHAT_AGENT_UI_STATE_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/features/settings/native-chat-agent-ui-state.ts'),
  'utf8',
)
const AGENT_AUTH_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/lib/agent-auth/agent-auth-service.ts'),
  'utf8',
)
const PI_AUTH_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/lib/pi/pi-auth.ts'),
  'utf8',
)
const MAIN_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/index.ts'),
  'utf8',
)
const UPDATE_CONTROLLER_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/lib/updates/update-controller.ts'),
  'utf8',
)
const PI_INFERENCE_PROVIDERS_SOURCE = readFileSync(
  join(process.cwd(), 'src/shared/pi/inference-providers.ts'),
  'utf8',
)
const SETTINGS_TYPES_SOURCE = readFileSync(
  join(process.cwd(), 'src/shared/settings/types.ts'),
  'utf8',
)
const SETTINGS_REGISTRY_SOURCE = readFileSync(
  join(process.cwd(), 'src/shared/settings/registry.ts'),
  'utf8',
)
const HARNESS_SETTINGS_CATALOG_SOURCE = readFileSync(
  join(process.cwd(), 'src/shared/agent-runtime/harness-settings-catalog.ts'),
  'utf8',
)
const BUNDLED_AGENT_HARNESSES_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/extensions/agent-harnesses/bundled.ts'),
  'utf8',
)
const CODEX_HARNESS_CONFIG_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/extensions/agent-harnesses/codex/config.toml'),
  'utf8',
)
const CODEX_HARNESS_CONFIG_GENERATED_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/extensions/agent-harnesses/codex/config.generated.ts'),
  'utf8',
)
const AGENT_HARNESS_README_SOURCE = readFileSync(
  join(process.cwd(), 'src/main/extensions/agent-harnesses/README.md'),
  'utf8',
)
const NATIVE_SETTINGS_SOURCE = readSourceTree(join(process.cwd(), 'native/macos-settings/src'))
const NATIVE_CHAT_RENDER_SOURCE = readFileSync(
  join(process.cwd(), 'native/macos-settings/src/controllers/render_chat.inc.mm'),
  'utf8',
)

test('native settings expose a WorkOS account pane first', () => {
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /const NATIVE_TOOLBAR_SECTION_ORDER[\s\S]*'account'[\s\S]*'tabs'[\s\S]*'privacy'[\s\S]*'profiles'[\s\S]*'chat'[\s\S]*'shortcuts'[\s\S]*'advanced'[\s\S]*'about'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /case 'account':[\s\S]*kind: 'account'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /const accountTitle = workOSAuthSession\.authenticated && workOSAuthSession\.user[\s\S]*getWorkOSAuthUserFirstName\(workOSAuthSession\.user\)/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /title: accountTitle/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /id: 'user-id'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /getWorkOSAuthSession/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /radius-workos-auth:\/\/callback/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /actionPayload: \{ type: 'connect-workos-auth', screenHint: 'sign-in' \}/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /id: 'name',\s+label: 'Name',\s+value: getWorkOSAuthUserDisplayName\(workOSAuthSession\.user\),\s+buttonLabel: '',/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /id: 'email',\s+label: 'Email',\s+value: workOSAuthSession\.user\.email,\s+buttonLabel: '',/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /id: 'name',\s+label: 'Name',[\s\S]{0,240}disconnect-workos-auth/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /case 'connect-workos-auth':/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /case 'disconnect-workos-auth':/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /function closeMacPresenterAfterAccountSignOut\(\): void[\s\S]*clearTimeout\(macRefreshTimer\)[\s\S]*macPresenter\?\.close\(\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /case 'disconnect-workos-auth':[\s\S]*signOutOfWorkOSAuth\(\)[\s\S]*closeMacPresenterAfterAccountSignOut\(\)/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /- \(void\)renderAccountPane:\(NSDictionary\*\)pane/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /\[self renderAccountPane:pane\]/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /NSUInteger rowCount = fields\.count > 0 \? fields\.count : fallbackLabels\.count;/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /NSArray<NSString\*>\* fallbackButtons = @\[ @"", @"", @"Change\.\.\." \];/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /NSButton\* signOutButton = \[self makeButton:@"Sign Out" action:@selector\(performNativeRowAction:\)\]/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /@"type" : @"disconnect-workos-auth"/,
  )
})
test('advanced settings omit removed rows', () => {
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('preferred-editor', 'Default IDE'/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /case 'advanced':[\s\S]{0,1200}bookmark-bar-visibility/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('clone-directory', 'Default Clone Directory'/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /sectionHeader\('preferences-header', 'Preferences'\)/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('next-overlay', 'Suppress Next\.js Error Overlay'/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('devtools-mode', 'Popout DevTools Window'/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /sectionHeader\('beta-header', 'Beta Features'\)/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('arrow-keys-move', 'Arrow Keys Move Selected Element'/,
  )
})

test('tabs settings disable top-of-window layout as coming soon', () => {
  assert.match(
    SETTINGS_PREFERENCES_SOURCE,
    /bookmarkBarVisibility: 'newtab'/,
  )
  assert.match(
    SETTINGS_PREFERENCES_SOURCE,
    /function parseBookmarkBarVisibilityPreference\(value: unknown\)/,
  )
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /export type BookmarkBarVisibilityPreference = 'always' \| 'newtab' \| 'never'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /id: 'top-of-window',\s+label: 'Top of Window',\s+imagePath: resolveBrowserShellAssetPath\('settings\/tabs\/top_window_tabs\.png'\),\s+disabled: true,\s+badgeLabel: 'Coming soon',/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /id: 'top-of-window'[\s\S]{0,320}value: 'top-of-window'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /id: 'sidebar',\s+label: 'Sidebar'[\s\S]*?actionPayload: \{\s+type: 'update-preference',\s+key: 'tabLayout',\s+value: 'sidebar'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /case 'tabs':[\s\S]*rows: \[[\s\S]*infoRow\('bookmark-bar-visibility', 'Show Bookmarks Bar'[\s\S]*menuOptions: buildBookmarkBarVisibilityMenuOptions\(preferences\.bookmarkBarVisibility\)/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /case 'tabs':[\s\S]{0,1400}sectionHeader\('tabs-bookmarks-header', 'Bookmarks'\)/,
  )
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /disabled\?: boolean[\s\S]*badgeLabel\?: string/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /if \(actionPayload && !isDisabled\)/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /badgeLabel\.length > 0[\s\S]*labelWithString:badgeLabel/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /NSArray\* rows = NativeArray\(DictionaryValue\(pane, @"rows"\)\) \?: @\[\];/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /CGFloat rowsY = y \+ maxOptionHeight \+ 8\.0;/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /CGFloat cardWidth = MIN\(totalWidth, MAX\(280\.0, paneWidth - 40\.0\)\);/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /CGFloat rowHeight = 34\.0;/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /BOOL hasSectionTitle = title\.length > 0;/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /CGFloat rowPaddingH = hasSectionTitle \? cardPaddingH : 0\.0;/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /currentRowHeight = MAX\(rowHeight, 2\.0 \+ \(22\.0 \* menuOptions\.count\)\);/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /CGFloat previewColumnX = previewStartX - cardX;/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /CGFloat firstPreviewRight = previewColumnX \+ previewWidth;/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /CGFloat secondPreviewX = firstPreviewRight \+ previewGap;/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /CGFloat topRadioY = rowY \+ \(\(menuOptions\.count - 1\) \* radioLineHeight\);/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /NSString\* labelWithColon = \[label hasSuffix:@":"\] \? label : \[label stringByAppendingString:@":"\];/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /labelField\.font = \[NSFont systemFontOfSize:13 weight:NSFontWeightSemibold\];/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /labelField\.textColor = \[NSColor secondaryLabelColor\];/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /labelField\.alignment = NSTextAlignmentLeft;/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /NSMakeRect\(rowPaddingH, topRadioY \+ 2\.0, firstPreviewRight - rowPaddingH, 18\.0\);/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /NSButton\* radio = \[NSButton radioButtonWithTitle:optionLabel[\s\S]*action:@selector\(performNativeRowAction:\)\]/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /CGFloat radioX = secondPreviewX;/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /CGFloat radioY = rowY \+ \(\(menuOptions\.count - 1 - optionIndex\) \* radioLineHeight\);/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /radio\.state =[\s\S]*NSControlStateValueOn[\s\S]*NSControlStateValueOff;/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /objc_setAssociatedObject\(\s+radio,\s+kActionPayloadKey,\s+optionActionPayload,\s+OBJC_ASSOCIATION_RETAIN_NONATOMIC\);/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /if \(hasSectionTitle\) \{\s+card\.wantsLayer = YES;[\s\S]*card\.layer\.borderWidth = 1\.0;/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /settingsPopupSelectionChanged:/,
  )
})

test('info settings expose app version and update channel dropdown', () => {
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /const NATIVE_TOOLBAR_SECTION_ORDER[\s\S]*'advanced',\s+'about',/,
  )
  assert.match(
    SETTINGS_REGISTRY_SOURCE,
    /\{ id: 'about', label: 'Info', paneId: 'about', icon: 'info\.circle' \}/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /case 'about':/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('app-version', 'Version'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('update-channel', 'Channel'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /const effectiveUpdateChannel = updateState\.requestedChannel/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /menuOptions: buildUpdateChannelMenuOptions\(effectiveUpdateChannel\)/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /buildUpdateChannelMenuOptions\(preferences\.updateChannel\)/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /getBrowserShellUpdateChannelOptions/,
  )
  assert.match(
    UPDATE_CONTROLLER_SOURCE,
    /releaseKitUpdates\.getChannelOptions\(\)/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /id: 'beta', label: 'Beta'/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /id: 'internal', label: 'Internal'/,
  )
})

test('info settings suppress update failure alerts', () => {
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /runBrowserShellNativeUpdateAction\(\{ expectedAction: action.type, showNativePrompt: false \}\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /setBrowserShellUpdateChannel\(action\.channel, \{ showNativePrompt: false \}\)/,
  )
  assert.match(
    UPDATE_CONTROLLER_SOURCE,
    /showNativePrompt\?: boolean/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /updateError/,
  )
  assert.doesNotMatch(
    SETTINGS_ROUTER_SOURCE,
    /setNativeSettingsUpdateError|formatInlineUpdateError/,
  )
})

test('renderer settings route update channel changes through the updater controller', () => {
  assert.match(
    MAIN_SOURCE,
    /'browser-shell:settings:update-preferences', async/,
  )
  assert.match(
    MAIN_SOURCE,
    /applySettingsPreferenceUpdates\(updates\)/,
  )
  assert.match(
    MAIN_SOURCE,
    /setBrowserShellUpdateChannel\(updateChannel, \{ showNativePrompt: false \}\)/,
  )
  assert.doesNotMatch(
    MAIN_SOURCE,
    /updateNativeSettingsPreferences\(updates\)/,
  )
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /\| \{ type: 'set-update-channel'; channel: DesktopUpdateChannel \}/,
  )
  assert.doesNotMatch(
    SETTINGS_TYPES_SOURCE,
    /\| 'updateChannel'/,
  )
})

test('info settings show real update actions and feedback without synthetic success timers', () => {
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /buttonLabel: updatePresentation.buttonLabel/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /statusAccessory: updatePresentation.statusAccessory/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /reserveStatusAccessory: true/,
  )
  assert.doesNotMatch(
    SETTINGS_ROUTER_SOURCE,
    /SETTINGS_UPDATE_MIN_LOADING_MS/,
  )
  assert.doesNotMatch(
    SETTINGS_ROUTER_SOURCE,
    /SETTINGS_UPDATE_CHECKMARK_MS/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /shouldReserveStatusAccessory = reserveStatusAccessory \|\| hasStatusAccessory/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /checkmark\.circle\.fill/,
  )
})

test('native settings refreshes preserve focus for in-panel actions', () => {
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /type SettingsWindowRefreshBehavior = \{[\s\S]*preserveFocus\?: boolean[\s\S]*harnessAuthMode\?: 'cached' \| 'refresh'[\s\S]*refresh\(options\?: SettingsWindowShowOptions, behavior\?: SettingsWindowRefreshBehavior\): unknown/,
  )
  assert.match(
    SETTINGS_PRESENTER_SOURCE,
    /if \(behavior\?\.preserveFocus && !this\.deps\.bridge\.focusWindow\(\)\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /let macRefreshPreserveFocus = false/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /activeNativeActionPreservesSettingsFocus/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /macRefreshPreserveFocus \|\|= options\.preserveFocus === true \|\| activeNativeActionPreservesSettingsFocus/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /macRefreshHarnessAuthMode[\s\S]*macPresenter\?\.refresh\(latestMacOptions, \{ preserveFocus, harnessAuthMode \}\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /function shouldPreserveSettingsFocusAfterAction\(action: NativeSettingsAction\): boolean[\s\S]*case 'open-url':[\s\S]*case 'open-provider-config':[\s\S]*case 'open-profile-url':[\s\S]*return false[\s\S]*default:[\s\S]*return true/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /case 'check-for-updates':[\s\S]*case 'download-update':[\s\S]*case 'install-update':[\s\S]*runBrowserShellNativeUpdateAction\(\{ expectedAction: action.type, showNativePrompt: false \}\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /finally \{[\s\S]*activeNativeActionPreservesSettingsFocus = previousPreserveSettingsFocus[\s\S]*if \(preserveSettingsFocus\) \{[\s\S]*focusMacPresenter\(\)/,
  )
})

test('native settings opens before slow harness auth probes finish', () => {
  assert.match(
    SETTINGS_PRESENTER_SOURCE,
    /buildSnapshot\(this\.latestOptions, \{ harnessAuthMode: 'cached' \}\)[\s\S]*bridge\.showWindow\(snapshot[\s\S]*refreshHarnessAuthAfterUpdate/,
  )
  assert.match(
    SETTINGS_PRESENTER_SOURCE,
    /refreshHarnessAuthAfterUpdate[\s\S]*harnessAuthMode: 'refresh'[\s\S]*bridge\.updateWindow\(snapshot\)/,
  )
  assert.match(
    SETTINGS_PRESENTER_SOURCE,
    /const generation = \+\+this\.snapshotGeneration[\s\S]*behavior\?\.harnessAuthMode[\s\S]*generation !== this\.snapshotGeneration[\s\S]*behavior\?\.harnessAuthMode === 'cached'[\s\S]*refreshHarnessAuthAfterUpdate/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /getAgentAuthStatuses\(\{ includeRuntimeManagedExtensions: false \}\)/,
  )
  assert.match(
    AGENT_AUTH_SOURCE,
    /includeRuntimeManagedExtensions\?: boolean[\s\S]*includeRuntimeManagedExtensions !== false/,
  )
})

test('native chat harness detail shows connection choices and advanced setup only', () => {
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /more in Pi/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /const advancedSetup = buildNativeAdvancedSetupSnapshot\([\s\S]*config,[\s\S]*config\.advancedSetup,[\s\S]*activeLane\?\.id,[\s\S]*\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /NSScrollView\* detailScrollView[\s\S]*detailScrollView\.documentView = detailDocument/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /detailScrollView\.hasVerticalScroller = NO;/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /modelScrollView/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /detailFooterSeparator/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /FlippedView\* detailFooter/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /@"Overview"/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /@"Connection"/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /@"Configured"/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /@"Needs setup"/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /@"Not Connected"/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /ChatProviderConnectionLabel[\s\S]*sourceLabel = @"API Key"[\s\S]*sourceLabel = @"CLI"[\s\S]*stringWithFormat:@"%@ · %@"/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /@"Models available"/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /addChatSetupLanesSection:setupLanes/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /addChatAdvancedSetupFooterButton:advancedSetup/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /addChatSetupLaneSelectorForAgentId:[\s\S]*addChatAdvancedSetupFooterButton:advancedSetup/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /@selector\(selectActiveChatSetupLaneFromSegment:\)[\s\S]*@"set-harness-active-setup-lane"/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /selectActiveChatSetupLaneFromSegment:[\s\S]*localSetupLane\[@"active"\] = @\(\[setupLaneId isEqualToString:laneId\]\)[\s\S]*localAgent\[@"activeSetupLaneId"\] = laneId[\s\S]*refreshChatDetailForAgent:localAgent[\s\S]*EmitActionPayload\(payload\)/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /ApplyChatSetupLaneCheckmarks|kChatSetupLaneCheckmarkLayerKey|stringWithFormat:@"%@ ✓"/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /addChatActiveSetupLaneSelectorForAgent|labelText:@"Use"|labelText:@"Edit"/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /addChatSectionHeader:@"Configuration"/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /addChatSectionHeader:@"Authentication"/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /addChatDetailCardAtY:[\s\S]*SettingsCardBackgroundColorForView\(document\)[\s\S]*SettingsCardBorderColorForView\(document\)/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /selectedChatSetupLaneIds[\s\S]*selectActiveChatSetupLaneFromSegment:[\s\S]*selectChatSetupLaneFromSegment:/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /NSSegmentedControl\* selector[\s\S]*segmentedControlWithLabels:labels[\s\S]*NSSegmentSwitchTrackingSelectOne/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /selectedSetupLaneIdForAgentId:agentId setupLanes:setupLanes[\s\S]*visibleSetupLanes = selectedLane \? @\[ selectedLane \] : @\[\]/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /addChatPermissionsControlForAgent:[\s\S]*controlRowHeight = 30\.0[\s\S]*popupYOffset = 2\.0[\s\S]*labelY = y \+ floor\(\(controlRowHeight - labelHeight\) \/ 2\.0\)[\s\S]*popupY = y \+ floor\(\(controlRowHeight - popupHeight\) \/ 2\.0\) \+ popupYOffset/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /chatPermissionsControlHeightForAgent:[\s\S]*bottomAlignedPermissionsY = hasAdvancedSetupAction[\s\S]*advancedSetupY - permissionsHeight - 8\.0/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /ChatProviderMeasuredTextWidth[\s\S]*ChatProviderActionButtonWidth[\s\S]*ChatProviderStatusBadgeWidth/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /listWidth = MIN\(240\.0, MAX\(216\.0, floor\(paneWidth \* 0\.38\)\)\)[\s\S]*detailGap = 24\.0/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /CGFloat cardX = 0\.0;[\s\S]*CGFloat cardWidth = MAX\(0\.0, width - \(cardX \* 2\.0\)\)/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /detailFooterHeight = hasAdvancedSetupFooter/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /addChatStringListSection/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /@"Controls"|@"Capabilities"/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /buttonAccessoryLabel = NativeString\(DictionaryValue\(lane, @"buttonAccessoryLabel"\), @""\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /accessoryButton[\s\S]*applyChatButtonStyle:@"secondary" title:buttonAccessoryLabel enabled:YES/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /NSSecureTextField\* apiKeyField/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /ConfigureChatApiKeyField[\s\S]*usesSingleLineMode = YES[\s\S]*wraps = NO[\s\S]*scrollable = YES[\s\S]*lineBreakMode = NSLineBreakByClipping/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /kChatConfiguredApiKeyMaskValue = @"radius-configured-api-key-mask"[\s\S]*ConfigureChatApiKeyField[\s\S]*field\.stringValue = kChatConfiguredApiKeyMaskValue[\s\S]*kChatApiKeyConfiguredMaskKey/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /ChatProviderHasConfiguredApiKey[\s\S]*credentialType isEqualToString:@"api-key"[\s\S]*ChatProviderIsConfigured\(lane\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /AttachChatApiKeyActionSpinner[\s\S]*NSProgressIndicatorStyleSpinning[\s\S]*displayedWhenStopped = NO[\s\S]*AttachChatApiKeyActionControls[\s\S]*kChatApiKeyRemoveButtonKey[\s\S]*kChatApiKeySiblingButtonKey/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /detailField\.maximumNumberOfLines = 2/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /NSArray\* detailRows = NativeArray\(DictionaryValue\(lane, @"detailRows"\)\) \?: @\[\]/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /BOOL showsDetailRows = detailRows\.count > 0[\s\S]*CGFloat rowTop = 8\.0[\s\S]*CGFloat rowTextOffsetY = 6\.0[\s\S]*NSUInteger rowCount = MIN\(\(NSUInteger\)2, detailRows\.count\)[\s\S]*rowY = rowTop \+ \(\(CGFloat\)rowIndex \* rowHeight\)[\s\S]*rowLabel[\s\S]*rowValue[\s\S]*rowValueField\.alignment = NSTextAlignmentRight/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /saveChatApiKeyFromTextField:[\s\S]*saveChatApiKeyFromButton:/,
  )
  assert.match(
    CODEX_HARNESS_CONFIG_SOURCE,
    /advancedSetupFile = "config\.toml"/,
  )
  assert.match(
    CODEX_HARNESS_CONFIG_SOURCE,
    /advancedSetupActionId = "codex\.openActiveConfig"/,
  )
  assert.doesNotMatch(
    CODEX_HARNESS_CONFIG_SOURCE,
    /networkAccessConfigurable/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /buildNativeNetworkAccessControl|set-agent-network-access/,
  )
  assert.doesNotMatch(
    SETTINGS_ROUTER_SOURCE,
    /set-agent-network-access|writeRadiusAgentNetworkAccess/,
  )
  assert.doesNotMatch(NATIVE_CHAT_RENDER_SOURCE, /networkAccessControl|Network access/)
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /function buildNativeAdvancedSetupSnapshot\([\s\S]*activeSetupLaneId\?: string[\s\S]*setupLaneId: activeSetupLaneId[\s\S]*buildNativeAdvancedSetupSnapshot\([\s\S]*activeLane\?\.id/,
  )
})

test('native ambient setup lanes can still route setup and config paths', () => {
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /provider\.id === 'google-vertex'[\s\S]*type: 'open-provider-config', target: 'auth-file', agent: provider\.id/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /buttonLabel: configLabel[\s\S]*menuActionLabel: configLabel/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /'Configure API key'/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /'Setup Vertex'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /provider\?\.authKind === 'ambient'[\s\S]*type: 'open-provider-setup', agent: provider\.id/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /provider\.id === 'amazon-bedrock'[\s\S]*'Setup AWS'/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /case 'open-provider-setup'/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /Set up Amazon Bedrock[\s\S]*AWS_PROFILE=your-profile[\s\S]*AWS_ACCESS_KEY_ID \+ AWS_SECRET_ACCESS_KEY[\s\S]*AWS_BEARER_TOKEN_BEDROCK/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /Use Google ADC for Vertex AI[\s\S]*do not write Pi auth\.json[\s\S]*gcloud auth application-default login[\s\S]*~\/\.config\/gcloud\/application_default_credentials\.json[\s\S]*GOOGLE_CLOUD_PROJECT \(or GCLOUD_PROJECT\)[\s\S]*GOOGLE_APPLICATION_CREDENTIALS[\s\S]*Configure API key/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /buttonLabel: 'Open Agent Folder'/,
  )
})

test('native auth result dialogs use Radius app icon', () => {
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /function getRadiusDialogIcon\(\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /resources['"], ['"]build['"], ['"]icons['"], ['"]radius-prod\.png/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /join\(resourcesPath, 'icon\.icns'\)/,
  )
  assert.equal(
    SETTINGS_ROUTER_SOURCE.match(/icon: getRadiusDialogIcon\(\)/g)?.length,
    3,
  )
  assert.match(
    AGENT_AUTH_SOURCE,
    /function getRadiusDialogIcon\(\)/,
  )
  assert.match(
    AGENT_AUTH_SOURCE,
    /resources['"], ['"]build['"], ['"]icons['"], ['"]radius-prod\.png/,
  )
  assert.match(
    AGENT_AUTH_SOURCE,
    /message: `\$\{provider\.label\} login`/,
  )
  assert.equal(
    AGENT_AUTH_SOURCE.match(/icon: getRadiusDialogIcon\(\)/g)?.length,
    1,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /message: result\.ok \? `\$\{provider\.label\} connected` : `\$\{provider\.label\} login failed`/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /\$\{provider\.label\} connected/,
  )
})

test('native chat provider list scrolls without a visible scrollbar', () => {
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /scrollView\.hasVerticalScroller = NO;\s+scrollView\.hasHorizontalScroller = NO;/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /NSScrollerStyleOverlay/,
  )
})

test('native chat settings are harness rows with config-driven setup lanes', () => {
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /parseAgentHarnessSettingsConfigSources/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /listAgentHarnessSettingsConfigSources/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /const laneSnapshots = config\.setupLanes\.map/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /activeSetupLaneForHarness[\s\S]*agentHarnessActiveSetupLanes[\s\S]*active: lane\.id === activeLane\?\.id/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /defaultHeaderLabel: 'Agent Harness'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /connectHeaderLabel: 'Agent Harnesses'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /label: config\.label/,
  )
  // The legacy defaultProvider flag was removed with the default-provider
  // concept; the harness picker's checkmark is purely presentational.
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /defaultProvider/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /selected: index === 0/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /set-default-chat-model' as const, model: defaultModel/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /Harness selection is controlled by the chat runtime/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /getPiProviderCredentialAuthStatus\(providerId, credentialType\)/,
  )
  assert.match(
    HARNESS_SETTINGS_CATALOG_SOURCE,
    /export type AgentHarnessSettingsSetupLane/,
  )
  assert.match(
    HARNESS_SETTINGS_CATALOG_SOURCE,
    /parseAgentHarnessSettingsConfig/,
  )
  assert.match(
    HARNESS_SETTINGS_CATALOG_SOURCE,
    /fields\?: readonly AgentHarnessSettingsField\[\]/,
  )
  assert.match(
    HARNESS_SETTINGS_CATALOG_SOURCE,
    /primaryActionId\?: string/,
  )
  assert.match(
    CODEX_HARNESS_CONFIG_SOURCE,
    /id = "codex"/,
  )
  assert.match(
    CODEX_HARNESS_CONFIG_SOURCE,
    /\[\[setupLanes\]\][\s\S]*id = "codex-cli"[\s\S]*primaryActionId = "codex\.login"[\s\S]*primaryActionLabel = "Sign in to Codex"/,
  )
  assert.match(
    CODEX_HARNESS_CONFIG_SOURCE,
    /\[\[setupLanes\]\][\s\S]*id = "codex-cli"[\s\S]*credentialSource = "codex-config"[\s\S]*label = "CLI"[\s\S]*description = "Use your existing Codex login, config.toml, and provider environment"/,
  )
  assert.match(
    CODEX_HARNESS_CONFIG_SOURCE,
    /\[\[setupLanes\]\][\s\S]*id = "codex-api-key"[\s\S]*label = "API Key"[\s\S]*credentialType = "api-key"[\s\S]*fields = \["apiKey"\][\s\S]*fieldApiKeyPlaceholder = "API key"/,
  )
  assert.doesNotMatch(
    CODEX_HARNESS_CONFIG_SOURCE,
    /piProvider = "openai"|id = "openai-api-key"/,
  )
  assert.doesNotMatch(
    CODEX_HARNESS_CONFIG_SOURCE,
    /id = "azure-foundry"/,
  )
  assert.doesNotMatch(
    CODEX_HARNESS_CONFIG_SOURCE,
    /OpenAI API key|Use OpenAI API key|Configure a direct OpenAI API key/,
  )
  assert.match(
    HARNESS_SETTINGS_CATALOG_SOURCE,
    /export type AgentHarnessSettingsAdvancedSetup/,
  )
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /NativeSettingsChatAdvancedSetupSnapshot/,
  )
  assert.match(
    CODEX_HARNESS_CONFIG_SOURCE,
    /advancedSetupDescription = "Radius can reuse your existing Codex CLI authentication\.[^"]*config\.toml[^"]*override the authentication method shown here\."/,
  )
  assert.match(
    CODEX_HARNESS_CONFIG_SOURCE,
    /advancedSetupDocsUrl = "https:\/\/developers\.openai\.com\/codex\/config-reference"/,
  )
  assert.match(
    CODEX_HARNESS_CONFIG_GENERATED_SOURCE,
    /agentHarnessSettingsConfigToml/,
  )
  assert.match(
    CODEX_HARNESS_CONFIG_GENERATED_SOURCE,
    /id = "codex-cli"[\s\S]*label = "CLI"[\s\S]*id = "codex-api-key"[\s\S]*label = "API Key"/,
  )
  assert.doesNotMatch(
    CODEX_HARNESS_CONFIG_SOURCE,
    /id = "codex-native-config"|label = "Existing CLI setup"/,
  )
  assert.match(
    BUNDLED_AGENT_HARNESSES_SOURCE,
    /BUNDLED_AGENT_HARNESS_SETTINGS_CONFIGS/,
  )
  assert.match(
    AGENT_HARNESS_README_SOURCE,
    /Settings > Agents/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /label: 'Claude subscription'/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /label: 'Anthropic API key'/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /action\.agent\s+\?\s+await ensurePiProviderModelsConfig\(action\.agent\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /ChatProviderIsDefaultRow\(agent, defaultId\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /ChatProviderConnectionLabel[\s\S]*@"Connected"[\s\S]*@"Not connected"/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /self\.subtitleLabel\.hidden = NO/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /secondaryText = selected[\s\S]*\[\[NSColor whiteColor\] colorWithAlphaComponent:0\.72\][\s\S]*SettingsViewUsesDarkAppearance\(self\)[\s\S]*\[\[NSColor whiteColor\] colorWithAlphaComponent:0\.62\][\s\S]*\[NSColor labelColor\]/,
  )
  assert.doesNotMatch(
    NATIVE_SETTINGS_SOURCE,
    /subtitleLabel\.stringValue = @"Default harness"|subtitleLabel\.stringValue = @"Default Provider"/,
  )
})

test('native chat harness setup lanes keep provider and harness settings actions scoped', () => {
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /if \(!auth\.connected\) return \{ type: 'connect-agent', agent: provider\.id \}/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /if \(auth\.credentialSource === 'auth-file'\) return \{ type: 'disconnect-agent', agent: provider\.id \}/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /return provider\.id === PI_AZURE_OPENAI_PROVIDER_ID \? 'models-file' : 'auth-file'/,
  )
  assert.doesNotMatch(SETTINGS_SNAPSHOT_SOURCE, /codexConfigActionForTarget/)
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /run-codex-login|open-codex-config|codex-config-file|run-claude-code-login|open-claude-code-config|claude-code-home|claude-code-auth-file/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /if \(isHarnessExtensionSettingsLane\(config, lane\)\) \{[\s\S]*harnessExtensionAuthKey\(config\.runtimeProvider, lane\.id\)/,
  )
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /NativeSettingsChatDetailRowSnapshot[\s\S]*detailRows\?: NativeSettingsChatDetailRowSnapshot\[\]/,
  )
  assert.doesNotMatch(
    SETTINGS_TYPES_SOURCE,
    /type: 'open-codex-config'|type: 'run-codex-login'|type: 'open-claude-code-config'|type: 'run-claude-code-login'|type: 'save-claude-code-api-key'/,
  )
  assert.doesNotMatch(
    SETTINGS_ROUTER_SOURCE,
    /case 'open-codex-config'|case 'run-codex-login'|ensureUserCodexConfigFile|case 'open-claude-code-config'|case 'run-claude-code-login'|ensureUserClaudeCodeSettingsFile/,
  )
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /type: 'execute-harness-settings-action'[\s\S]*actionId: string/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /case 'execute-harness-settings-action':[\s\S]*setNativeHarnessSetupLaneConnectState\(action\.harnessId, action\.setupLaneId, 'running'\)[\s\S]*executeRuntimeManagedAgentSettingsAction/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /setNativeHarnessSetupLaneConnectState\(action\.harnessId, action\.setupLaneId, 'success'\)[\s\S]*setTimeout\(\(\) => \{[\s\S]*setNativeHarnessSetupLaneConnectState\(action\.harnessId, action\.setupLaneId, 'idle'\)/,
  )
  assert.match(
    NATIVE_CHAT_AGENT_UI_STATE_SOURCE,
    /connectStateByHarnessSetupLane[\s\S]*getNativeHarnessSetupLaneConnectState[\s\S]*setNativeHarnessSetupLaneConnectState/,
  )
  assert.match(
    SETTINGS_PREFERENCES_SOURCE,
    /agentHarnessActiveSetupLanes: Record<string, string>[\s\S]*agentHarnessActiveSetupLanes: \{\}[\s\S]*parseStringRecord\(next\.agentHarnessActiveSetupLanes\)/,
  )
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /type: 'set-harness-active-setup-lane'[\s\S]*harnessId: string[\s\S]*setupLaneId: string/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /case 'set-harness-active-setup-lane':[\s\S]*cancelHarnessOAuthFlowsForHarness\(action\.harnessId, action\.setupLaneId\)[\s\S]*setAgentHarnessActiveSetupLane\(action\.harnessId, action\.setupLaneId\)[\s\S]*scheduleMacPresenterRefresh\(\{ harnessAuthMode: 'cached' \}\)/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /function configLabelForTarget[\s\S]*target === 'models-file'[\s\S]*Open models\.json/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /const configLabel = auth\.credentialSource === 'models-json'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /buttonLabel: auth\.connected \? configLabel : 'Configure'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /buttonLabel: 'Connect',\s+buttonStyle: 'primary'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /buttonLabel: auth\.connected \? configLabel : 'Configure',\s+buttonStyle: 'secondary'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /buttonLabel: configLabel,\s+buttonStyle: 'secondary'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /lane\.primaryActionId[\s\S]*type: 'execute-harness-settings-action'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /getNativeHarnessSetupLaneConnectState\(config\.id, lane\.id\)/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /lane\.primaryActionId && connectState === 'running'[\s\S]*buttonLabel: 'Opening\.\.\.'[\s\S]*buttonEnabled: false/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /lane\.primaryActionId && connectState === 'success'[\s\S]*buttonLabel: 'Connected'[\s\S]*buttonEnabled: false/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /buttonLabel: setupLabel,\s+buttonStyle: 'secondary'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /function setupLaneApiKeyEditor[\s\S]*isHarnessSettingsFormLane\(config, lane\)[\s\S]*type: 'submit-harness-settings'[\s\S]*apiKeyPlaceholder: provider\.label[\s\S]*apiKeySaveActionPayload: \{ type: 'save-agent-api-key', agent: provider\.id \}/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /const apiKeyEditor = setupLaneApiKeyEditor\(config, lane, provider, credentialType, auth\)[\s\S]*\.\.\.\(apiKeyEditor\.apiKeyEditable \? \{\} : primaryButton\)/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /credentialType !== 'oauth' && credentialType !== 'api-key'[\s\S]*return \{ type: 'disconnect-agent', agent: lane\.piProvider \}/,
  )
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /formFields\?: NativeSettingsChatSetupFieldSnapshot\[\][\s\S]*apiKeyEditable\?: boolean[\s\S]*apiKeySaveActionPayload\?:[\s\S]*type: 'save-agent-api-key'; agent: PiInferenceProviderId[\s\S]*type: 'submit-harness-settings'/,
  )
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /type: 'save-agent-api-key'[\s\S]*apiKey: string[\s\S]*type: 'submit-harness-settings'[\s\S]*values\?: Record<string, string>/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /case 'save-agent-api-key':[\s\S]*savePiProviderApiKey\(parsePiInferenceProviderId\(action\.agent\), action\.apiKey\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /function redactNativeSettingsActionForLog[\s\S]*save-agent-api-key[\s\S]*submit-harness-settings[\s\S]*values:[\s\S]*'\[redacted\]'[\s\S]*redactNativeSettingsActionForLog\(action\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /apiKeyEditable = [^\n]*apiKeySavePayload != nil[\s\S]*showsApiKeyEditorBelowCard = showsDetailRows && apiKeyEditable[\s\S]*showsPrimaryButtonBelowCard = showsDetailRows && !apiKeyEditable && hasPrimaryButton[\s\S]*cardHeight = showsDetailRows[\s\S]*\? 80\.0[\s\S]*apiKeyEditable \? 146\.0 : stacksButtons \? 156\.0 : hasPrimaryButton \? 118\.0 : 96\.0/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /kChatApiKeyActionButtonGap = 0\.0[\s\S]*buttonGroupWidth = saveButtonWidth[\s\S]*removeButtonWidth \+ kChatApiKeyActionButtonGap[\s\S]*fieldWidth = MAX\(80\.0, innerWidth - buttonGroupWidth - 10\.0\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /if \(apiKeyEditable && !showsApiKeyEditorBelowCard\) \{[\s\S]*apiKeyField = \[\[NSSecureTextField alloc\] initWithFrame:NSMakeRect\(innerX, 98\.0, fieldWidth, 28\.0\)\]/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /actionButtonX = innerX \+ fieldWidth \+ 10\.0[\s\S]*saveButton\.frame = NSMakeRect\(actionButtonX, 97\.0, saveButtonWidth, 30\.0\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /if \(showsApiKeyEditorBelowCard\) \{[\s\S]*CGFloat fieldY = y \+ 8\.0[\s\S]*apiKeyFieldFrame = NSInsetRect\(NSMakeRect\(0\.0, fieldY, width, 28\.0\), 3\.0, 0\.0\)[\s\S]*\[document addSubview:apiKeyField\][\s\S]*CGFloat saveButtonY = fieldY \+ 36\.0[\s\S]*saveButtonX = MAX\(0\.0, width - saveButtonWidth\)[\s\S]*saveButtonX - removeButtonWidth - kChatApiKeyActionButtonGap[\s\S]*saveButton\.frame = NSMakeRect\(saveButtonX, saveButtonY, saveButtonWidth, 30\.0\)[\s\S]*\[document addSubview:saveButton\]/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /stacksButtons = hasAccessoryButton && horizontalActionWidth > projectedInnerWidth[\s\S]*primaryWidth = innerWidth[\s\S]*NSMakeRect\(innerX, actionY \+ 36\.0, innerWidth, 28\.0\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /if \(showsPrimaryButtonBelowCard\) \{[\s\S]*CGFloat buttonY = y \+ 8\.0[\s\S]*button\.frame = NSMakeRect\(MAX\(0\.0, width - buttonWidth\), buttonY, buttonWidth, 28\.0\)[\s\S]*\[document addSubview:button\]/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /addChatAdvancedSetupFooterButton:[\s\S]*buttonX = MAX\(0\.0, width - buttonWidth\)[\s\S]*button\.frame = NSMakeRect\(buttonX, y, buttonWidth, 28\.0\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /showChatAdvancedSetupHelp:[\s\S]*questionmark\.circle[\s\S]*About CLI authentication and configuration overrides/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /showChatAdvancedSetupHelp:[\s\S]*wrappingLabelWithString:text[\s\S]*NSPopoverBehaviorTransient[\s\S]*showRelativeToRect:sender\.bounds/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /docsURLValue = objc_getAssociatedObject\(sender, kChatAdvancedSetupHelpDocsURLKey\)[\s\S]*title:@"Read docs" enabled:YES[\s\S]*@"type" : @"open-url"[\s\S]*openChatAdvancedSetupDocs:/,
  )
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /NativeSettingsChatAdvancedSetupSnapshot[\s\S]*docsUrl\?: string/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /advancedSetupY = MAX\(y \+ 6\.0, advancedSetupY\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /apiKeyPlaceholder = NativeString\(DictionaryValue\(lane, @"apiKeyPlaceholder"\), @"API key"\)[\s\S]*hasConfiguredApiKey = ChatProviderHasConfiguredApiKey\(lane\)[\s\S]*ConfigureChatApiKeyField\(apiKeyField, apiKeyPlaceholder, hasConfiguredApiKey\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /AttachChatApiKeyActionControls\(apiKeyField, saveButton, removeButton\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /apiKeyRemovePayload = NativeDictionary\(DictionaryValue\(lane, @"disconnectActionPayload"\)\)[\s\S]*showsApiKeyRemoveButton = hasConfiguredApiKey && apiKeyRemovePayload != nil/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /title:@"Remove" enabled:YES[\s\S]*removeButton\.action = @selector\(removeChatApiKeyFromButton:\)[\s\S]*removeButton\.contentTintColor = \[NSColor systemRedColor\][\s\S]*objc_setAssociatedObject\(removeButton, kActionPayloadKey, apiKeyRemovePayload/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /saveChatApiKeyFromField:[\s\S]*submit-harness-settings[\s\S]*values\[@"apiKey"\] = field\.stringValue/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /beginChatApiKeyActionForField:[\s\S]*field\.enabled = NO[\s\S]*button\.enabled = NO[\s\S]*kChatApiKeySiblingButtonKey[\s\S]*startAnimation:nil/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /removeChatApiKeyFromButton:[\s\S]*beginChatApiKeyActionForField:[\s\S]*@"Removing API key"[\s\S]*EmitActionPayload\(\(NSDictionary\*\)payload\)/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /showsConfiguredMask[\s\S]*rawValue isEqualToString:kChatConfiguredApiKeyMaskValue[\s\S]*save skipped because configured mask is unchanged/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /removeAssociated = objc_getAssociatedObject\(field, kChatApiKeyRemovePayloadKey\)[\s\S]*trimmedValue\.length == 0[\s\S]*empty field removing configured API key[\s\S]*EmitActionPayload\(\(NSDictionary\*\)removeAssociated\)/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /controlTextDidChange:[\s\S]*ChatApiKeyReplacementAfterEditingConfiguredMask\(value\)[\s\S]*kChatApiKeyConfiguredMaskKey, @NO/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /buttonLabel: setup\.actionLabel \?\? `Open \$\{setup\.file\}`/,
  )
  assert.match(
    CODEX_HARNESS_CONFIG_SOURCE,
    /advancedSetupActionId = "codex\.openActiveConfig"/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /SETTINGS_PROVIDER_BUTTON_DEBUG_ENV = 'RADIUS_DEBUG_SETTINGS_PROVIDER_BUTTONS'[\s\S]*\[settings:provider-buttons\] snapshot[\s\S]*debugLogNativeProviderButtons\(harnessRows\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /action\.agent\s+\?\s+await ensurePiProviderModelsConfig\(action\.agent\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /action\.agent\s+\?\s+await ensurePiProviderAuthConfig\(action\.agent\)/,
  )
})

test('native chat provider primary buttons force readable title color only when enabled', () => {
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /static void SettingsApplyButtonTitleColor\(NSButton\* button, NSColor\* color\)[\s\S]*button\.attributedTitle = attributedTitle[\s\S]*button\.attributedAlternateTitle = attributedTitle/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /ChatProviderButtonTitlePrefersSecondaryStyle\(NSString\* title\)[\s\S]*isEqualToString:@"Configure"[\s\S]*hasPrefix:@"Configure "[\s\S]*hasPrefix:@"Open "[\s\S]*hasPrefix:@"Setup "/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /NSString\* requestedStyle = style \?: @"";[\s\S]*ChatProviderButtonTitlePrefersSecondaryStyle\(title\)[\s\S]*NSString\* buttonStyle = forcedSecondary \? @"secondary" : requestedStyle;/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /ChatProviderButtonDebugLoggingEnabled\(void\)[\s\S]*RADIUS_DEBUG_SETTINGS_PROVIDER_BUTTONS/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /\[macos-settings:provider-buttons\] apply title=/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /else if \(enabled\) \{[\s\S]*button\.bezelColor = \[NSColor systemBlueColor\];[\s\S]*button\.contentTintColor = \[NSColor whiteColor\];[\s\S]*SettingsApplyButtonTitleColor\(button, \[NSColor whiteColor\]\);/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /\} else \{[\s\S]*button\.bezelColor = nil;[\s\S]*button\.contentTintColor = HexColor\(0x7B7474\);[\s\S]*SettingsApplyButtonTitleColor\(button, HexColor\(0x7B7474\)\);/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /else if \(!\[buttonStyle isEqualToString:@"secondary"\] && enabled\)/,
  )
})

test('advanced settings expose provider-agnostic reasoning event privacy setting', () => {
  assert.match(
    SETTINGS_PREFERENCES_SOURCE,
    /hideReasoningEvents: true/,
  )
  assert.match(
    SETTINGS_PREFERENCES_SOURCE,
    /hideOpenAIReasoningEvents\?: unknown/,
  )
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /'hideReasoningEvents'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /case 'advanced':[\s\S]*infoRow\('hide-reasoning-events', 'Hide reasoning events'[\s\S]*checkboxValue: preferences\.hideReasoningEvents[\s\S]*key: 'hideReasoningEvents'/,
  )
  // Follow-up behavior is a native segmented row (Queue | Steer) in the
  // Advanced → Chat card, persisted like the other preferences and mirrored by
  // the composer (plain Enter = chosen default, ⌘Enter = the opposite).
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /case 'advanced':[\s\S]*buildEnterDuringTurnRow\(preferences\.enterDuringTurn\)[\s\S]*infoRow\('hide-reasoning-events'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /infoRow\('enter-during-turn', 'Follow-up behavior', \{[\s\S]*showsDescription: true[\s\S]*segmentOptions: \[segment\('queue', 'Queue'\), segment\('steer', 'Steer'\)\]/,
  )
  assert.ok(SETTINGS_SNAPSHOT_SOURCE.includes('Queue follow-ups while ChatGPT runs or steer the current run. Press ⌘↩ to do the opposite for one message'))
  assert.match(SETTINGS_PREFERENCES_SOURCE, /enterDuringTurn: 'queue'/)
  assert.match(SETTINGS_TYPES_SOURCE, /'enterDuringTurn'/)
  assert.match(SETTINGS_TYPES_SOURCE, /segmentOptions\?: NativeSettingsMenuOptionSnapshot\[\]/)
  assert.doesNotMatch(
    SETTINGS_TYPES_SOURCE,
    /settingsRows\?: NativeSettingsInfoRowSnapshot\[\]/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /providerSettingsRows|OPENAI_REASONING_EVENT_PROVIDER_IDS|hideOpenAIReasoningEvents/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /DictionaryValue\(agent, @"settingsRows"\)/,
  )
  assert.doesNotMatch(
    NATIVE_CHAT_RENDER_SOURCE,
    /addChatProviderSettingsRows/,
  )
})

test('native chat provider auth can be cancelled while opening', () => {
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /buttonAccessoryLabel\?: string[\s\S]*buttonAccessoryActionPayload\?: NativeSettingsAction/,
  )
  assert.match(
    SETTINGS_TYPES_SOURCE,
    /type: 'cancel-agent'[\s\S]*agent: PiInferenceProviderId/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /connectState === 'running'[\s\S]*buttonLabel: 'Opening\.\.\.'[\s\S]*buttonAccessoryLabel: 'Cancel'[\s\S]*buttonAccessoryActionPayload: \{ type: 'cancel-agent', agent: provider\.id \}/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /buttonAccessoryLabel = NativeString\(DictionaryValue\(lane, @"buttonAccessoryLabel"\), @""\)[\s\S]*buttonAccessoryPayload = NativeDictionary\(DictionaryValue\(lane, @"buttonAccessoryActionPayload"\)\)[\s\S]*accessoryButton[\s\S]*applyChatButtonStyle:@"secondary" title:buttonAccessoryLabel enabled:YES/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /case 'cancel-agent'[\s\S]*nextSettingsAgentAuthFlowVersion\(providerId\)[\s\S]*cancelAgentAuth\(providerId, SETTINGS_AGENT_AUTH_OWNER\)[\s\S]*setNativeChatAgentConnectState\(providerId, 'idle'\)/,
  )
  assert.match(
    AGENT_AUTH_SOURCE,
    /loginToPiOAuthProvider\(providerId, \{[\s\S]*signal,/,
  )
  assert.match(
    AGENT_AUTH_SOURCE,
    /new AbortController\(\)[\s\S]*export function cancelAgentAuth/,
  )
  assert.match(
    PI_AUTH_SOURCE,
    /signal\?: AbortSignal[\s\S]*createPiOAuthAbortError[\s\S]*server\.cancelWait\(\)/,
  )
})

test('shared harness auth statuses use the active setup lane and its secure credentials', () => {
  assert.match(
    AGENT_AUTH_SOURCE,
    /const activeSetupLanes = getNativeSettingsPreferences\(\)\.agentHarnessActiveSetupLanes[\s\S]*const setupLaneId = activeSetupLanes\[extension\.id\][\s\S]*getRuntimeManagedAgentAuthStatus\(extension\.provider, \{[\s\S]*setupLaneId/,
  )
  assert.doesNotMatch(
    AGENT_AUTH_SOURCE,
    /const authStatus = await statusController\(\)/,
  )
})

test('closing native settings cancels every settings-owned OAuth flow', () => {
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /function cancelSettingsOAuthSignInFlows\(\)[\s\S]*settingsWorkOSAuthController\?\.abort\(\)[\s\S]*settingsHarnessOAuthFlows\.values\(\)[\s\S]*flow\.controller\.abort\(\)[\s\S]*cancelAgentAuthForOwner\(SETTINGS_AGENT_AUTH_OWNER\)/,
  )
  assert.match(
    AGENT_AUTH_SOURCE,
    /type AgentAuthFlowOwner = 'nux' \| 'settings'[\s\S]*subscribers: Map<AgentAuthSubscriberKey, AgentAuthConnectOptions>[\s\S]*existing\.subscribers\.set\(agentAuthSubscriberKey\(options\), options\)[\s\S]*inFlight\.subscribers\.delete\(owner\)[\s\S]*cancelAgentAuthForOwner/,
  )
  assert.match(
    MAIN_SOURCE,
    /function handleNativeNuxHarnessCancel\([\s\S]*?nativeNuxPendingHarnessConnection = null[\s\S]*?pendingConnection\.controller\?\.abort\(\)[\s\S]*?if \(action\.type === 'close'\) \{[\s\S]*?nativeNuxPendingHarnessConnection\?\.controller\?\.abort\(\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /onClose: \(\) => \{[\s\S]*cancelSettingsOAuthSignInFlows\(\)[\s\S]*macPresenter = null/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /signInToWorkOSAuth\([\s\S]*signal: controller\.signal[\s\S]*surface: 'settings'/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /executeRuntimeManagedAgentSettingsAction\(action\.provider, \{[\s\S]*signal: controller\?\.signal/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /nextHarnessOAuthFlowVersion\(flowKey\)[\s\S]*controller\?\.signal\.aborted \|\| !isCurrentHarnessOAuthFlow\(flowKey, flowVersion\)[\s\S]*action\.setupLaneId && isCurrentHarnessOAuthFlow\(flowKey, flowVersion\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /nextSettingsAgentAuthFlowVersion\(providerId\)[\s\S]*connectAgentAuth\(providerId, \{ \.\.\.options, owner \}\)[\s\S]*!isCurrentSettingsAgentAuthFlow\(providerId, flowVersion\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /export function closeSettingsWindow\(\)[\s\S]*cancelSettingsOAuthSignInFlows\(\)[\s\S]*getMacPresenter\(\)\.close\(\)/,
  )
})

test('shared provider OAuth keeps the NUX device-code subscriber after Settings closes', () => {
  assert.match(
    AGENT_AUTH_SOURCE,
    /existing\.subscribers\.set\(agentAuthSubscriberKey\(options\), options\)[\s\S]*return existing\.promise/,
  )
  assert.match(
    AGENT_AUTH_SOURCE,
    /onDeviceCode: \(info\) => \{[\s\S]*deviceCodeState\.latest = info[\s\S]*for \(const subscriber of getSubscribers\(\)\)[\s\S]*notifyAgentAuthDeviceCodeSubscriber\(providerId, subscriber, info\)[\s\S]*shouldOpenDeviceCodeInBrowser: \(\) => \([\s\S]*subscriber\.openDeviceCodeInBrowser !== false/,
  )
  assert.match(
    AGENT_AUTH_SOURCE,
    /inFlight\.subscribers\.delete\(owner\)[\s\S]*inFlight\.subscribers\.size > 0[\s\S]*inFlight\.controller\.abort\(\)/,
  )
  assert.match(
    PI_AUTH_SOURCE,
    /shouldOpenDeviceCodeInBrowser\?: \(\) => boolean[\s\S]*options\.shouldOpenDeviceCodeInBrowser\?\.\(\)[\s\S]*\?\? options\.openDeviceCodeInBrowser !== false/,
  )
})

test('shared provider OAuth replays an existing device code to a late NUX subscriber', () => {
  assert.match(
    AGENT_AUTH_SOURCE,
    /deviceCodeState: AgentAuthDeviceCodeState[\s\S]*deviceCodeState\.latest = info/,
  )
  assert.match(
    AGENT_AUTH_SOURCE,
    /existing\.subscribers\.set\(agentAuthSubscriberKey\(options\), options\)[\s\S]*if \(existing\.deviceCodeState\.latest\) \{[\s\S]*notifyAgentAuthDeviceCodeSubscriber\(providerId, options, existing\.deviceCodeState\.latest\)[\s\S]*return existing\.promise/,
  )
})

test('native settings refreshes provider state after Pi config file edits', () => {
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /chokidar\.watch\(\[[\s\S]*getPiAuthPath\(\),[\s\S]*getPiModelsPath\(\),[\s\S]*\]/,
  )
  assert.doesNotMatch(
    SETTINGS_ROUTER_SOURCE,
    /getUserCodexAuthPath|getUserCodexConfigPath/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /persistent:\s*false/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /\.on\('add', onConfigChange\)[\s\S]*\.on\('change', onConfigChange\)[\s\S]*\.on\('unlink', onConfigChange\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /function schedulePiConfigRefresh\(\): void[\s\S]*scheduleMacPresenterRefresh\(\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /onClose: \(\) => \{[\s\S]*stopPiConfigRefreshWatcher\(\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /export async function shutdownSettingsRouter\(\): Promise<void>[\s\S]*await stopPiConfigRefreshWatcher\(\)/,
  )
  // shutdownSettingsRouter runs inside the timeout-guarded quit cleanup that
  // before-quit kicks off (runAppQuitCleanup), not inline in the handler.
  assert.match(
    MAIN_SOURCE,
    /async function runAppQuitCleanup\(\): Promise<void>[\s\S]*shutdownSettingsRouter\(\)/,
  )
  assert.match(
    MAIN_SOURCE,
    /app\.on\('before-quit', \(event\) => \{[\s\S]*runAppQuitCleanup\(\)/,
  )
})

test('native settings list footers draw a continuous separator above controls', () => {
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /SettingsListFooterSeparator\(CGFloat width, NSView\* appearanceSourceView\)[\s\S]*NSMakeRect\(-1\.0, -1\.0, width \+ 2\.0, 1\.0\)/,
  )
  assert.equal(
    NATIVE_SETTINGS_SOURCE.match(/SettingsListFooterSeparator\(innerWidth, listContainer\)/g)?.length,
    2,
  )
})

test('native settings opens harness file results in the originating profile after RPC', () => {
  const actionSource = SETTINGS_ROUTER_SOURCE.slice(
    SETTINGS_ROUTER_SOURCE.indexOf("    case 'execute-harness-settings-action': {"),
    SETTINGS_ROUTER_SOURCE.indexOf("    case 'connect-github': {"),
  )
  assert.match(
    actionSource,
    /const targetProfileId = getSettingsProfileId\(\)[\s\S]*const result = await executeRuntimeManagedAgentSettingsAction/,
  )
  assert.match(
    actionSource,
    /if \(controller\?\.signal\.aborted[^\n]*return[\s\S]*if \(result\?\.openFilePath !== undefined\)/,
  )
  assert.match(
    actionSource,
    /await openFileInRadiusTab\(result\.openFilePath, \(url\) => openUrlInProfile\(targetProfileId, url\)\)/,
  )
  assert.doesNotMatch(MAIN_SOURCE, /configureRadiusTabOpener/)
})

test('native custom providers row uses the Radius logo artwork', () => {
  assert.match(
    PI_INFERENCE_PROVIDERS_SOURCE,
    /PI_CUSTOM_PROVIDER_ROW[\s\S]*logo: 'pi'/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /\[agentId isEqualToString:@"pi"\][\s\S]*viewBox=\\"0 0 91 85\\"/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /\[agentId isEqualToString:@"pi"\][\s\S]*fill=\\"#121212\\"/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /return NSMakeRect\(5\.0, 5\.5, 18\.0, 17\.0\);/,
  )
})
