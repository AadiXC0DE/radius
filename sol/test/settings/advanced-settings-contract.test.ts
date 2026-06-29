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
    /sol-workos-auth:\/\/callback/,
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
    /const effectiveUpdateChannel = getBrowserShellUpdateState\(\)\.requestedChannel/,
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
    /checkForBrowserShellUpdatesManually\(\{ showNativePrompt: false \}\)/,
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

test('info settings show stable update check feedback without layout shift', () => {
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /buttonLabel: 'Check for Updates'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /statusAccessory: updateStatusAccessory/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /reserveStatusAccessory: true/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /SETTINGS_UPDATE_MIN_LOADING_MS = \d+/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /SETTINGS_UPDATE_CHECKMARK_MS = \d+/,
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
    /refresh\(options\?: SettingsWindowShowOptions, behavior\?: \{ preserveFocus\?: boolean \}\): unknown/,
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
    /macPresenter\?\.refresh\(latestMacOptions, \{ preserveFocus \}\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /function shouldPreserveSettingsFocusAfterAction\(action: NativeSettingsAction\): boolean[\s\S]*case 'open-url':[\s\S]*case 'open-provider-config':[\s\S]*case 'open-profile-url':[\s\S]*return false[\s\S]*default:[\s\S]*return true/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /case 'check-for-updates':[\s\S]*runQuietSettingsUpdate\(\(\) => checkForBrowserShellUpdatesManually\(\{ showNativePrompt: false \}\)\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /finally \{[\s\S]*activeNativeActionPreservesSettingsFocus = previousPreserveSettingsFocus[\s\S]*if \(preserveSettingsFocus\) \{[\s\S]*focusMacPresenter\(\)/,
  )
})

test('native chat provider detail caps model rows behind see more', () => {
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /more in Pi/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /const models = \[\.\.\.getPiRuntimeModelsForProvider\(providerId\)\]/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /const labels = \[\.\.\.new Set\(models\.map\(\(model\) => model\.label\)\)\]/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /kChatProviderVisibleModelLimit = 3/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /expandedModelList \? modelLabels\.count : MIN\(modelLabels\.count, kChatProviderVisibleModelLimit\)/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /UnderlinedHoverButton[\s\S]*NSUnderlineStyleAttributeName/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /expandChatProviderModels:/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /seeMoreButton\.displayTitle = @"See more"/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /UnderlinedHoverButton\* seeMoreButton = \[\[UnderlinedHoverButton alloc\] initWithFrame:NSMakeRect\(10\.0, y \+ 2\.0, modelRowWidth - 2\.0, 20\.0\)\]/,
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
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /FlippedView\* detailFooter[\s\S]*\[detailFooter addSubview:actionButton\]/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /overviewLabel\.maximumNumberOfLines = 0;/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /y \+= overviewHeight \+ 18\.0;/,
  )
})

test('native ambient provider setup separates Vertex API key and ADC paths', () => {
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /provider\.id === 'google-vertex'[\s\S]*type: 'open-provider-config', target: 'auth-file', agent: provider\.id/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /secondaryActionLabel: 'Use Google ADC'[\s\S]*secondaryActionPayload: \{ type: 'open-provider-setup', agent: provider\.id \}/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /buttonLabel: configLabel[\s\S]*menuActionLabel: configLabel/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /'Configure API key'/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /kChatSecondaryPayloadKey[\s\S]*secondaryActionPayload/,
  )
  assert.match(
    NATIVE_SETTINGS_SOURCE,
    /secondaryActionLabel[\s\S]*secondaryItem/,
  )
  assert.doesNotMatch(
    SETTINGS_SNAPSHOT_SOURCE,
    /'Setup Vertex'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /if \(provider\.authKind === 'ambient'\)[\s\S]*type: 'open-provider-setup', agent: provider\.id/,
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

test('native auth result dialogs use Sol app icon', () => {
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /function getSolDialogIcon\(\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /resources['"], ['"]build['"], ['"]icons['"], ['"]sol-prod\.png/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /join\(resourcesPath, 'icon\.icns'\)/,
  )
  assert.equal(
    SETTINGS_ROUTER_SOURCE.match(/icon: getSolDialogIcon\(\)/g)?.length,
    3,
  )
  assert.match(
    AGENT_AUTH_SOURCE,
    /function getSolDialogIcon\(\)/,
  )
  assert.match(
    AGENT_AUTH_SOURCE,
    /resources['"], ['"]build['"], ['"]icons['"], ['"]sol-prod\.png/,
  )
  assert.match(
    AGENT_AUTH_SOURCE,
    /message: `\$\{provider\.label\} login`/,
  )
  assert.equal(
    AGENT_AUTH_SOURCE.match(/icon: getSolDialogIcon\(\)/g)?.length,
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

test('native chat provider list separates Claude subscription from Anthropic API key', () => {
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /ANTHROPIC_API_KEY_ROW_ID = 'anthropic-api-key'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /label: 'Claude subscription'[\s\S]*logo: 'claude'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /label: 'Anthropic API key'[\s\S]*logo: 'anthropic'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /preferenceValue: ANTHROPIC_PROVIDER_ID/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /label: 'Anthropic API key'[\s\S]*authJsonKey: undefined/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /setupItems: \['models\.json provider: anthropic', 'Environment: ANTHROPIC_API_KEY'\]/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /label: 'Anthropic API key'[\s\S]*target: 'models-file',[\s\S]*agent: ANTHROPIC_PROVIDER_ID/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /getPiProviderCredentialAuthStatus\(providerId, credentialType\)/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /action\.agent\s+\?\s+await ensurePiProviderModelsConfig\(action\.agent\)/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /ChatProviderIsDefaultRow\(agent, defaultId\)/,
  )
})

test('native chat provider buttons keep provider-scoped config actions', () => {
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
    /target: provider\.id === PI_AZURE_OPENAI_PROVIDER_ID \? 'models-file' : 'auth-file'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /provider\.id === PI_AZURE_OPENAI_PROVIDER_ID[\s\S]*\? 'Open models\.json'[\s\S]*: 'Open Auth File'/,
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
    /buttonLabel: setupLabel,\s+buttonStyle: 'secondary'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /buttonLabel: 'Open models\.json',\s+buttonStyle: 'secondary'/,
  )
  assert.match(
    SETTINGS_SNAPSHOT_SOURCE,
    /SETTINGS_PROVIDER_BUTTON_DEBUG_ENV = 'SOL_DEBUG_SETTINGS_PROVIDER_BUTTONS'[\s\S]*\[settings:provider-buttons\] snapshot[\s\S]*debugLogNativeProviderButtons\(allProviders\)/,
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
    /ChatProviderButtonDebugLoggingEnabled\(void\)[\s\S]*SOL_DEBUG_SETTINGS_PROVIDER_BUTTONS/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /\[macos-settings:provider-buttons\] apply title=/,
  )
  assert.match(
    NATIVE_CHAT_RENDER_SOURCE,
    /\[macos-settings:provider-buttons\] detail agent=/,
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
    /ChatProviderIsConnecting\(agent\)[\s\S]*buttonAccessoryLabel = @"Cancel"[\s\S]*@"type" : @"cancel-agent"[\s\S]*accessoryButton[\s\S]*applyChatButtonStyle:@"secondary" title:buttonAccessoryLabel enabled:YES/,
  )
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /case 'cancel-agent'[\s\S]*cancelAgentAuth\(providerId\)[\s\S]*setNativeChatAgentConnectState\(providerId, 'idle'\)/,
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

test('native settings refreshes provider state after Pi config file edits', () => {
  assert.match(
    SETTINGS_ROUTER_SOURCE,
    /chokidar\.watch\(\[getPiAuthPath\(\), getPiModelsPath\(\)\]/,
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

test('native custom providers row uses the Sol logo artwork', () => {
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
