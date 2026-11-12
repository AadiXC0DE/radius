import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

const repoRoot = resolve(import.meta.dirname, '../..')

function readBrowserShellSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function readNativeSettingsSource(): string {
  const nativeSettingsRoot = resolve(repoRoot, 'native/macos-settings/src')
  const chunks: string[] = []

  function collectSources(directory: string): void {
    for (const entry of readdirSync(directory).sort()) {
      const fullPath = resolve(directory, entry)
      if (statSync(fullPath).isDirectory()) {
        collectSources(fullPath)
      } else if (entry.endsWith('.mm')) {
        chunks.push(readFileSync(fullPath, 'utf8'))
      }
    }
  }

  collectSources(nativeSettingsRoot)
  return chunks.join('\n')
}

function assertOrdered(source: string, patterns: RegExp[], label: string): void {
  let offset = 0
  for (const pattern of patterns) {
    const match = pattern.exec(source.slice(offset))
    assert.ok(match, `${label}: missing ${pattern}`)
    offset += match.index + match[0].length
  }
}

test('browser import NUX mode promotes Chrome last-used profile without opening a browser window', () => {
  const dialog = readBrowserShellSource('src/main/features/profiles/import/browser-import-dialog.ts')
  const discovery = readBrowserShellSource('src/main/features/profiles/import/browser-import-discovery.ts')
  const main = readBrowserShellSource('src/main/index.ts')
  const launch = readBrowserShellSource('src/main/features/profiles/import/browser-import-launch.ts')

  assert.match(discovery, /last_used\?: string/)
  assert.match(discovery, /lastUsedProfileDirectoryName/)
  assert.match(discovery, /compareChromiumProfileDirectoryNames\(a, b, lastUsedProfileDirectoryName\)/)

  assert.match(dialog, /function readChromiumLastUsedProfileDirectoryName/)
  assert.match(dialog, /profile\?: \{ last_used\?: string \}/)
  assert.match(dialog, /function preferredChromeImportProfile/)
  assert.match(dialog, /if \(profile\.browser !== 'chrome'\) return false/)
  assert.match(dialog, /basename\(profile\.profilePath\) === lastUsed/)
  assert.match(dialog, /function importedProfileForSource/)
  assert.match(dialog, /entry\.sourceBrowser === sourceProfile\.browser/)
  assert.match(dialog, /entry\.sourceProfilePath === sourceProfilePath/)
  assert.match(dialog, /function prioritizeImportedProfiles/)

  assertOrdered(dialog, [
    /const diaTabsRefresh = await refreshDiaPinnedTabsForSelectedProfiles\(selectedProfiles\)/,
    /selectedProfiles = diaTabsRefresh\.profiles/,
    /const preferredSelectedProfile = preferredChromeImportProfile\(selectedProfiles\) \?\? selectedProfiles\[0\] \?\? null/,
    /const importInputProfiles = selectedProfiles\.map/,
    /importResult = await runBrowserImport\(\{ profiles: importInputProfiles \}\)/,
    /const preferredImportedProfile = importedProfileForSource/,
    /const prioritizedImportedProfiles = prioritizeImportedProfiles\(importedProfiles, preferredImportedProfile\)/,
    /return prioritizedImportedProfiles/,
  ], 'Chrome preferred profile ordering')

  assert.match(launch, /type BrowserImportLaunchMode = 'nux' \| 'in-app'/)
  assert.match(launch, /async function runBrowserImportLaunch/)
  assert.match(launch, /const shouldSetDefaultProfile = options\.mode === 'nux'/)
  assert.match(launch, /const shouldOpenProfileWindow = options\.mode === 'in-app'/)
  assert.match(main, /async function importFromAnotherBrowser\(options: \{[\s\S]*?mode: BrowserImportLaunchMode[\s\S]*?discovered\?: DiscoverBrowserImportsResult[\s\S]*?\}\): Promise<BrowserImportLaunchResult \| null>/)

  assertOrdered(launch, [
    /const shouldSetDefaultProfile = options\.mode === 'nux'/,
    /const shouldOpenProfileWindow = options\.mode === 'in-app'/,
    /const profiles = await deps\.runBrowserImportWizard\(\)/,
    /const preferredProfile = profiles\[0\]/,
    /if \(shouldSetDefaultProfile\) \{\s*deps\.setDefaultProfile\(preferredProfile\.id\)\s*\}/,
    /const openResult = shouldOpenProfileWindow[\s\S]*?\? deps\.openProfileWindow\(preferredProfile\.id\)[\s\S]*?: undefined/,
    /deps\.refreshSettingsWindow\(\{ profileId: preferredProfile\.id, section: 'profiles' \}\)/,
  ], 'NUX import promotes imported profile to default')
})

test('native NUX makes non-interactive content draggable without stealing control clicks', () => {
  const nuxController = readBrowserShellSource('native/macos-settings/src/controllers/nux/nux_window_controller.inc.mm')

  assert.match(nuxController, /static BOOL RadiusNuxViewConsumesMouseDown\(NSView\* view\)/)
  assert.match(nuxController, /\[current isKindOfClass:RadiusNuxWelcomeLetterView\.class\]\) \{\s*return YES;/)
  assert.match(nuxController, /\[current isKindOfClass:NSButton\.class\]\) \{\s*return YES;/)
  assert.match(nuxController, /field\.enabled && \(field\.editable \|\| field\.selectable\)/)
  assert.match(nuxController, /\[current isKindOfClass:NSImageView\.class\]\) \{\s*continue;/)
  assert.match(nuxController, /class_getMethodImplementation\(viewClass, @selector\(mouseDown:\)\)/)
  assert.match(nuxController, /mouseDownImplementation != baseMouseDownImplementation/)
  assert.match(nuxController, /mouseDraggedImplementation != baseMouseDraggedImplementation/)
  assert.match(nuxController, /@implementation RadiusNuxAuthFormPaneView[\s\S]*?- \(BOOL\)mouseDownCanMoveWindow \{\s*return YES;[\s\S]*?\[self\.window performWindowDragWithEvent:event\]/)
  assert.match(nuxController, /event\.type == NSEventTypeLeftMouseDown[\s\S]*?\[contentView hitTest:contentPoint\][\s\S]*?!RadiusNuxViewConsumesMouseDown\(hitView\)[\s\S]*?\[self performWindowDragWithEvent:event\]/)
})

test('in-app browser import opens the imported profile without replacing the existing default', () => {
  const main = readBrowserShellSource('src/main/index.ts')

  assert.match(main, /importFromAnotherBrowser: \(\) => \{\s*void importFromAnotherBrowser\(\{ mode: 'in-app' \}\)\s*\}/)
  assert.match(main, /importChromeProfile: \(\) => importFromAnotherBrowser\(\{ mode: 'in-app' \}\)/)
  assert.match(main, /closeSourceWindow: \(\{ importedWindowId \}\) => \{/)
  assert.match(main, /closeBrowserImportSourceWindow\(\{/)
  assert.doesNotMatch(main, /importFromAnotherBrowser\(\)/)
  assert.doesNotMatch(main, /importChromeProfile: importFromAnotherBrowser/)
  assert.doesNotMatch(main, /profileRegistry\.setDefaultProfile\(preferredProfile\.id\)/)
})

test('browser import progress paints and yields before heavy Chrome import work', () => {
  const dialog = readBrowserShellSource('src/main/features/profiles/import/browser-import-dialog.ts')
  const orchestrator = readBrowserShellSource('src/main/features/profiles/import/browser-import-orchestrator.ts')
  const nativeBridge = readNativeSettingsSource()

  assert.match(dialog, /const IMPORT_PROGRESS_PAINT_DELAY_MS = 50/)
  assert.match(dialog, /function waitForImportProgressPaint/)
  assert.match(dialog, /setTimeout\(resolve, IMPORT_PROGRESS_PAINT_DELAY_MS\)/)

  assertOrdered(dialog, [
    /bridge\.showBrowserImportProgress\(\{/,
    /await waitForImportProgressPaint\(\)/,
    /const requestedSecretProfiles = selectedProfiles\.filter/,
    /await prepareBrowserSecretImportAccess/,
    /const importInputProfiles = selectedProfiles\.map/,
    /importResult = await runBrowserImport\(\{ profiles: importInputProfiles \}\)/,
  ], 'progress UI paints before secret/import work')

  assert.match(orchestrator, /const IMPORT_PROFILE_STAGE_YIELD_MS = 16/)
  assert.match(orchestrator, /function waitForImportProfileStageYield/)
  assertOrdered(orchestrator, [
    /for \(const profileInput of input\.profiles\) \{/,
    /await waitForImportProfileStageYield\(\)/,
    /profiles\.push\(await runSingleBrowserImport\(profileInput\)\)/,
    /await waitForImportProfileStageYield\(\)/,
  ], 'per-profile import yields')

  assert.match(nativeBridge, /ImportFlowAnimationView/)
  assert.match(nativeBridge, /NSMutableArray<CALayer\*>\* flowDotLayers/)
  assert.match(
    nativeBridge,
    /CGFloat iconSize = 60\.0;[\s\S]*?NSMidX\(tileRect\) - iconSize \/ 2\.0,[\s\S]*?NSMidY\(tileRect\) - iconSize \/ 2\.0/,
  )
  assert.match(nativeBridge, /static CGFloat ImportFlowRadiusIconBubbleStrokeInset\(void\)/)
  assert.match(nativeBridge, /static CGFloat ImportFlowStreamDestinationY\(void\)/)
  assert.match(nativeBridge, /NSMaxY\(ImportFlowRadiusIconSourceRect\(\)\) - ImportFlowRadiusIconBubbleStrokeInset\(\)/)
  assert.match(nativeBridge, /CGFloat verticalJitter = sin\(\(CGFloat\)index \* 1\.71\) \* 5\.0/)
  assert.match(nativeBridge, /CGFloat sourceStartY = NSMaxY\(ImportFlowBrowserIconSourceRect\(\)\)/)
  assert.match(nativeBridge, /CGFloat sourceEndY = ImportFlowStreamDestinationY\(\)/)
  assert.match(nativeBridge, /NSMidX\(ImportFlowBrowserIconSourceRect\(\)\) \+ ImportFlowDotOffset\(index\)/)
  assert.match(nativeBridge, /sourceStartY \+ clampedProgress \* \(sourceEndY - sourceStartY\) \+ verticalJitter/)
  assert.doesNotMatch(nativeBridge, /ImportFlowPathPoint/)
  assert.doesNotMatch(nativeBridge, /ImportFlowPathTangent/)
  assert.doesNotMatch(nativeBridge, /laneEnvelope/)
  assert.doesNotMatch(nativeBridge, /ImportFlowCubicPoint/)
  assert.doesNotMatch(nativeBridge, /NSMakePoint\(224\.0, 182\.0\)/)
  assert.doesNotMatch(nativeBridge, /NSMakePoint\(246\.0, 348\.0\)/)
  assert.match(nativeBridge, /\[self showImportStepView:self\.importContent direction:1\.0 animated:NO\]/)
  assert.match(nativeBridge, /static NSSize BrowserImportImageSourceSize\(NSImage\* image\)/)
  assert.match(nativeBridge, /representation\.pixelsWide/)
  assert.match(nativeBridge, /NSSize sourceSize = \[self flowImageSourceSize\]/)
  assert.match(nativeBridge, /kImportFlowDesignWidth = 380\.0/)
  assert.match(nativeBridge, /kImportFlowDesignHeight = 544\.0/)
  assert.match(nativeBridge, /CGFloat scaleX = NSWidth\(destination\) \/ kImportFlowDesignWidth/)
  assert.match(nativeBridge, /CGFloat scaleY = NSHeight\(destination\) \/ kImportFlowDesignHeight/)
  assert.doesNotMatch(nativeBridge, /CGFloat scaleX = NSWidth\(destination\) \/ sourceSize\.width/)
  assert.doesNotMatch(nativeBridge, /NSWidth\(destination\) \/ self\.flowImage\.size\.width/)
  assert.match(nativeBridge, /NSRect destination = \[self flowImageDestinationForBounds:bounds\]/)
  assert.doesNotMatch(nativeBridge, /AspectFillRect\(self\.flowImage\.size, bounds\)/)
  assert.match(nativeBridge, /drawBrowserIconInDestination/)
  assert.match(nativeBridge, /browserIconDestinationRectForDestination/)
  assert.match(nativeBridge, /\[self\.browserIcon drawInRect:iconFrame/)
  assert.match(nativeBridge, /NSMidX\(tileRect\) - iconSize \/ 2\.0/)
  assert.match(nativeBridge, /RADIUS_BROWSER_IMPORT_DEBUG/)
  assert.doesNotMatch(nativeBridge, /browserIconForegroundLayer/)
  assert.doesNotMatch(nativeBridge, /browserTileForegroundLayer/)
  assert.match(nativeBridge, /view\.layer\.hidden = !visible/)
  assert.doesNotMatch(nativeBridge, /NSImageView\* browserIconView/)
  assert.match(nativeBridge, /CAKeyframeAnimation\* positionAnimation/)
  assert.match(nativeBridge, /CAAnimationGroup\* group/)
  assert.match(nativeBridge, /removeAnimationForKey:@"import-flow-dot"/)
  assert.doesNotMatch(nativeBridge, /NSTimer\* flowTimer/)
  assert.doesNotMatch(nativeBridge, /advanceFlow:/)
})

test('browser import surfaces discovery failures and permits a real rescan', () => {
  const dialog = readBrowserShellSource('src/main/features/profiles/import/browser-import-dialog.ts')
  const main = readBrowserShellSource('src/main/index.ts')
  const nativeBridge = readNativeSettingsSource()

  assert.match(dialog, /warnings: discovered\.warnings/)
  assert.match(dialog, /if \(!result\.rediscover\) break/)
  assert.match(dialog, /discovered = await \(chromeAccessActive\s*\? discoverBrowserImportsWithGrantedAccess\(\)\s*: discoverBrowserImportsInBackground\(\)\)/)
  assert.match(main, /nativeNuxBrowserImportDiscovery\.consume\(\)/)
  assert.match(main, /nativeNuxBrowserImportDiscovery\.reset\(\)/)
  assert.match(nativeBridge, /import_rediscovery_requested/)
  assert.match(nativeBridge, /kBrowserImportRediscoverResponse/)
  assert.match(nativeBridge, /Some browser profiles could not be read\./)
  assert.match(nativeBridge, /NSString\* retryTitle = @"Try Again"/)
  assert.match(nativeBridge, /@"rediscover" : @YES/)
  assert.match(nativeBridge, /@"chromeAccessGranted" : @\(chromeAccessGranted\)/)

  const bridge = readBrowserShellSource('native/macos-settings/src/common/chrome_import_access.inc.mm')
  assert.match(bridge, /RadiusChromeImportSecurityScopedBookmark/)
  assert.match(bridge, /bookmarkDataWithOptions:NSURLBookmarkCreationWithSecurityScope/)
  assert.match(bridge, /startAccessingSecurityScopedResource/)
  assert.match(bridge, /contentsOfDirectoryAtURL/)
})

test('native NUX pins its window to light appearance', () => {
  const nativeNux = readBrowserShellSource('native/macos-settings/src/controllers/nux/nux_window_controller.inc.mm')

  assert.match(
    nativeNux,
    /static void RadiusNuxApplyLightAppearance\(NSWindow\* window\) \{[\s\S]*?NSAppearance\* lightAppearance = \[NSAppearance appearanceNamed:NSAppearanceNameAqua\];[\s\S]*?window\.appearance = lightAppearance;[\s\S]*?window\.contentView\.appearance = lightAppearance;[\s\S]*?\}/,
    'NUX should resolve dynamic AppKit text colors against Aqua even when the app is in dark mode',
  )
  assertOrdered(nativeNux, [
    /if \(!self\.panel\) \{[\s\S]*?\[self\.backdropView addSubview:self\.sceneView\];[\s\S]*?\}/,
    /RadiusNuxApplyLightAppearance\(self\.panel\);/,
    /RadiusAgentActivateApp\(\);/,
  ], 'NUX applies light appearance before rendering scenes')
})

test('Chrome permission recovery is conditional and retains the import host', () => {
  const dialog = readBrowserShellSource('src/main/features/profiles/import/browser-import-dialog.ts')
  const nativeDialog = readBrowserShellSource('native/macos-settings/src/controllers/dialogs/browser_import_dialog_window.inc.mm')
  const access = readBrowserShellSource('native/macos-settings/src/dialogs/browser-import/chrome_access.inc.mm')

  assert.match(dialog, /chromeAccessRequired && !byBrowser\.has\('chrome'\)/)
  assert.match(dialog, /if \(result\.chromeAccessGranted\)[\s\S]*?discovered = await discoverBrowserImportsWithGrantedAccess\(\)[\s\S]*?resumeChromeImport = true/)
  assert.match(dialog, /bridge\.restoreChromeImportAccess\(\)[\s\S]*?await discoverBrowserImportsWithGrantedAccess\(\)/)
  assert.doesNotMatch(dialog, /\bdiscoverBrowserImports\(/)
  assert.match(dialog, /Chrome is accessible, but no profiles were found/)
  assert.match(nativeDialog, /\[selectedBrowserId isEqualToString:@"chrome"\] && chromeAccessRequired/)
  assert.match(nativeDialog, /BOOL reusingImportPanel = resumeChromeImport/)
  assert.match(nativeDialog, /panel = self\.browserImportPanel/)
  assert.match(access, /Give Radius access to Google Chrome/)
  assert.match(access, /SettingsAssetImage\(@"settings\/browser-import\/chrome-import-access-hero\.png"\)/)
  assert.match(access, /beginSheetModalForWindow:window/)
  assert.match(access, /if \(response != NSModalResponseOK\) \{\s*EmitChromeImportAccessEvent\(@"cancelled",[^\n]+\);\s*return;/)
  assert.match(access, /kBrowserImportChromeAccessGrantedResponse[\s\S]*?closePanel:NO/)
  assert.match(access, /kBrowserImportSkipResponse[\s\S]*?closePanel:NO/)
  assert.doesNotMatch(access, /Checking Google Chrome profiles/)
  assert.match(nativeDialog, /accessResponse == kBrowserImportChromeAccessGrantedResponse[\s\S]*?chromeAccessGranted = YES;[\s\S]*?shouldShowPasswordPrompt = YES;[\s\S]*?continue;/)
})

test('native NUX keeps text-bearing cards on integral geometry', () => {
  const nativeBridge = readNativeSettingsSource()
  const nuxSource = readBrowserShellSource('native/macos-settings/src/controllers/nux/nux_window_controller.inc.mm')

  function methodSource(methodName: string, nextMethodName: string): string {
    const start = nuxSource.indexOf(methodName)
    const end = nuxSource.indexOf(nextMethodName, start + methodName.length)
    assert.ok(start >= 0 && end > start, `${methodName} should be present`)
    return nuxSource.slice(start, end)
  }

  assert.match(nativeBridge, /static NSRect RadiusNuxIntegralRect\(NSRect rect\)/)
  assert.match(nativeBridge, /static NSRect RadiusNuxCenteredIntegralRect\(NSRect bounds, CGFloat width, CGFloat height\)/)

  for (const source of [
    methodSource('- (void)renderSubscriptionScene {', '- (void)renderPrivacyScene {'),
    methodSource('- (void)renderPrivacyScene {', '- (void)renderDefaultBrowserScene {'),
    methodSource('- (void)renderDefaultBrowserScene {', '- (void)renderStampRevealScene {'),
    methodSource('- (void)renderStampRevealScene {', '- (NSArray<NSString*>*)cardOpeningFramePaths {'),
  ]) {
    assert.match(source, /const CGFloat cardHeight = 545\.0/)
    assert.match(source, /NSRect cardFrame = RadiusNuxCenteredIntegralRect\(bounds, cardWidth, cardHeight\);/)
    assert.doesNotMatch(source, /NSMidY\(bounds\) - cardHeight \/ 2\.0/)
  }

  const postcardSource = methodSource('- (void)renderPostcardScene {', '- (void)renderCompletedPostcardSceneForNavigation {')
  const openingSource = methodSource('- (void)startCardOpeningScene {', '- (void)renderCardOpeningFrame {')
  const advanceOpeningSource = methodSource('- (void)advanceCardOpeningFrame:(NSTimer*)timer {', '- (void)beginReadingCardAnimation {')
  const beginReadingSource = methodSource('- (void)beginReadingCardAnimation {', '- (void)finishReadingCardAnimation:(NSTimer*)timer {')
  const openingSoundSource = methodSource('- (void)playEnvelopeOpeningSoundIfConfigured {', '- (void)stopEnvelopeOpeningSound {')
  assert.match(openingSource, /scheduledTimerWithTimeInterval:\(1\.0 \/ 10\.0\)/)
  assert.match(openingSource, /\[self playEnvelopeOpeningSoundIfConfigured\]/)
  assert.match(openingSoundSource, /sound\.loops = YES/)
  assert.match(openingSoundSource, /sound\.volume = RadiusNuxEnvelopeOpeningSoundVolume/)
  assert.match(nativeBridge, /static const CGFloat RadiusNuxEnvelopeOpeningSoundVolume = 0\.12/)
  assert.match(beginReadingSource, /\[self stopEnvelopeOpeningSound\]/)
  assertOrdered(advanceOpeningSource, [
    /self\.cardFrameIndex >= \(NSInteger\)frames\.count - 1/,
    /\[self beginReadingCardAnimation\]/,
    /self\.cardFrameIndex \+= 1/,
    /\[self renderCardOpeningFrame\]/,
  ], 'NUX plays each ordered envelope frame before switching to the final message')
  assert.match(postcardSource, /NSString\* openFramePath = openingFrames\.lastObject/)
  assert.match(postcardSource, /postcardImageSize\.height \/ postcardImageSize\.width/)
  assert.match(postcardSource, /NSRect cardFrame = RadiusNuxCenteredIntegralRect\(bounds, cardWidth, cardHeight\)/)
  assert.match(postcardSource, /if \(step >= 3\) cardFrame\.origin\.y -= 24\.0/)
  assert.match(postcardSource, /initWithFrame:cardFrame/)
  assert.match(postcardSource, /messageLabel\.frame = RadiusNuxIntegralRect/)
  assert.match(postcardSource, /cardWidth \* 0\.10, cardHeight \* 0\.38, cardWidth \* 0\.65, cardHeight \* 0\.50/)
  assert.doesNotMatch(postcardSource, /addStampToCard/)
  assert.doesNotMatch(postcardSource, /cardContainer\.layer\.transform = CATransform3DMakeRotation/)
})

test('NUX import handoff keeps the existing panel in place', () => {
  const main = readBrowserShellSource('src/main/index.ts')
  const nativeBridge = readNativeSettingsSource()

  assert.match(main, /nativeNuxBrowserImportDiscovery\.prewarm/)
  assert.match(main, /const discovered = await nativeNuxBrowserImportDiscovery\.consume\(\)/)
  assert.match(main, /await importFromAnotherBrowser\(\{\s*mode: 'nux',\s*discovered,\s*\}\)/)
  assert.match(main, /const authenticatedHarnesses = await nativeNuxAuthenticatedHarnesses\(\)[\s\S]*?bridge\.updateNuxWindow\(\{\s*phase: 'subscription',\s*agentHarnesses: nativeNuxAgentHarnesses\(\),\s*authenticatedHarnesses,\s*assets: nativeNuxAssets\(\),\s*\}\)/)
  assert.match(nativeBridge, /- \(void\)startImport:\(id\)sender \{[\s\S]*?if \(self\.importStartRequested\) return;[\s\S]*?EmitNuxActionPayload\(@\{@"type" : @"start-import"\}\)/)
  assert.doesNotMatch(nativeBridge, /- \(void\)startImport:\(id\)sender \{[\s\S]*?\[self renderImportLoadingScene\]/)
  assert.match(nativeBridge, /renderSubscriptionScene/)
  assert.match(nativeBridge, /closeWindow:NO/)
  assert.match(nativeBridge, /BOOL isAlreadyImportPhase = \[self\.phase isEqualToString:@"import"\] && self\.currentSceneContainer\.superview == self\.sceneView/)
  assert.match(nativeBridge, /nux-import-content-opacity-in/)
  assert.match(nativeBridge, /if \(!isEmbeddedNuxPresentation && !reusingImportPanel\) \{\s*\[panel center\];\s*RadiusAgentApplyWindowPlacement\(panel\);\s*\}/)
  assert.doesNotMatch(nativeBridge, /\[panel center\];\s*\[panel makeKeyAndOrderFront:nil\];/)
})

test('NUX finishes with default-browser choice and collectible stamp screen', () => {
  const main = readBrowserShellSource('src/main/index.ts')
  const nativeSettingsBridge = readBrowserShellSource('src/main/features/settings/native-settings-bridge.ts')
  const applicationMenu = readBrowserShellSource('src/main/lib/application-menu.ts')
  const piAuth = readBrowserShellSource('src/main/lib/pi/pi-auth.ts')
  const agentAuth = readBrowserShellSource('src/main/lib/agent-auth/agent-auth-service.ts')
  const builderConfig = readBrowserShellSource('electron-builder.yml')
  const nuxFonts = readBrowserShellSource('native/macos-settings/src/ui/nux_fonts.inc.mm')
  const nuxController = readBrowserShellSource('native/macos-settings/src/controllers/nux/nux_window_controller.inc.mm')
  const nuxAuthControls = readBrowserShellSource('native/macos-settings/src/ui/nux_auth_controls.inc.mm')
  const nativeBridge = readNativeSettingsSource()
  const finishNuxStart = nativeBridge.indexOf('- (void)finishNux:')
  const finishNuxEnd = nativeBridge.indexOf('- (void)selectSubscriptionProviderId:', finishNuxStart)
  const finishNuxSource = nativeBridge.slice(finishNuxStart, finishNuxEnd)

  assert.match(nativeSettingsBridge, /\| 'privacy'/)
  assert.match(nativeSettingsBridge, /\| 'default-browser'/)
  assert.match(nativeSettingsBridge, /\| 'stamp'/)
  assert.doesNotMatch(nativeSettingsBridge, /\| 'command-line-tool'/)
  assert.match(nativeSettingsBridge, /\| \{ type: 'set-content-blocking'; enabled: boolean \}/)
  assert.match(nativeSettingsBridge, /\| \{ type: 'set-default-browser' \}/)
  assert.match(nativeSettingsBridge, /\| \{ type: 'show-stamp' \}/)
  assert.doesNotMatch(nativeSettingsBridge, /commandLineTool/)
  assert.match(nativeSettingsBridge, /privacyHeroImagePath\?: string/)
  assert.match(nativeSettingsBridge, /defaultBrowserHeroImagePath\?: string/)
  assert.match(nativeSettingsBridge, /stampPageBackgroundImagePath\?: string/)
  assert.match(nativeSettingsBridge, /sansRegularFontPath\?: string/)
  assert.match(nativeSettingsBridge, /sansMediumFontPath\?: string/)
  assert.match(nativeSettingsBridge, /accentFontPath\?: string/)
  assert.match(nativeSettingsBridge, /monoRegularFontPath\?: string/)
  assert.match(nativeSettingsBridge, /monoMediumFontPath\?: string/)
  assert.match(nativeSettingsBridge, /envelopeOpeningAudioPath\?: string/)
  assert.match(nativeSettingsBridge, /launchAudioPath\?: string/)
  assert.match(nativeSettingsBridge, /pixelTransitionAudioPath\?: string/)
  assert.match(nativeSettingsBridge, /stampId\?: string/)
  assert.match(nativeSettingsBridge, /stampDisplayName\?: string/)
  assert.match(nativeSettingsBridge, /stampGrayImagePath\?: string/)
  assert.match(nativeSettingsBridge, /stampColorImagePath\?: string/)
  assert.match(nativeSettingsBridge, /stampOwnerTag\?: string/)
  assert.match(nativeSettingsBridge, /lastName\?: string/)
  assert.match(nativeSettingsBridge, /\| \{ type: 'reroll-stamp'; stampId\?: string \}/)
  assert.match(main, /privacyHeroImagePath: resolveBrowserShellAssetPath\('settings\/nux\/privacy-hero\.png'\)/)
  assert.match(main, /defaultBrowserHeroImagePath: resolveBrowserShellAssetPath\('settings\/nux\/default-browser-hero\.png'\)/)
  assert.match(main, /stampPageBackgroundImagePath: resolveBrowserShellAssetPath\('settings\/nux\/stamp_page_background\.png'\)/)
  assert.match(main, /resolveBundledNativeNuxStampAssetPath/)
  assert.match(main, /pendingNativeNuxStampImagePaths/)
  assert.match(main, /cachedNativeNuxStampImagePaths/)
  assert.match(main, /sansRegularFontPath: resolveNativeNuxBrandFontPath\('fk\/FKGroteskTrial-Regular\.otf'\)/)
  assert.match(main, /sansMediumFontPath: resolveNativeNuxBrandFontPath\('fk\/FKGroteskTrial-Medium\.otf'\)/)
  assert.match(main, /accentFontPath: resolveNativeNuxBrandFontPath\('fk\/FKRasterRomanCompactTrial-Blended\.otf'\)/)
  assert.match(main, /monoRegularFontPath: resolveNativeNuxBrandFontPath\('dm-mono\/dm-mono-400\.ttf'\)/)
  assert.match(main, /monoMediumFontPath: resolveNativeNuxBrandFontPath\('dm-mono\/dm-mono-500\.ttf'\)/)
  assert.match(main, /envelopeOpeningAudioPath: resolveBrowserShellAssetPath\('settings\/nux\/envelope-opening\.mp3'\)/)
  assert.match(main, /launchAudioPath: resolveBrowserShellAssetPath\('settings\/nux\/a-new-way-to-work\.mp3'\)/)
  assert.match(main, /pixelTransitionAudioPath: resolveBrowserShellAssetPath\('settings\/nux\/pixel-transition\.mp3'\)/)
  assert.match(main, /resolveNativeNuxBrandFontPath\(relativePath: string\): string/)
  assert.match(main, /resolveBrowserShellAssetPath\(join\('brand\/fonts', relativePath\)\)/)
  assert.match(main, /\.\.\/packages\/brand\/src\/fonts/)
  assert.match(main, /function resolveNativeNuxOrnamentPath\(relativePath: string\): string/)
  assert.match(main, /resolveBrowserShellAssetPath\(join\('brand\/ornaments', relativePath\)\)/)
  assert.match(main, /\.\.\/packages\/brand\/src\/assets\/ornaments/)
  assert.match(main, /cardOpeningFramePaths: Array\.from\(\{ length: 35 \}/)
  assert.match(main, /resolveNativeNuxOrnamentPath\(join\('card-opening', `frame_\$\{index \+ 1\}\.png`\)\)/)
  assert.doesNotMatch(main, /postmarkLinesPath/)
  assert.doesNotMatch(main, /vintageLetterPath/)
  assert.doesNotMatch(main, /postcardBackPath/)
  assert.match(builderConfig, /from: \.\.\/packages\/brand\/src\/assets\/ornaments[\s\S]*to: assets\/brand\/ornaments/)
  assert.match(builderConfig, /from: \.\.\/packages\/brand\/src\/fonts\/fk[\s\S]*to: assets\/brand\/fonts\/fk/)
  assert.match(builderConfig, /from: \.\.\/packages\/brand\/src\/fonts\/dm-mono[\s\S]*to: assets\/brand\/fonts\/dm-mono/)
  assert.match(builderConfig, /card-opening\/frame_\*\.png/)
  assert.doesNotMatch(builderConfig, /postmark-lines\.png/)
  assert.doesNotMatch(builderConfig, /radius-postcard-back\.png/)
  assert.match(main, /await rerollNativeNuxStamp\(bridge, action\.stampId\)/)
  assert.match(main, /if \(action\.type === 'set-content-blocking'\) \{[\s\S]*?applyNativeNuxContentBlockingChoice\(action\.enabled\)[\s\S]*?phase: 'default-browser'/)
  assert.match(main, /if \(action\.type === 'set-default-browser'\) \{[\s\S]*?setDefaultBrowser\(\)[\s\S]*?refreshApplicationMenu\(\)[\s\S]*?showNativeNuxStamp\(bridge\)/)
  assert.match(main, /if \(action\.type === 'show-stamp'\) \{[\s\S]*?showNativeNuxStamp\(bridge\)/)
  assert.doesNotMatch(main, /commandLineTool/)
  assert.match(main, /if \(action\.type === 'close'\) \{[\s\S]*?bridge\.closeNuxWindow\(\)/)
  assert.match(applicationMenu, /NUX 8: Privacy/)
  assert.match(applicationMenu, /NUX 9: Default Browser/)
  assert.match(applicationMenu, /NUX 10: Stamp/)
  assert.doesNotMatch(applicationMenu, /Command Line Tool/)
  assert.ok(finishNuxStart >= 0 && finishNuxEnd > finishNuxStart)

  assert.match(nativeBridge, /#import <CoreText\/CoreText\.h>/)
  assert.match(nativeBridge, /CTFontManagerRegisterFontsForURL/)
  assert.match(nativeBridge, /RadiusNuxRegisterDisplayFontAtPath/)
  assert.match(nativeBridge, /@"sansRegularFontPath"/)
  assert.match(nativeBridge, /@"accentFontPath"/)
  assertOrdered(nuxFonts, [
    /if \(!\[NSFileManager\.defaultManager fileExistsAtPath:normalizedPath\]\) \{[\s\S]*?return;[\s\S]*?\}/,
    /@synchronized\(attemptedFontPaths\) \{[\s\S]*?\[attemptedFontPaths addObject:normalizedPath\];[\s\S]*?\}/,
    /CTFontManagerRegisterFontsForURL/,
  ], 'display font registration leaves missing assets retryable')
  assert.match(nativeBridge, /NSArray<NSString\*>\* fontAssetKeys = @\[[\s\S]*?@"sansRegularFontPath"[\s\S]*?@"monoMediumFontPath"[\s\S]*?\];/)
  assert.match(nativeBridge, /DictionaryValue\(\[self assetDictionary\], assetKey\)/)
  assert.match(nativeBridge, /\[self registerDisplayFontFromAssets\]/)
  assert.match(nuxFonts, /RadiusNuxSansFont\(CGFloat size, NSFontWeight weight\)/)
  assert.match(nuxFonts, /RadiusNuxAccentFont\(CGFloat size\)/)
  assert.match(nuxFonts, /RadiusNuxMonoFont\(CGFloat size, NSFontWeight weight\)/)
  assert.match(nuxFonts, /RadiusNuxLandingHeadline\(NSString\* leadingText/)
  assert.match(nuxFonts, /paragraphStyle\.alignment = NSTextAlignmentCenter/)
  assert.match(nuxFonts, /NSMakeRange\(leading\.length, accent\.length - 1\)/)
  assert.match(nuxFonts, /RadiusNuxDisplayFont\(CGFloat size, NSFontWeight weight\)[\s\S]*?RadiusNuxSansFont\(size, weight\)/)
  assert.match(nuxFonts, /RadiusNuxSecureTextFont\(CGFloat size\)[\s\S]*?\[NSFont systemFontOfSize:size weight:NSFontWeightRegular\]/)
  assert.match(nuxFonts, /RadiusNuxDisplayText\(NSString\* string\)[\s\S]*?return string \?: @"";/)
  assert.doesNotMatch(nuxFonts, /RadiusNuxAteliaFont/)
  assert.doesNotMatch(nativeBridge, /RadiusNuxHandwritingFont/)
  assert.doesNotMatch(nuxController, /\[NSFont (?:systemFontOfSize|monospacedSystemFontOfSize|boldSystemFontOfSize):/)
  assert.doesNotMatch(nuxAuthControls, /\[NSFont (?:systemFontOfSize|monospacedSystemFontOfSize|boldSystemFontOfSize):/)
  assert.match(nativeBridge, /RadiusNuxLandingHeadline\(@"A new way to ", @"work", 36\.0, NSColor\.whiteColor\)/)
  assert.match(nativeBridge, /RadiusNuxLandingHeadline\(@"Everything you need, just ", @"one tab away", 36\.0, NSColor\.whiteColor\)/)
  assert.match(nativeBridge, /RadiusNuxLandingHeadline\(@"Your browser is now your ", @"IDE", 36\.0, NSColor\.whiteColor\)/)
  assert.doesNotMatch(nativeBridge, /RadiusNuxDisplayText\(@"A NEW WAY TO WORK"\)/)
  assert.match(nativeBridge, /- \(void\)renderPrivacyScene/)
  assert.match(nativeBridge, /RadiusNuxScreenTitleText\(YES, @"Skip the ads and trackers"\)/)
  assert.match(nativeBridge, /Browse with fewer distractions thanks to a built-in ad blocker\. You can always use your own Chrome extensions too\./)
  assert.match(nativeBridge, /settings\/nux\/privacy-hero\.png/)
  assert.match(nativeBridge, /Yes, use our built in Radius Adblock/)
  assert.match(nativeBridge, /No, I want to wait 30 seconds to watch a YouTube video\./)
  assert.match(nativeBridge, /buttonWithTitle:@"Next ↩" target:self action:@selector\(confirmPrivacyChoice:\)/)
  assert.match(nativeBridge, /privacyNextButton\.enabled = hasSelection/)
  assert.match(nativeBridge, /- \(void\)confirmPrivacyChoice:\(id\)sender \{[\s\S]*?@"type" : @"set-content-blocking"[\s\S]*?@"enabled" : @\(\[choice isEqualToString:@"yes"\]\)/)
  assert.match(nativeBridge, /- \(void\)renderDefaultBrowserScene/)
  assert.match(nativeBridge, /RadiusNuxScreenTitleText\(YES, @"Settle down with Radius"\)/)
  assert.match(nativeBridge, /settings\/nux\/default-browser-hero\.png/)
  assert.match(nativeBridge, /Yes, make Radius my default browser/)
  assert.match(nativeBridge, /No, still exploring my options/)
  assert.match(nativeBridge, /buttonWithTitle:@"Next ↩" target:self action:@selector\(confirmDefaultBrowserChoice:\)/)
  assert.match(nativeBridge, /defaultBrowserNextButton\.enabled = hasSelection/)
  assert.match(nativeBridge, /settings\/provider-icons\/codex-logo\.png/)
  assert.match(nativeBridge, /buttonWithTitle:@"Skip" target:self action:@selector\(skipSubscription:\)/)
  assert.match(nativeBridge, /- \(void\)skipSubscription:\(id\)sender \{[\s\S]*?\[self renderPrivacyScene\]/)
  assert.match(nativeBridge, /subscriptionDeviceCode/)
  assert.match(nativeBridge, /showSubscriptionDeviceCodeModalAnimated/)
  assert.match(nativeBridge, /\[self addBottomNavigationToScene:scene\];[\s\S]*?\[self showSubscriptionDeviceCodeModalAnimated:NO\]/)
  assert.match(nativeBridge, /const CGFloat modalHeight = 294\.0/)
  assert.match(nativeBridge, /auth will open in system browser/)
  assert.match(nativeBridge, /Click the code to copy \+ continue/)
  assert.doesNotMatch(nativeBridge, /Copy this code into GitHub to finish connecting\./)
  assert.doesNotMatch(nativeBridge, /codeButton\.toolTip/)
  assert.match(nativeBridge, /buttonWithTitle:code target:self action:@selector\(copySubscriptionDeviceCode:\)/)
  assert.match(nativeBridge, /- \(void\)copySubscriptionDeviceCode:\(id\)sender \{[\s\S]*?\[\[NSPasteboard generalPasteboard\] setString:code forType:NSPasteboardTypeString\][\s\S]*?@"type" : @"open-device-code-url"[\s\S]*?@"url" : url/)
  assert.match(nativeSettingsBridge, /\| \{ type: 'open-device-code-url'; url: string \}/)
  assert.match(nativeSettingsBridge, /if \(parsed\.type === 'open-device-code-url'\) \{[\s\S]*?const url = requiredString\(parsed\.url\)[\s\S]*?type: 'open-device-code-url',[\s\S]*?url,/)
  assert.match(main, /from 'electron'/)
  assert.match(main, /import \{[^}]*\bshell\b[^}]*\} from 'electron'/)
  assert.match(main, /function isAllowedNativeNuxExternalUrl\(rawUrl: string\): boolean \{[\s\S]*?const parsed = new URL\(rawUrl\)[\s\S]*?parsed\.protocol === 'https:'[\s\S]*?\}/)
  assert.match(main, /if \(action\.type === 'open-device-code-url'\) \{[\s\S]*?if \(!isAllowedNativeNuxExternalUrl\(action\.url\)\) \{[\s\S]*?return[\s\S]*?\}[\s\S]*?await shell\.openExternal\(action\.url\)[\s\S]*?return[\s\S]*?\}/)
  assert.match(piAuth, /openDeviceCodeInBrowser\?: boolean/)
  assert.match(piAuth, /shouldOpenDeviceCodeInBrowser\?: \(\) => boolean/)
  assert.match(piAuth, /options\.shouldOpenDeviceCodeInBrowser\?\.\(\)[\s\S]*?\?\? options\.openDeviceCodeInBrowser !== false[\s\S]*?if \(shouldOpenInBrowser\) \{[\s\S]*?handleAuthInfo\(\{[\s\S]*?url: info\.verificationUri/)
  assert.match(agentAuth, /openDeviceCodeInBrowser\?: boolean/)
  assert.match(agentAuth, /subscribers: Map<AgentAuthSubscriberKey, AgentAuthConnectOptions>/)
  assert.match(agentAuth, /existing\.subscribers\.set\(agentAuthSubscriberKey\(options\), options\)/)
  assert.match(agentAuth, /deviceCodeState\.latest = info[\s\S]*?for \(const subscriber of getSubscribers\(\)\)[\s\S]*?notifyAgentAuthDeviceCodeSubscriber\(providerId, subscriber, info\)/)
  assert.match(agentAuth, /existing\.deviceCodeState\.latest[\s\S]*?notifyAgentAuthDeviceCodeSubscriber\(providerId, options, existing\.deviceCodeState\.latest\)/)
  assert.match(agentAuth, /shouldOpenDeviceCodeInBrowser: \(\) => \([\s\S]*?subscriber\.openDeviceCodeInBrowser !== false/)
  assert.match(nativeBridge, /NSString\* nextButtonTitle = @"Continue ↩"[\s\S]*?nextButton\.keyEquivalent = @"\\r"/)
  assert.doesNotMatch(nativeBridge, /GitHub opened in your browser\. Click the code to copy it/)
  assert.match(nativeBridge, /\[\[NSPasteboard generalPasteboard\] setString:code forType:NSPasteboardTypeString\]/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"default-browser"\]\) \{\s*return self\.defaultBrowserNextButton;\s*\}/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"privacy"\]\) \{\s*return self\.privacyNextButton;\s*\}/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"privacy"\]\) \{[\s\S]*?\[self confirmPrivacyChoice:sender\]/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"default-browser"\]\) \{[\s\S]*?\[self confirmDefaultBrowserChoice:sender\]/)
  assert.match(nativeBridge, /- \(void\)chooseDefaultBrowserOption:\(id\)sender \{[\s\S]*?\[self selectDefaultBrowserChoice:choice\];[\s\S]*?\}/)
  assert.match(nativeBridge, /- \(void\)confirmDefaultBrowserChoice:\(id\)sender \{[\s\S]*?EmitNuxActionPayload\(@\{@"type" : @"set-default-browser"\}\)[\s\S]*?EmitNuxActionPayload\(@\{@"type" : @"show-stamp"\}\)/)
  assert.match(nativeBridge, /EmitNuxActionPayload\(@\{@"type" : @"set-default-browser"\}\)/)
  assert.match(nativeBridge, /EmitNuxActionPayload\(@\{@"type" : @"show-stamp"\}\)/)
  assert.doesNotMatch(nativeBridge, /command-line-tool|commandLineTool|renderCommandLineToolScene/)
  assert.match(nativeBridge, /EmitNuxActionPayload\(@\{@"type" : @"close"\}\)/)
  assert.match(nativeBridge, /- \(void\)renderStampRevealScene/)
  assert.match(nativeBridge, /settings\/nux\/stamp_page_background\.png/)
  assert.doesNotMatch(nativeBridge, /Scratch to unlock!/)
  assert.doesNotMatch(nativeBridge, /RadiusNuxStampScratchView\* scratchView/)
  assert.doesNotMatch(nativeBridge, /stampScratchUnlocked/)
  assert.match(nativeBridge, /const CGFloat stampWidth = 260\.0/)
  assert.match(nativeBridge, /const CGFloat stampHeight = 350\.0/)
  assert.match(nativeBridge, /const CGFloat stampY = 74\.0/)
  assert.match(nativeBridge, /NSRect cardFrame = RadiusNuxCenteredIntegralRect\(bounds, cardWidth, cardHeight\);\s*cardFrame\.origin\.y \+= 12\.0;/)
  assert.match(nativeBridge, /const CGFloat stampStatusY = NSMaxY\(stampContentFrame\) \+ 10\.0/)
  assert.match(nativeBridge, /const CGFloat stampActionY = stampStatusY \+ 36\.0/)
  assert.match(nativeBridge, /NSImageView\* stampView/)
  assert.match(nativeBridge, /stampView\.layer\.minificationFilter = kCAFilterNearest/)
  assert.match(nativeBridge, /stampView\.layer\.magnificationFilter = kCAFilterNearest/)
  assert.match(nativeBridge, /@"stampRarity"/)
  assert.match(nativeBridge, /@"stampDropRatePercent"/)
  assert.match(nativeBridge, /NSString\* stampOwnerFirstName =/)
  assert.match(nativeBridge, /NSString\* stampOwnerLastName =/)
  assert.match(nativeBridge, /\[stampOwnerFirstName caseInsensitiveCompare:@"there"\] != NSOrderedSame/)
  assert.match(nativeBridge, /RadiusNuxLabel\(stampOwnerFirstName\.uppercaseString,[\s\S]*?NSMakeRect\(28\.0, 46\.0, stampWidth - 56\.0, 34\.0\)[\s\S]*?NSTextAlignmentLeft/)
  assert.match(nativeBridge, /RadiusNuxLabel\(stampOwnerLastName\.uppercaseString,[\s\S]*?NSMakeRect\(28\.0, 18\.0, stampWidth - 56\.0, 34\.0\)[\s\S]*?NSTextAlignmentLeft/)
  assert.match(nativeBridge, /RadiusNuxMonoFont\(24\.0, NSFontWeightBold\)/)
  assert.match(nativeBridge, /@"stampOwnerTag"/)
  assert.match(nativeBridge, /CGFloat tagWidth = MIN\(stampWidth - 56\.0, ceil\(tagLabel\.fittingSize\.width\) \+ 14\.0\)/)
  assert.match(nativeBridge, /tagLabel\.frame = NSMakeRect\(7\.0, 3\.0, tagWidth - 14\.0, 16\.0\)/)
  assert.match(nativeBridge, /NSMakeRect\(28\.0, 84\.0, tagWidth, 22\.0\)/)
  assert.match(nativeBridge, /tagPill\.layer\.cornerRadius = 5\.0/)
  assert.match(main, /stampOwnerTag: getRandomBundledStampOwnerTag\(options\.excludeOwnerTag\)/)
  assert.match(main, /excludeOwnerTag: cachedNativeNuxStampImagePaths\?\.stampOwnerTag/)
  assert.match(nativeBridge, /@"Stamp owner: %@"/)
  assert.match(main, /lastName: nativeNuxLastName\(session\)/)
  assert.match(nativeBridge, /buttonWithTitle:@"Enter Radius ↩" target:self action:@selector\(finishNux:\)/)
  assert.match(nativeBridge, /const CGFloat finishButtonWidth = 146\.0/)
  assert.match(nativeBridge, /finishButton\.enabled = YES/)
  assert.match(nativeBridge, /const CGFloat stampActionButtonWidth = 44\.0/)
  assert.match(nativeBridge, /const CGFloat stampActionButtonHeight = 44\.0/)
  assert.match(nativeBridge, /stampActionButtonWithSymbol:@"square\.and\.arrow\.up" toolTip:@"Share stamp"[\s\S]*?action:@selector\(shareStamp:\)/)
  assert.match(nativeBridge, /stampActionButtonWithSymbol:@"arrow\.down\.to\.line" toolTip:@"Save stamp"[\s\S]*?action:@selector\(downloadStamp:\)/)
  assert.match(nativeBridge, /stampActionButtonWithSymbol:@"arrow\.triangle\.2\.circlepath" toolTip:@"Get another stamp"[\s\S]*?action:@selector\(rerollStamp:\)/)
  assert.match(nativeBridge, /self\.stampExportView = stampHost/)
  assert.match(nativeBridge, /- \(NSString\*\)personalizedStampExportPath/)
  assert.match(nativeBridge, /cacheDisplayInRect:exportView\.bounds toBitmapImageRep:bitmap/)
  assert.match(nativeBridge, /fileNameParts = \[NSMutableArray arrayWithObject:@"Radius Stamp"\]/)
  assert.match(nativeBridge, /if \(ownerName\.length > 0[\s\S]*?\[fileNameParts addObject:ownerName\]/)
  assert.match(nativeBridge, /if \(ownerTag\.length > 0\) \[fileNameParts addObject:ownerTag\]/)
  assert.match(nativeBridge, /- \(void\)shareStamp:\(id\)sender \{[\s\S]*?NSString\* exportPath = \[self personalizedStampExportPath\]/)
  assert.match(nativeBridge, /- \(void\)downloadStamp:\(id\)sender \{[\s\S]*?NSString\* exportPath = \[self personalizedStampExportPath\]/)
  assert.match(nativeBridge, /button\.imagePosition = NSImageOnly/)
  assert.match(nativeBridge, /button\.accessibilityLabel = toolTip/)
  assert.match(nativeBridge, /EmitNuxActionPayload\(@\{\s*@"type" : @"reroll-stamp"/)
  assert.match(nativeBridge, /@interface RadiusNuxConfettiOverlayView : FlippedView/)
  assert.match(nativeBridge, /- \(void\)showStampConfettiInView:\(NSView\*\)view/)
  assert.match(nativeBridge, /NSWorkspace\.sharedWorkspace\.accessibilityDisplayShouldReduceMotion/)
  assert.match(nativeBridge, /emitter\.name = @"nux-stamp-confetti"/)
  assert.match(nativeBridge, /emitter\.emitterShape = kCAEmitterLayerLine/)
  assert.match(nativeBridge, /emitter\.emitterSize = CGSizeMake\(NSWidth\(overlay\.bounds\) \+ 80\.0, 1\.0\)/)
  assert.match(nativeBridge, /\[self showStampConfettiInView:scene\]/)
  assert.doesNotMatch(finishNuxSource, /stampScratchUnlocked/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"subscription"\]\) \{[\s\S]*?\[self connectSelectedSubscriptionProvider:sender\]/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"privacy"\]\) \{[\s\S]*?\[self renderSubscriptionScene\]/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"default-browser"\]\) \{[\s\S]*?\[self renderPrivacyScene\]/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"stamp"\]\) \{[\s\S]*?self\.stampConfettiShown = NO;[\s\S]*?\[self renderDefaultBrowserScene\]/)
})

test('NUX provider connection advances and uses agent harness setup lanes', () => {
  const main = readBrowserShellSource('src/main/index.ts')
  const nativeSettingsBridge = readBrowserShellSource('src/main/features/settings/native-settings-bridge.ts')
  const nativeBridge = readNativeSettingsSource()

  assert.match(nativeSettingsBridge, /export type NativeNuxHarnessSetupLane = \{[\s\S]*?id: string[\s\S]*?credentialType: BrowserShellAgentCredentialType[\s\S]*?label: string[\s\S]*?description\?: string[\s\S]*?primaryActionLabel\?: string[\s\S]*?apiKeyPlaceholder\?: string/)
  assert.match(nativeSettingsBridge, /export type NativeNuxHarness = \{[\s\S]*?id: string[\s\S]*?setupLanes: NativeNuxHarnessSetupLane\[\][\s\S]*?helpDescription\?: string[\s\S]*?docsUrl\?: string/)
  assert.match(nativeSettingsBridge, /agentHarnesses\?: NativeNuxHarness\[\]/)
  assert.match(nativeSettingsBridge, /authenticatedHarnesses\?: string\[\]/)
  assert.match(nativeBridge, /- \(NSArray\*\)agentHarnesses \{[\s\S]*?DictionaryValue\(self\.configuration, @"agentHarnesses"\)/)
  assert.match(nativeBridge, /- \(NSDictionary\*\)agentHarnessForId:[\s\S]*?@"id"[\s\S]*?isEqualToString:normalizedHarnessId/)
  assert.match(nativeBridge, /- \(NSDictionary\*\)setupLaneForHarness:[\s\S]*?@"setupLanes"[\s\S]*?@"credentialType"/)
  assert.match(nativeBridge, /- \(NSString\*\)setupSubtitleForSubscriptionProvider:\(NSDictionary\*\)provider \{[\s\S]*?@"setupLanes"[\s\S]*?@"label"[\s\S]*?componentsJoinedByString:@" · "/)
  assert.match(nativeBridge, /subtitle:\[self setupSubtitleForSubscriptionProvider:provider\]/)
  assert.match(main, /parseAgentHarnessSettingsConfigSources\(listAgentHarnessSettingsConfigSources\(\)\)/)
  assert.match(main, /function nativeNuxCanShowCredentialTypeAsAuthOption\([\s\S]*?credentialType === 'ambient' \|\| credentialType === 'api-key' \|\| credentialType === 'oauth'/)
  assert.match(main, /function nativeNuxAgentHarnesses\(\): NonNullable<NativeNuxWindowData\['agentHarnesses'\]> \{[\s\S]*?config\.shortLabel \?\? config\.label[\s\S]*?lane\.description[\s\S]*?lane\.primaryActionLabel[\s\S]*?apiKeyField\?\.placeholder[\s\S]*?config\.advancedSetup\?\.description[\s\S]*?config\.advancedSetup\?\.docsUrl/)
  assert.match(main, /function nativeNuxHasUsableHarnessAuth\([\s\S]*?status\?\.connected === true[\s\S]*?status\.credentialType === 'oauth'[\s\S]*?status\.credentialType === 'api-key'[\s\S]*?status\.credentialType === 'ambient'/)
  assert.match(main, /async function nativeNuxAuthenticatedHarnesses\(\): Promise<string\[]> \{[\s\S]*?const runtimeProvider = config\.runtimeProvider[\s\S]*?if \(!runtimeProvider\) return null[\s\S]*?config\.setupLanes[\s\S]*?getRuntimeManagedAgentSettingsStatus\(runtimeProvider, \{ setupLaneId: lane\.id \}\)[\s\S]*?statuses\.some\(nativeNuxHasUsableHarnessAuth\)[\s\S]*?config\.id/)
  assert.match(main, /agentHarnesses: nativeNuxAgentHarnesses\(\),\s*assets: nativeNuxAssets\(\)/)
  assert.match(nativeBridge, /RadiusNuxScreenTitleText\(YES, @"Choose your harness"\)/)
  assert.match(nativeBridge, /NSString\* bodyCopy = @"Choose an agent and connect with one of its available authentication methods\. You can change this later in Settings\."/)
  assert.match(nativeBridge, /NSArray\* providers = \[self agentHarnesses\]/)
  assert.match(nativeBridge, /DictionaryValue\(provider, @"id"\)[\s\S]*?DictionaryValue\(provider, @"label"\)[\s\S]*?DictionaryValue\(provider, @"logo"\)/)
  assert.doesNotMatch(nativeBridge, /NSString\* apiKeyLinkTitle/)
  assert.doesNotMatch(nativeBridge, /Use an API key instead/)
  assert.doesNotMatch(nativeBridge, /Use CLI login instead/)
  assert.doesNotMatch(nativeBridge, /RadiusNuxAgentProviders|RadiusNuxApiKeyProviderForAgent|RadiusNuxAccountProviderForAgent|RadiusNuxAgentUsesApiKeyOnly/)
  assert.match(nativeBridge, /- \(BOOL\)isSubscriptionProviderAuthenticated:\(NSString\*\)providerId \{[\s\S]*?@"authenticatedHarnesses"[\s\S]*?isEqualToString:normalizedProviderId/)
  assert.match(nativeBridge, /selectedProvider\.length > 0[\s\S]*?!\[self isSubscriptionProviderAuthenticated:selectedProvider\][\s\S]*?self\.selectedSubscriptionProvider = @""/)
  assert.match(nativeBridge, /if \(selectedProvider\.length == 0\) \{[\s\S]*?\[self isSubscriptionProviderAuthenticated:providerId\][\s\S]*?self\.selectedSubscriptionProvider = providerId/)
  assert.match(nativeBridge, /- \(BOOL\)hasAuthenticatedSubscriptionSelection \{[\s\S]*?selectedSubscriptionProvider[\s\S]*?isSubscriptionProviderAuthenticated:selectedProvider/)
  assert.match(nativeBridge, /BOOL hasSelection = \[self hasAuthenticatedSubscriptionSelection\][\s\S]*?self\.subscriptionNextButton\.enabled = hasSelection[\s\S]*?self\.subscriptionNextButton\.alphaValue = hasSelection \? 1\.0 : 0\.42/)
  assert.match(nativeBridge, /static void RadiusNuxStyleSecondaryFilledActionButton\(NSButton\* button\) \{[\s\S]*?button\.layer\.backgroundColor = HexColor\(0xF0F1F3\)\.CGColor[\s\S]*?button\.contentTintColor = HexColor\(0x4E5258\)/)
  assert.match(nativeBridge, /NSButton\* skipButton = \[NSButton buttonWithTitle:@"Skip"[\s\S]*?skipButton\.frame = NSMakeRect\(34\.0, 482\.0, skipButtonWidth, 38\.0\)[\s\S]*?RadiusNuxStyleSecondaryFilledActionButton\(skipButton\)/)
  assert.doesNotMatch(nativeBridge, /skipButton\.frame = NSMakeRect\(NSMinX\(nextButton\.frame\)/)
  const skipActionStart = nativeBridge.lastIndexOf('- (void)skipSubscription:')
  const skipActionEnd = nativeBridge.indexOf('- (void)showSkipSubscriptionConfirmation', skipActionStart)
  const skipActionSource = nativeBridge.slice(skipActionStart, skipActionEnd)
  assert.match(skipActionSource, /\[self showSkipSubscriptionConfirmation\]/)
  assert.doesNotMatch(skipActionSource, /renderPrivacyScene/)
  const skipModalStart = nativeBridge.lastIndexOf('- (void)showSkipSubscriptionConfirmation')
  const skipModalEnd = nativeBridge.indexOf('- (void)hideSkipSubscriptionConfirmationAnimated:', skipModalStart)
  const skipModalSource = nativeBridge.slice(skipModalStart, skipModalEnd)
  assert.match(skipModalSource, /const CGFloat modalWidth = 500\.0/)
  assert.match(skipModalSource, /const CGFloat modalHeight = 220\.0/)
  assert.match(skipModalSource, /RadiusNuxDismissibleScrimView\* overlay = \[\[RadiusNuxDismissibleScrimView alloc\] initWithFrame:parentView\.bounds\]/)
  assert.match(skipModalSource, /overlay\.dismissalTarget = self[\s\S]*?overlay\.dismissalAction = @selector\(dismissSkipSubscriptionConfirmation:\)/)
  assert.match(skipModalSource, /RadiusNuxLabel\(@"A provider is required for AI features"/)
  assert.match(skipModalSource, /Without one, chat and agent features won't work\. Setup usually takes less than a minute\./)
  assert.doesNotMatch(skipModalSource, /highly recommend|attributedBody|recommendationRange/)
  assert.match(skipModalSource, /RadiusNuxDestructiveActionButton\* skipButton[\s\S]*?title:@"Continue without AI"[\s\S]*?action:@selector\(confirmSkipSubscription:\)/)
  assert.match(skipModalSource, /buttonWithTitle:@"Choose a provider"[\s\S]*?action:@selector\(dismissSkipSubscriptionConfirmation:\)/)
  assert.match(skipModalSource, /chooseProviderButton\.keyEquivalent = @"\\r"/)
  assert.match(skipModalSource, /chooseProviderButton\.layer\.backgroundColor = NSColor\.blackColor\.CGColor/)
  assert.doesNotMatch(skipModalSource, /AdjustTrailingReturnGlyphForButton\(chooseProviderButton/)
  assert.match(skipModalSource, /const CGFloat skipButtonWidth = 190\.0[\s\S]*?const CGFloat chooseProviderButtonWidth = 176\.0[\s\S]*?const CGFloat buttonX = modalWidth - 28\.0 - buttonGroupWidth/)
  assert.match(nativeBridge, /@interface RadiusNuxDestructiveActionButton : NSButton/)
  assert.match(nativeBridge, /@interface RadiusNuxDismissibleScrimView : ModalScrimView[\s\S]*?@property\(nonatomic, weak\) id dismissalTarget[\s\S]*?@property\(nonatomic, assign\) SEL dismissalAction/)
  assert.match(nativeBridge, /@implementation RadiusNuxDismissibleScrimView[\s\S]*?- \(void\)mouseDown:\(NSEvent\*\)event \{[\s\S]*?\[NSApp sendAction:self\.dismissalAction to:self\.dismissalTarget from:self\]/)
  assert.match(nativeBridge, /RadiusNuxDestructiveActionButton[\s\S]*?self\.font = RadiusNuxSansFont\(15\.0, NSFontWeightRegular\)/)
  assert.match(nativeBridge, /- \(void\)updateAppearance \{[\s\S]*?backgroundColor = HexColor\(0xFDEBEC\)[\s\S]*?titleColor = HexColor\(0xC43C47\)[\s\S]*?self\.highlighted[\s\S]*?backgroundColor = HexColor\(0xA92F39\)[\s\S]*?self\.hoveringAction[\s\S]*?backgroundColor = HexColor\(0xC43C47\)/)
  assert.match(nativeBridge, /RadiusNuxDestructiveActionButton[\s\S]*?- \(void\)mouseEntered:[\s\S]*?self\.hoveringAction = YES[\s\S]*?- \(void\)mouseExited:[\s\S]*?self\.hoveringAction = NO/)
  assert.doesNotMatch(nativeBridge, /RadiusNuxStyleDestructiveFilledActionButton/)
  assert.match(nativeBridge, /static BOOL RadiusNuxButtonUsesPrimaryReturn\(NSButton\* button\) \{[\s\S]*?button\.keyEquivalent[\s\S]*?button\.title containsString:@"↩"/)
  assert.match(nativeBridge, /- \(BOOL\)handleDismissModalKeyEquivalent:\(NSEvent\*\)event \{[\s\S]*?RadiusNuxIsPlainEscapeKeyEvent\(event\)[\s\S]*?dismissSkipSubscriptionConfirmation:nil/)
  assert.match(nativeBridge, /- \(void\)confirmSkipSubscription:\(id\)sender \{[\s\S]*?hideSkipSubscriptionConfirmationAnimated:NO[\s\S]*?\[self renderPrivacyScene\]/)
  assert.match(nativeBridge, /- \(NSButton\*\)activeForwardActionButton \{[\s\S]*?visiblePrimaryReturnButtonInView:self\.skipSubscriptionOverlay[\s\S]*?visiblePrimaryReturnButtonInView:self\.apiKeyOverlay/)
  assert.match(nativeBridge, /- \(void\)connectSubscriptionProvider:\(id\)sender \{[\s\S]*?self\.pendingHarnessId = provider;[\s\S]*?\[self showAuthMethodModalForSelectedProvider\]/)
  assert.doesNotMatch(nativeBridge, /- \(void\)connectSubscriptionProvider:\(id\)sender \{[\s\S]*?\[self selectSubscriptionProviderId:provider\]/)
  assert.doesNotMatch(nativeBridge, /- \(void\)updateSubscriptionDeviceCode:[\s\S]*?self\.selectedSubscriptionProvider = self\.subscriptionDeviceCodeProvider/)
  assert.match(nativeBridge, /- \(void\)connectSelectedSubscriptionProvider:\(id\)sender \{[\s\S]*?if \(provider\.length == 0\) return;[\s\S]*?\[self updateSubscriptionDeviceCode:@"" url:@"" provider:@""\];[\s\S]*?\[self renderPrivacyScene\]/)
  assert.doesNotMatch(nativeBridge, /- \(void\)connectSelectedSubscriptionProvider:\(id\)sender \{[\s\S]*?\[self showAuthMethodModalForSelectedProvider\]/)
  const authMethodStart = nativeBridge.indexOf('- (void)showAuthMethodModalForSelectedProvider')
  const authMethodSource = nativeBridge.slice(
    authMethodStart,
    nativeBridge.indexOf('- (void)showApiKeyModalForSelectedProvider', authMethodStart),
  )
  assert.doesNotMatch(authMethodSource, /RadiusNuxSubscriptionLogoView/)
  assert.match(authMethodSource, /NSString\* harnessId = self\.pendingHarnessId[\s\S]*?agentHarnessForId:harnessId/)
  assert.match(authMethodSource, /NSMakeRect\(28\.0, 31\.0, modalWidth - 92\.0, 26\.0\)/)
  assert.match(authMethodSource, /body\.frame = NSMakeRect\(28\.0, 60\.0, modalWidth - 56\.0, 42\.0\)/)
  assert.match(nativeBridge, /- \(void\)showAuthMethodModalForSelectedProvider \{[\s\S]*?setupLaneForHarness:harness credentialType:@"ambient"[\s\S]*?setupLaneForHarness:harness credentialType:@"oauth"[\s\S]*?setupLaneForHarness:harness credentialType:@"api-key"[\s\S]*?@"primaryActionLabel"[\s\S]*?@selector\(chooseSelectedAgentAccountAuth:\)[\s\S]*?authDividerLineWithFrame[\s\S]*?@"OR"[\s\S]*?authTextFieldWithFrame:NSMakeRect\(28\.0, 198\.0, modalWidth - 56\.0, 56\.0\)[\s\S]*?@"apiKeyPlaceholder"[\s\S]*?secure:YES[\s\S]*?@"description"[\s\S]*?apiDescriptionLabel\.frame = NSMakeRect\(28\.0, 258\.0[\s\S]*?stores the key securely on this Mac[\s\S]*?@selector\(submitApiKeyModal:\)/)
  assert.match(nativeBridge, /- \(void\)showApiKeyModalForSelectedProvider \{[\s\S]*?authTextFieldWithFrame:NSMakeRect\(28\.0, 68\.0, modalWidth - 56\.0, 56\.0\)[\s\S]*?@"apiKeyPlaceholder"[\s\S]*?secure:YES[\s\S]*?stores the key securely on this Mac[\s\S]*?body\.frame = NSMakeRect\(28\.0, 128\.0/)
  assert.match(nativeBridge, /secureContentLabel = \[self\.labelText rangeOfString:@"key" options:NSCaseInsensitiveSearch\][\s\S]*?@"API key"[\s\S]*?NSString\* visibilityAction = self\.revealsSecureText \? @"Hide" : @"Show"/)
  assert.match(nativeBridge, /- \(void\)updateHarnessConnectionBusy:\(BOOL\)busy error:\(NSString\*\)error \{[\s\S]*?self\.apiKeyField\.enabled = !busy[\s\S]*?self\.apiKeyConnectButton\.enabled = !busy[\s\S]*?@"Connecting\.\.\."[\s\S]*?self\.apiKeyErrorLabel\.stringValue = normalizedError/)
  assert.doesNotMatch(nativeBridge, /apiKeyProgressIndicator|nuxLeadingAccessoryView/)
  assert.match(nativeBridge, /- \(void\)setAgentAccountLoginBusy:\(BOOL\)busy \{[\s\S]*?updateHarnessConnectionBusy:busy error:@""[\s\S]*?@"Opening browser\.\.\."/)
  const chooseAccountAuthSource = nativeBridge.match(
    /- \(void\)chooseSelectedAgentAccountAuth:\(id\)sender \{[\s\S]*?\n\}/,
  )?.[0] ?? ''
  assert.match(chooseAccountAuthSource, /self\.pendingHarnessId[\s\S]*?self\.selectedAccountSetupLaneId/)
  assert.match(chooseAccountAuthSource, /\[self setAgentAccountLoginBusy:YES\][\s\S]*?@"type" : @"connect-harness"[\s\S]*?@"harnessId"[\s\S]*?@"setupLaneId"/)
  assert.doesNotMatch(chooseAccountAuthSource, /hideApiKeyModalAnimated/)
  assert.match(nativeSettingsBridge, /\| \{ type: 'connect-harness'; harnessId: string; setupLaneId: string; apiKey\?: string \}/)
  assert.match(nativeSettingsBridge, /\| \{ type: 'cancel-harness-connect'; harnessId: string; setupLaneId: string \}/)
  assert.match(nativeSettingsBridge, /parsed\.type === 'connect-harness'[\s\S]*?requiredString\(parsed\.harnessId\)[\s\S]*?requiredString\(parsed\.setupLaneId\)[\s\S]*?apiKey: optionalString\(parsed\.apiKey\)/)
  assert.match(nativeSettingsBridge, /parsed\.type === 'cancel-harness-connect'[\s\S]*?requiredString\(parsed\.harnessId\)[\s\S]*?requiredString\(parsed\.setupLaneId\)/)
  assert.match(nativeBridge, /- \(void\)cancelApiKeyModal:\(id\)sender \{[\s\S]*?self\.harnessConnectionBusy && !self\.agentAccountLoginBusy[\s\S]*?@"type" : @"cancel-harness-connect"[\s\S]*?@"harnessId" : self\.pendingHarnessId[\s\S]*?hideApiKeyModalAnimated:YES[\s\S]*?self\.pendingHarnessId = @""/)
  assert.match(nativeBridge, /NSButton\* cancelButton = \[NSButton buttonWithTitle:@"Cancel" target:self action:@selector\(cancelApiKeyModal:\)\][\s\S]*?RadiusNuxStyleSecondaryFilledActionButton\(cancelButton\)[\s\S]*?authButtonWithTitle:@"Connect ↩"[\s\S]*?connectButton\.keyEquivalent = @"\\r"/)
  assert.match(nativeBridge, /@implementation RadiusNuxAuthButton[\s\S]*?rangeOfString:@"↩" options:NSBackwardsSearch[\s\S]*?NSImage\* trailingImage = returnGlyphRange\.location == NSNotFound \? nil : self\.image[\s\S]*?colorWithAlphaComponent:0\.62[\s\S]*?RadiusNuxTintedImage\(trailingImage/)
  assert.doesNotMatch(nativeBridge, /authButtonWithTitle:@"Account"/)
  assert.doesNotMatch(nativeBridge, /authButtonWithTitle:@"API Key ↩"/)
  const appKitSafeLogoStart = nativeBridge.indexOf('static NSString* AppKitSafeProviderLogoSvg')
  const appKitSafeLogoEnd = nativeBridge.indexOf('static NSString* LobeHubProviderLogoSvg', appKitSafeLogoStart)
  const appKitSafeLogoSource = nativeBridge.slice(appKitSafeLogoStart, appKitSafeLogoEnd)
  const agentLogoImageStart = nativeBridge.indexOf('static NSImage* AgentLogoImage')
  const agentLogoImageEnd = nativeBridge.indexOf('static NSRect AgentLogoFrame', agentLogoImageStart)
  const agentLogoImageSource = nativeBridge.slice(agentLogoImageStart, agentLogoImageEnd)
  const drawLogoStart = nativeBridge.indexOf('static void RadiusNuxDrawAgentLogo')
  const drawLogoEnd = nativeBridge.indexOf('static NSArray<NSDictionary', drawLogoStart)
  const drawLogoSource = nativeBridge.slice(drawLogoStart, drawLogoEnd)
  assert.match(appKitSafeLogoSource, /if \(\[logoId isEqualToString:@"deepseek"\]\)/)
  assert.match(appKitSafeLogoSource, /a5\.526 5\.526 0 0 1 -1\.736 -1\.18/)
  assert.doesNotMatch(appKitSafeLogoSource, /a5\.526 5\.526 0 01-1\.736-1\.18/)
  assert.match(agentLogoImageSource, /static NSMutableDictionary<NSString\*, NSImage\*>\* logoCache/)
  assert.match(agentLogoImageSource, /@synchronized\(logoCache\) \{\s*NSImage\* cachedImage = logoCache\[cacheKey\]/)
  assert.match(agentLogoImageSource, /logoCache\[cacheKey\] = image/)
  assertOrdered(drawLogoSource, [
    /NSImage\* image = AgentLogoImage\(normalizedLogoId\)/,
    /NSRect logoRect = NSInsetRect\(plateRect, 12\.0, 12\.0\)/,
    /logoRect = RadiusNuxAspectFitRect\(imageSize, logoRect\)/,
  ], 'NUX provider cards keep real provider logo images')
  assert.doesNotMatch(nativeBridge, /RadiusNux(?:ShouldDrawNativeProviderBadge|DrawNativeProviderBadge)/)
  assert.doesNotMatch(main, /writeRadiusDeclaredChatDefaults/)
  assert.doesNotMatch(main, /select-harness/)
  // The legacy defaultInferenceProvider preference was torn out. NUX resolves
  // the selected harness lane from the same extension config used by Settings.
  const finishConnectionSource = main.match(
    /function finishNativeNuxHarnessConnection\(harnessSetup: NativeNuxHarnessSetup\): void \{[\s\S]*?\n\}/,
  )?.[0] ?? ''
  assert.match(main, /function nativeNuxHarnessSetup\(harnessId: string, setupLaneId: string\): NativeNuxHarnessSetup \| null \{[\s\S]*?candidate\.id === harnessId[\s\S]*?candidate\.id === setupLaneId[\s\S]*?config\.runtimeProvider/)
  assert.match(main, /function nativeNuxDefaultChatModelForHarness\(harnessSetup: NativeNuxHarnessSetup\): string \| null \{[\s\S]*?listRuntimeManagedAgentRuntimeCatalogs\([\s\S]*?\[harnessSetup\.provider\][\s\S]*?catalog\?\.defaultModel/)
  assert.match(finishConnectionSource, /nativeNuxDefaultChatModelForHarness\(harnessSetup\)[\s\S]*?setNativeDefaultChatModel\(defaultChatModel\)/)
  assert.match(finishConnectionSource, /authenticatedHarnesses: \[harnessSetup\.config\.id\]/)
  assert.match(finishConnectionSource, /bridge\.updateNuxWindow\(\{\s*phase: 'privacy'/)
  assert.doesNotMatch(finishConnectionSource, /updateNativeSettingsPreferences/)
  assert.doesNotMatch(finishConnectionSource, /defaultInferenceProvider/)
  assert.match(main, /function setNativeNuxHarnessActiveSetupLane\(harnessId: string, setupLaneId: string\): void \{[\s\S]*?agentHarnessActiveSetupLanes:[\s\S]*?\[harnessId\]: setupLaneId/)
  assert.match(main, /function focusNativeNuxWindowAfterProviderConnection\(bridge: MacNativeSettingsBridge\): void \{[\s\S]*?bridge\.focusNuxWindow\(\)[\s\S]*?setTimeout\(\(\) => \{[\s\S]*?bridge\.focusNuxWindow\(\)[\s\S]*?\}, 250\)/)
  assert.match(main, /let nativeNuxPendingHarnessConnection:[\s\S]*?harnessId: string[\s\S]*?setupLaneId: string[\s\S]*?controller\?: AbortController/)
  assert.match(main, /async function handleNativeNuxHarnessConnect\([\s\S]*?nativeNuxHarnessSetup\(action\.harnessId, action\.setupLaneId\)[\s\S]*?submitRuntimeManagedAgentSettings\(harnessSetup\.provider,[\s\S]*?executeRuntimeManagedAgentSettingsAction\(harnessSetup\.provider,[\s\S]*?setNativeNuxHarnessActiveSetupLane\(harnessSetup\.config\.id, harnessSetup\.lane\.id\)[\s\S]*?finishNativeNuxHarnessConnection\(harnessSetup\)/)
  assert.match(main, /function handleNativeNuxHarnessCancel\([\s\S]*?nativeNuxPendingHarnessConnection = null[\s\S]*?pendingConnection\.controller\?\.abort\(\)/)
  assert.match(main, /function showNativeNuxHarnessConnectionError\([\s\S]*?harnessConnectionBusy: false[\s\S]*?harnessConnectionError:/)
  assert.match(nativeBridge, /- \(void\)submitApiKeyModal:\(id\)sender \{[\s\S]*?updateHarnessConnectionBusy:YES error:@""[\s\S]*?@"type" : @"connect-harness"/)
  assert.doesNotMatch(nativeBridge, /- \(void\)submitApiKeyModal:\(id\)sender \{[\s\S]*?hideApiKeyModalAnimated:YES/)
  assert.match(nativeSettingsBridge, /harnessConnectionBusy\?: boolean[\s\S]*?harnessConnectionError\?: string/)
  assert.match(nativeBridge, /harnessConnectionBusyValue[\s\S]*?harnessConnectionErrorValue[\s\S]*?updateHarnessConnectionBusy:busy error:error/)
  assert.match(nativeSettingsBridge, /\| \{ type: 'open-harness-docs'; url: string \}/)
  assert.match(nativeBridge, /addHarnessHelpButtonForHarness:[\s\S]*?questionmark\.circle[\s\S]*?showSelectedHarnessHelp:[\s\S]*?buttonWithTitle:@"Read docs"[\s\S]*?@"type" : @"open-harness-docs"/)
  assert.match(main, /if \(action\.type === 'open-harness-docs'\)[\s\S]*?isAllowedNativeNuxExternalUrl\(action\.url\)[\s\S]*?shell\.openExternal\(action\.url\)/)
  assert.match(nativeBridge, /- \(BOOL\)focus \{[\s\S]*?RadiusAgentActivateApp\(\)[\s\S]*?\[self\.panel orderFrontRegardless\][\s\S]*?\[self\.panel makeKeyAndOrderFront:nil\]/)
  assert.match(nativeBridge, /RadiusNuxConfigureSingleLineTextField\(field\)/)
  assert.match(nativeBridge, /static const CGFloat RadiusNuxAuthTextInsetX = 14\.0/)
  assert.match(nativeBridge, /static const CGFloat RadiusNuxAuthTextFieldRightInsetX = 14\.0/)
  assert.doesNotMatch(nativeBridge, /RadiusNuxAuth(?:CursorNudgeX|PastedTextNudgeX)/)
  assert.match(nativeBridge, /RadiusNuxAuthTextFieldFrameForHost\(NSRect hostBounds, CGFloat y, CGFloat height, CGFloat extraRightInset\)/)
  assert.match(nativeBridge, /NSWidth\(hostBounds\) - RadiusNuxAuthTextInsetX - RadiusNuxAuthTextFieldRightInsetX - extraRightInset/)
  assert.doesNotMatch(nativeBridge, /RadiusNuxAuthTextContentRect|RadiusNuxConfigureSingleLineFieldEditor/)
  assert.doesNotMatch(readBrowserShellSource('native/macos-settings/src/ui/nux_auth_controls.inc.mm'), /textContainerInset|lineFragmentPadding|bulkIncrease/)
  assert.match(nativeBridge, /NSMakeRect\(14\.0, 10\.0, NSWidth\(self\.bounds\) - 28\.0, 15\.0\)/)
  assert.match(nativeBridge, /RadiusNuxAuthTextFieldFrameForHost\(frame, 10\.0, 36\.0, \[self trailingAccessoryInset\]\)/)
  assert.match(nativeBridge, /CGFloat accessoryInset = \[self trailingAccessoryInset\]/)
  assert.match(nativeBridge, /RadiusNuxAuthTextFieldFrameForHost\(self\.bounds, 25\.0, 24\.0, accessoryInset\)/)
  assert.doesNotMatch(nativeBridge, /NSMakeRect\(20\.0, (?:10\.0|25\.0), NSWidth\((?:frame|self\.bounds)\) - 34\.0/)
  assert.doesNotMatch(nativeBridge, /RadiusNuxAuth(?:FilledTextDrawNudgeX|TextClipBleedX)/)
  assert.doesNotMatch(nativeBridge, /NSWidth\((?:frame|self\.bounds)\) - 58\.0/)
  assert.match(nativeBridge, /cell\.usesSingleLineMode = YES[\s\S]*?cell\.wraps = NO[\s\S]*?cell\.scrollable = YES/)
  assert.match(nativeBridge, /- \(void\)sanitizeInputToSingleLine \{[\s\S]*?RadiusNuxSingleLineInputString\(current\)/)
  assert.doesNotMatch(nativeBridge, /CGFloat apiKeyLinkWidth = ceil\(\[apiKeyLinkTitle sizeWithAttributes:/)
  assert.doesNotMatch(nativeBridge, /apiKey\.frame = NSMakeRect\(34\.0, 488\.0/)
  assert.match(nativeBridge, /@implementation ModalScrimView[\s\S]*?addCursorRect:self\.bounds cursor:NSCursor\.arrowCursor/)
  assert.match(nativeBridge, /- \(void\)mouseEntered:\(NSEvent\*\)event \{\s*if \(!ViewOwnsCurrentHitForEvent\(self, event\)\) return;\s*self\.hoveringOption = YES;/)
  assert.match(nativeBridge, /- \(void\)clearSubscriptionOptionHoverStates \{[\s\S]*?option\.hoveringOption = NO;[\s\S]*?option\.needsDisplay = YES;/)
  assert.match(nativeBridge, /- \(void\)showApiKeyModalForSelectedProvider \{[\s\S]*?\[self clearSubscriptionOptionHoverStates\];[\s\S]*?ModalScrimView\* overlay = \[\[ModalScrimView alloc\] initWithFrame:parentView\.bounds\]/)
})

test('NUX navigation arrows are hidden early and mirror the active primary action later', () => {
  const nativeBridge = readNativeSettingsSource()

  assert.match(nativeBridge, /- \(BOOL\)shouldShowBottomNavigation \{[\s\S]*?\[phase isEqualToString:@"postcard"\][\s\S]*?\[phase isEqualToString:@"import"\][\s\S]*?\[phase isEqualToString:@"subscription"\][\s\S]*?\[phase isEqualToString:@"privacy"\][\s\S]*?\[phase isEqualToString:@"default-browser"\][\s\S]*?\[phase isEqualToString:@"stamp"\]/)
  assert.match(nativeBridge, /if \(!\[self shouldShowBottomNavigation\]\) \{[\s\S]*?self\.navigationBackButton = nil;[\s\S]*?self\.navigationForwardButton = nil;[\s\S]*?return;[\s\S]*?\}/)
  assert.match(nativeBridge, /self\.introTimer = \[NSTimer scheduledTimerWithTimeInterval:RadiusNuxIntroBeatDuration[\s\S]*?selector:@selector\(advanceIntroSequence:\)/)
  assert.match(nativeBridge, /- \(void\)advanceIntroSequence:\(NSTimer\*\)timer \{[\s\S]*?nextIndex >= 3[\s\S]*?\[self renderAuthFormSceneWithMode:@"signup" email:@"" error:@"" busy:NO\]/)
  assert.match(nativeBridge, /\[CIFilter filterWithName:@"CIPixellate"\]/)
  assert.match(nativeBridge, /RadiusNuxIntroPixelateScaleKeyPath = @"filters\.nuxIntroPixelate\.inputScale"/)
  assert.match(nativeBridge, /- \(void\)transitionIntroHeadline:\(NSTextField\*\)headline toIndex:\(NSUInteger\)nextIndex \{[\s\S]*?pixelateOut[\s\S]*?headline\.attributedStringValue = RadiusNuxIntroHeadlineAtIndex\(nextIndex\)[\s\S]*?pixelateIn/)
  assert.match(nativeBridge, /accessibilityDisplayShouldReduceMotion[\s\S]*?headline\.attributedStringValue = RadiusNuxIntroHeadlineAtIndex\(nextIndex\)/)
  assert.doesNotMatch(nativeBridge, /nux-intro-headline-roll-in/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"postcard"\] \|\| \[phase isEqualToString:@"import"\]\) return NO/)
  assert.match(nativeBridge, /return \[phase isEqualToString:@"subscription"\] \|\| \[phase isEqualToString:@"privacy"\] \|\| \[phase isEqualToString:@"default-browser"\] \|\| \[phase isEqualToString:@"stamp"\]/)
  assert.doesNotMatch(nativeBridge, /command-line-tool|commandLineTool/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"stamp"\]\) return YES/)
  assert.match(nativeBridge, /return RadiusNuxButtonUsesPrimaryReturn\(button\) \? button : nil/)
  assert.match(nativeBridge, /@property\(nonatomic, weak\) NSButton\* embeddedImportForwardActionButton/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"import"\] && self\.embeddedImportContentView\) \{[\s\S]*?return self\.embeddedImportForwardActionButton \?: \[self visiblePrimaryReturnButtonInView:self\.embeddedImportContentView\];[\s\S]*?\}/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"import"\]\) \{[\s\S]*?NSButton\* importForwardButton = \[self activeForwardActionButton\];[\s\S]*?\[importForwardButton performClick:sender\]/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"subscription"\]\) \{[\s\S]*?NSButton\* modalButton = \[self visiblePrimaryReturnButtonInView:self\.skipSubscriptionOverlay\];[\s\S]*?visiblePrimaryReturnButtonInView:self\.apiKeyOverlay[\s\S]*?\[self connectSelectedSubscriptionProvider:sender\]/)
  assert.match(nativeBridge, /- \(BOOL\)canNavigateForward \{[\s\S]*?\[phase isEqualToString:@"subscription"\][\s\S]*?return modalButton \? modalButton\.enabled : \[self hasAuthenticatedSubscriptionSelection\]/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"privacy"\]\) \{[\s\S]*?\[self confirmPrivacyChoice:sender\]/)
  assert.match(nativeBridge, /- \(void\)refreshEmbeddedNuxNavigation \{[\s\S]*?\[nuxController setEmbeddedImportForwardActionButton:\[self currentEmbeddedNuxForwardButton\]\];[\s\S]*?\}/)
  assert.match(nativeBridge, /- \(NSButton\*\)currentEmbeddedNuxForwardButton \{[\s\S]*?if \(self\.importContent && self\.currentImportStepContent == self\.importContent\) return nil;[\s\S]*?return self\.nextButton;[\s\S]*?\}/)
})

test('NUX auth success keeps the login-to-card scene continuous', () => {
  const nativeBridge = readNativeSettingsSource()
  const letterViewStart = nativeBridge.indexOf('@implementation RadiusNuxWelcomeLetterView')
  const letterViewEnd = nativeBridge.indexOf('@interface RadiusNuxOpenCardHintButton', letterViewStart)
  const letterViewSource = nativeBridge.slice(letterViewStart, letterViewEnd)
  const continuityStart = nativeBridge.indexOf('- (BOOL)renderWelcomeSceneFromAuthContinuityIfPossible')
  const continuityEnd = nativeBridge.indexOf('- (void)renderWelcomeScene', continuityStart)
  const continuitySource = nativeBridge.slice(continuityStart, continuityEnd)

  assert.match(nativeBridge, /RadiusNuxWelcomeLetterView\* envelope = \[\[RadiusNuxWelcomeLetterView alloc\] initWithFrame:envelopeFrame/)
  assert.match(nativeBridge, /hoverImage:nil\s+target:nil\s+action:NULL/)
  assert.match(nativeBridge, /self\.authEnvelopeView = envelope/)
  assert.ok(letterViewStart >= 0 && letterViewEnd > letterViewStart)
  assert.match(letterViewSource, /if \(self\.clickTarget && self\.clickAction\) \{\s*\[self addCursorRect:self\.bounds cursor:NSCursor\.pointingHandCursor\];\s*\}/)
  assert.ok(continuityStart >= 0 && continuityEnd > continuityStart)
  assert.match(continuitySource, /self\.phase = @"welcome"[\s\S]*?formPane\.animator\.frame = NSMakeRect\(-NSWidth\(formStartFrame\) - 24\.0/)
  assert.match(continuitySource, /NSPoint movingCardStartPosition = movingCardPresentationLayer \? movingCardPresentationLayer\.position : movingCard\.layer\.position/)
  assert.match(nativeBridge, /NSRect envelopeFrame = RadiusNuxAuthEnvelopeFrame\(bounds, letter\)/)
  assert.match(continuitySource, /CABasicAnimation\* cardPosition = \[CABasicAnimation animationWithKeyPath:@"position"\]/)
  assert.match(continuitySource, /CGFloat movingCardScaleX = NSWidth\(movingCardTargetBounds\) > 0\.0 \? NSWidth\(movingCardStartBounds\) \/ NSWidth\(movingCardTargetBounds\) : 1\.0/)
  assert.doesNotMatch(continuitySource, /CABasicAnimation\* cardBounds = \[CABasicAnimation animationWithKeyPath:@"bounds"\]/)
  assert.match(continuitySource, /movingCard\.frame = movingCardTargetFrame/)
  assert.doesNotMatch(continuitySource, /movingCard\.animator\.frame = movingCardTargetFrame/)
  assert.match(continuitySource, /openHint\.previewView = movingCard/)
  assert.match(continuitySource, /movingCard\.clickTarget = self/)
  assert.match(continuitySource, /nux-auth-to-welcome-card-transform/)
  assert.match(nativeBridge, /if \(\[self renderWelcomeSceneFromAuthContinuityIfPossible\]\) return;/)
  assert.doesNotMatch(continuitySource, /sceneContainerForPhase:@"welcome"/)
  assert.doesNotMatch(continuitySource, /finalLetterView/)
})

test('startup NUX is the first fresh-user surface before browser windows restore', () => {
  const main = readBrowserShellSource('src/main/index.ts')
  const nativeNux = readBrowserShellSource('native/macos-settings/src/controllers/nux/nux_window_controller.inc.mm')
  const nativeSettingsBridge = readBrowserShellSource('src/main/features/settings/native-settings-bridge.ts')

  assert.match(main, /const NATIVE_NUX_STARTUP_STATE_FILE = 'native-nux-startup-state\.json'/)
  assert.match(main, /function shouldPlayNativeNuxOnStartup\(hasStoredProfilesBeforeBootstrap: boolean\): boolean \{[\s\S]*?if \(hasCompletedNativeNuxStartup\(state\)\) return false[\s\S]*?if \(hasStartedNativeNuxStartup\(state\)\) return true[\s\S]*?return !hasStoredProfilesBeforeBootstrap/)
  assert.match(main, /async function playStartupNativeNux\(\): Promise<boolean> \{[\s\S]*?markNativeNuxStartupStarted\(\)[\s\S]*?startupNativeNuxInProgress = true[\s\S]*?nativeNuxBrowserImportDiscovery\.prewarm\(\)[\s\S]*?bridge\.showNuxWindow\([\s\S]*?phase: 'splash'[\s\S]*?onClose: \(\) => \{[\s\S]*?nativeNuxAnalytics\.finish\(startupNativeNuxCloseRequestedAsCompletion\)[\s\S]*?finish\(true\)[\s\S]*?hydrateNativeNuxStamp\(bridge\)/)
  assert.match(main, /async function restoreStartupNuxOrInitialBrowserWindows\([\s\S]*?await playStartupNativeNux\(\)[\s\S]*?shouldSeedNativeNuxGettingStartedTabs\(\)[\s\S]*?restoreInitialBrowserWindows\(\{[\s\S]*?seedGettingStartedTabs: shouldSeedGettingStartedTabs/)
  assert.match(main, /function markNativeNuxStartupCompleted\(\): void \{[\s\S]*?gettingStartedTabsPending: true/)
  assert.match(main, /function markNativeNuxGettingStartedTabsSeeded\(\): void \{[\s\S]*?gettingStartedTabsPending: false[\s\S]*?gettingStartedTabsSeededAtMs: Date\.now\(\)/)
  assert.match(main, /const hasStoredProfilesBeforeBootstrap = profileRegistry\.listProfiles\(\)\.length > 0[\s\S]*?ensureDefaultProfile\(profileRegistry\)/)
  assert.match(main, /await restoreStartupNuxOrInitialBrowserWindows\(hasStoredProfilesBeforeBootstrap\)/)
  assert.match(nativeSettingsBridge, /\| \{ type: 'startup-animation-complete' \}/)
  assert.match(nativeSettingsBridge, /parsed\.type === 'startup-animation-complete'/)
  assert.match(nativeNux, /static const NSTimeInterval RadiusNuxInitialAnimationCompletionDelay = 1\.10/)
  assert.match(nativeNux, /if \(!nextVerificationStep && !self\.startupAnimationCompletionEmitted\) \{[\s\S]*?completionDelay = shouldAnimate \? RadiusNuxInitialAnimationCompletionDelay : 0\.0;[\s\S]*?EmitNuxActionPayload\(@\{ @"type" : @"startup-animation-complete" \}\)/)
  assert.match(main, /if \(action\.type === 'startup-animation-complete'\) \{[\s\S]*?if \(startupNativeNuxInProgress\) \{[\s\S]*?scheduleStartupAgentRuntimeProvisioning\('nux-initial-animation-complete'\)/)
  assert.match(main, /function scheduleStartupAgentRuntimeProvisioning\([\s\S]*?if \(startupAgentRuntimeProvisioningScheduled\) return[\s\S]*?void scheduleAgentRuntimeProvisioning\(\)/)
  assert.equal(main.match(/scheduleAgentRuntimeProvisioning\(\)/g)?.length, 1)
  assertOrdered(main, [
    /await restoreStartupNuxOrInitialBrowserWindows\(hasStoredProfilesBeforeBootstrap\)/,
    /scheduleStartupAgentRuntimeProvisioning\('initial-window-restore-complete'\)/,
  ], 'returning users start provisioning after initial browser windows restore')
  assert.match(main, /if \(startupNativeNuxInProgress\) \{[\s\S]*?createMacNativeSettingsBridge\(\)\.focusNuxWindow\(\)[\s\S]*?return[\s\S]*?\}/)
})

test('startup NUX reports every rendered phase and distinguishes completion from abandonment', () => {
  const main = readBrowserShellSource('src/main/index.ts')
  const nativeNux = readBrowserShellSource('native/macos-settings/src/controllers/nux/nux_window_controller.inc.mm')

  assert.match(nativeNux, /- \(void\)emitAnalyticsStepViewedIfNeeded:\(NSString\*\)phase/)
  assert.match(nativeNux, /@"type" : @"analytics-step-viewed"[\s\S]*?@"step" : normalizedPhase/)
  assert.match(nativeNux, /self\.phase = phase \?: @"";\s*\[self emitAnalyticsStepViewedIfNeeded:self\.phase\]/)
  assert.match(nativeNux, /@"type" : @"subscription-skipped"/)
  assert.match(nativeNux, /@"type" : @"subscription-continued"/)
  assert.match(main, /nativeNuxAnalytics\.start\(\)[\s\S]*?bridge\.showNuxWindow/)
  assert.match(main, /nativeNuxAnalytics\.finish\(startupNativeNuxCloseRequestedAsCompletion\)/)

  const interactionStart = main.indexOf('function trackNativeNuxInteraction')
  const interactionEnd = main.indexOf('async function handleNativeNuxAction', interactionStart)
  const interactionSource = main.slice(interactionStart, interactionEnd)
  assert.doesNotMatch(interactionSource, /action\.(email|password|apiKey|code|url|stampId)/)
})

test('startup NUX emits a privacy-safe interaction for every button-level funnel decision', () => {
  const nativeSettings = readNativeSettingsSource()
  const main = readBrowserShellSource('src/main/index.ts')
  const nativeSettingsBridge = readBrowserShellSource('src/main/features/settings/native-settings-bridge.ts')

  const buttonActions = [
    'navigation_back_selected',
    'navigation_forward_selected',
    'auth_mode_toggled',
    'auth_password_visibility_toggled',
    'auth_submit_selected',
    'auth_verification_submit_selected',
    'auth_oauth_selected',
    'postcard_opened',
    'import_source_selected',
    'import_profile_picker_opened',
    'import_profile_picker_closed',
    'import_profile_toggled',
    'import_next_selected',
    'import_cancelled',
    'import_passwords_skipped',
    'import_passwords_confirmed',
    'import_safari_file_picker_opened',
    'import_safari_archive_selected',
    'import_safari_cancelled',
    'import_arc_space_toggled',
    'import_arc_spaces_confirmed',
    'import_arc_spaces_back',
    'import_arc_spaces_skipped',
    'import_overwrite_add_new_selected',
    'import_overwrite_confirmed',
    'subscription_provider_selected',
    'subscription_skip_selected',
    'subscription_skip_cancelled',
    'harness_help_opened',
    'harness_api_key_visibility_toggled',
    'harness_connect_submit_selected',
    'harness_connect_modal_cancelled',
    'device_code_copied',
    'device_code_modal_dismissed',
    'privacy_option_selected',
    'privacy_continue_selected',
    'default_browser_option_selected',
    'default_browser_continue_selected',
    'stamp_share_selected',
    'stamp_download_selected',
  ]

  for (const action of buttonActions) {
    assert.match(nativeSettings, new RegExp(`EmitNuxAnalyticsInteraction\\(@"${action}"`), `${action} should be emitted natively`)
  }

  assert.match(nativeSettings, /- \(void\)skipSubscription:\(id\)sender \{[\s\S]*?@"subscription_skip_selected"/)
  assert.match(nativeSettings, /- \(void\)confirmSkipSubscription:\(id\)sender \{[\s\S]*?@"type" : @"subscription-skipped"/)
  assert.match(main, /'connect-harness' \? 'harness_connect_started' : 'harness_connect_cancelled'/)
  assert.match(main, /nativeNuxAnalytics\.interaction\('harness_connected'/)
  assert.match(nativeSettingsBridge, /parsed\.type === 'analytics-interaction'/)
  assert.match(main, /action\.source \? \{ source: action\.source \} : \{\}/)
})
