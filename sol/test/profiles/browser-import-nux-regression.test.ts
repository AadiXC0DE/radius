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
    /selectedProfiles = refreshDiaPinnedTabsForSelectedProfiles\(selectedProfiles\)/,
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
  assert.match(nativeBridge, /static CGFloat ImportFlowSolIconBubbleStrokeInset\(void\)/)
  assert.match(nativeBridge, /static CGFloat ImportFlowStreamDestinationY\(void\)/)
  assert.match(nativeBridge, /NSMaxY\(ImportFlowSolIconSourceRect\(\)\) - ImportFlowSolIconBubbleStrokeInset\(\)/)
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
  assert.match(nativeBridge, /CGFloat scaleX = NSWidth\(destination\) \/ sourceSize\.width/)
  assert.doesNotMatch(nativeBridge, /NSWidth\(destination\) \/ self\.flowImage\.size\.width/)
  assert.match(nativeBridge, /NSRect destination = \[self flowImageDestinationForBounds:bounds\]/)
  assert.doesNotMatch(nativeBridge, /AspectFillRect\(self\.flowImage\.size, bounds\)/)
  assert.match(nativeBridge, /drawBrowserIconInDestination/)
  assert.match(nativeBridge, /browserIconDestinationRectForDestination/)
  assert.match(nativeBridge, /\[self\.browserIcon drawInRect:iconFrame/)
  assert.match(nativeBridge, /NSMidX\(tileRect\) - iconSize \/ 2\.0/)
  assert.match(nativeBridge, /SOL_BROWSER_IMPORT_DEBUG/)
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

test('native NUX pins its window to light appearance', () => {
  const nativeNux = readBrowserShellSource('native/macos-settings/src/controllers/nux/nux_window_controller.inc.mm')

  assert.match(
    nativeNux,
    /static void SolNuxApplyLightAppearance\(NSWindow\* window\) \{[\s\S]*?NSAppearance\* lightAppearance = \[NSAppearance appearanceNamed:NSAppearanceNameAqua\];[\s\S]*?window\.appearance = lightAppearance;[\s\S]*?window\.contentView\.appearance = lightAppearance;[\s\S]*?\}/,
    'NUX should resolve dynamic AppKit text colors against Aqua even when the app is in dark mode',
  )
  assertOrdered(nativeNux, [
    /if \(!self\.panel\) \{[\s\S]*?\[self\.backdropView addSubview:self\.sceneView\];[\s\S]*?\}/,
    /SolNuxApplyLightAppearance\(self\.panel\);/,
    /\[self configureBackdropFromAssets\];/,
  ], 'NUX applies light appearance before rendering scenes')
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

  assert.match(nativeBridge, /static NSRect SolNuxIntegralRect\(NSRect rect\)/)
  assert.match(nativeBridge, /static NSRect SolNuxCenteredIntegralRect\(NSRect bounds, CGFloat width, CGFloat height\)/)

  for (const source of [
    methodSource('- (void)renderSubscriptionScene {', '- (void)renderPrivacyScene {'),
    methodSource('- (void)renderPrivacyScene {', '- (void)renderDefaultBrowserScene {'),
    methodSource('- (void)renderDefaultBrowserScene {', '- (void)renderStampRevealScene {'),
    methodSource('- (void)renderStampRevealScene {', '- (NSArray<NSString*>*)cardOpeningFramePaths {'),
  ]) {
    assert.match(source, /const CGFloat cardHeight = 545\.0/)
    assert.match(source, /NSRect cardFrame = SolNuxCenteredIntegralRect\(bounds, cardWidth, cardHeight\);/)
    assert.doesNotMatch(source, /NSMidY\(bounds\) - cardHeight \/ 2\.0/)
  }

  const postcardSource = methodSource('- (void)renderPostcardScene {', '- (void)renderCompletedPostcardSceneForNavigation {')
  assert.match(postcardSource, /const CGFloat cardHeight = round\(cardWidth \* \(2661\.0 \/ 3834\.0\)\);/)
  assert.match(postcardSource, /initWithFrame:SolNuxCenteredIntegralRect\(bounds, cardWidth, cardHeight\)/)
  assert.match(postcardSource, /messageLabel\.frame = SolNuxIntegralRect/)
  assert.doesNotMatch(postcardSource, /cardContainer\.layer\.transform = CATransform3DMakeRotation/)
})

test('NUX import handoff keeps the existing panel in place', () => {
  const main = readBrowserShellSource('src/main/index.ts')
  const nativeBridge = readNativeSettingsSource()

  assert.match(main, /scheduleNativeNuxBrowserImportDiscoveryPrewarm/)
  assert.match(main, /const discovered = await resolveNativeNuxBrowserImportDiscovery\(\)/)
  assert.match(main, /await importFromAnotherBrowser\(\{\s*mode: 'nux',\s*\.\.\.\(discovered \? \{ discovered \} : \{\}\),\s*\}\)/)
  assert.match(main, /bridge\.updateNuxWindow\(\{\s*phase: 'subscription',\s*agentAuthOptions: nativeNuxAgentAuthOptions\(\),\s*assets: nativeNuxAssets\(\),\s*\}\)/)
  assert.match(nativeBridge, /- \(void\)startImport:\(id\)sender \{[\s\S]*?if \(self\.importStartRequested\) return;[\s\S]*?EmitNuxActionPayload\(@\{@"type" : @"start-import"\}\)/)
  assert.doesNotMatch(nativeBridge, /- \(void\)startImport:\(id\)sender \{[\s\S]*?\[self renderImportLoadingScene\]/)
  assert.match(nativeBridge, /renderSubscriptionScene/)
  assert.match(nativeBridge, /closeWindow:NO/)
  assert.match(nativeBridge, /BOOL isAlreadyImportPhase = \[self\.phase isEqualToString:@"import"\] && self\.currentSceneContainer\.superview == self\.sceneView/)
  assert.match(nativeBridge, /nux-import-content-opacity-in/)
  assert.match(nativeBridge, /if \(!isEmbeddedNuxPresentation\) \{\s*\[panel center\];\s*\}/)
  assert.doesNotMatch(nativeBridge, /\[panel center\];\s*\[panel makeKeyAndOrderFront:nil\];/)
})

test('NUX finishes with default-browser choice and stamp scratch screens', () => {
  const main = readBrowserShellSource('src/main/index.ts')
  const nativeSettingsBridge = readBrowserShellSource('src/main/features/settings/native-settings-bridge.ts')
  const applicationMenu = readBrowserShellSource('src/main/lib/application-menu.ts')
  const piAuth = readBrowserShellSource('src/main/lib/pi/pi-auth.ts')
  const agentAuth = readBrowserShellSource('src/main/lib/agent-auth/agent-auth-service.ts')
  const builderConfig = readBrowserShellSource('electron-builder.yml')
  const nuxFonts = readBrowserShellSource('native/macos-settings/src/ui/nux_fonts.inc.mm')
  const nativeBridge = readNativeSettingsSource()
  const finishNuxStart = nativeBridge.indexOf('- (void)finishNux:')
  const finishNuxEnd = nativeBridge.indexOf('- (void)selectSubscriptionProviderId:', finishNuxStart)
  const finishNuxSource = nativeBridge.slice(finishNuxStart, finishNuxEnd)

  assert.match(nativeSettingsBridge, /\| 'privacy'/)
  assert.match(nativeSettingsBridge, /\| 'default-browser'/)
  assert.match(nativeSettingsBridge, /\| 'stamp'/)
  assert.match(nativeSettingsBridge, /\| \{ type: 'set-content-blocking'; enabled: boolean \}/)
  assert.match(nativeSettingsBridge, /\| \{ type: 'set-default-browser' \}/)
  assert.match(nativeSettingsBridge, /privacyHeroImagePath\?: string/)
  assert.match(nativeSettingsBridge, /defaultBrowserHeroImagePath\?: string/)
  assert.match(nativeSettingsBridge, /stampPageBackgroundImagePath\?: string/)
  assert.match(nativeSettingsBridge, /displayFontPath\?: string/)
  assert.match(nativeSettingsBridge, /stampId\?: string/)
  assert.match(nativeSettingsBridge, /stampDisplayName\?: string/)
  assert.match(nativeSettingsBridge, /stampGrayImagePath\?: string/)
  assert.match(nativeSettingsBridge, /stampColorImagePath\?: string/)
  assert.match(nativeSettingsBridge, /\| \{ type: 'reroll-stamp'; stampId\?: string \}/)
  assert.match(main, /privacyHeroImagePath: resolveBrowserShellAssetPath\('settings\/nux\/privacy-hero\.png'\)/)
  assert.match(main, /defaultBrowserHeroImagePath: resolveBrowserShellAssetPath\('settings\/nux\/default-browser-hero\.png'\)/)
  assert.match(main, /stampPageBackgroundImagePath: resolveBrowserShellAssetPath\('settings\/nux\/stamp_page_background\.png'\)/)
  assert.match(main, /displayFontPath: resolveNativeNuxDisplayFontPath\(\)/)
  assert.match(main, /resolveBrowserShellAssetPath\('brand\/fonts\/atelia\/atelia-regular\.woff2'\)/)
  assert.match(main, /\.\.\/packages\/brand\/src\/fonts\/atelia\/atelia-regular\.woff2/)
  assert.match(main, /function resolveNativeNuxOrnamentPath\(relativePath: string\): string/)
  assert.match(main, /resolveBrowserShellAssetPath\(join\('brand\/ornaments', relativePath\)\)/)
  assert.match(main, /\.\.\/packages\/brand\/src\/assets\/ornaments/)
  assert.match(main, /resolveNativeNuxOrnamentPath\(join\('card-opening'/)
  assert.match(main, /postmarkLinesPath: resolveNativeNuxOrnamentPath\('postmark-lines\.png'\)/)
  assert.match(main, /vintageLetterPath: resolveNativeNuxOrnamentPath\('vintage-letter\.png'\)/)
  assert.match(main, /postcardBackPath: resolveNativeNuxOrnamentPath\('sol-postcard-back\.png'\)/)
  assert.match(builderConfig, /from: \.\.\/packages\/brand\/src\/assets\/ornaments[\s\S]*to: assets\/brand\/ornaments/)
  assert.match(builderConfig, /card-opening\/\*\.png/)
  assert.match(builderConfig, /sol-postcard-back\.png/)
  assert.match(main, /await rerollNativeNuxStamp\(bridge, action\.stampId\)/)
  assert.match(main, /if \(action\.type === 'set-content-blocking'\) \{[\s\S]*?applyNativeNuxContentBlockingChoice\(action\.enabled\)[\s\S]*?phase: 'default-browser'/)
  assert.match(main, /if \(action\.type === 'set-default-browser'\) \{[\s\S]*?setDefaultBrowser\(\)[\s\S]*?refreshApplicationMenu\(\)[\s\S]*?phase: 'stamp'/)
  assert.match(main, /if \(action\.type === 'close'\) \{[\s\S]*?bridge\.closeNuxWindow\(\)/)
  assert.match(applicationMenu, /NUX 8: Privacy/)
  assert.match(applicationMenu, /NUX 9: Default Browser/)
  assert.match(applicationMenu, /NUX 10: Stamp/)
  assert.ok(finishNuxStart >= 0 && finishNuxEnd > finishNuxStart)

  assert.match(nativeBridge, /#import <CoreText\/CoreText\.h>/)
  assert.match(nativeBridge, /CTFontManagerRegisterFontsForURL/)
  assert.match(nativeBridge, /SolNuxRegisterDisplayFontAtPath/)
  assertOrdered(nuxFonts, [
    /if \(!\[NSFileManager\.defaultManager fileExistsAtPath:normalizedPath\]\) \{[\s\S]*?return;[\s\S]*?\}/,
    /@synchronized\(attemptedFontPaths\) \{[\s\S]*?\[attemptedFontPaths addObject:normalizedPath\];[\s\S]*?\}/,
    /CTFontManagerRegisterFontsForURL/,
  ], 'display font registration leaves missing assets retryable')
  assert.match(nativeBridge, /DictionaryValue\(\[self assetDictionary\], @"displayFontPath"\)/)
  assert.match(nativeBridge, /\[self registerDisplayFontFromAssets\]/)
  assert.match(nativeBridge, /- \(void\)renderPrivacyScene/)
  assert.match(nativeBridge, /SolNuxScreenTitleText\(YES, @"Skip the ads and trackers\."\)/)
  assert.match(nativeBridge, /Browse with fewer distractions thanks to a built-in ad blocker\. You can always use your own Chrome extensions too\./)
  assert.match(nativeBridge, /settings\/nux\/privacy-hero\.png/)
  assert.match(nativeBridge, /Yes, use our built in Sol Adblock/)
  assert.match(nativeBridge, /No, I want to wait 30 seconds to watch a YouTube video\./)
  assert.match(nativeBridge, /buttonWithTitle:@"Next ↩" target:self action:@selector\(confirmPrivacyChoice:\)/)
  assert.match(nativeBridge, /privacyNextButton\.enabled = hasSelection/)
  assert.match(nativeBridge, /- \(void\)confirmPrivacyChoice:\(id\)sender \{[\s\S]*?@"type" : @"set-content-blocking"[\s\S]*?@"enabled" : @\(\[choice isEqualToString:@"yes"\]\)/)
  assert.match(nativeBridge, /- \(void\)renderDefaultBrowserScene/)
  assert.match(nativeBridge, /SolNuxScreenTitleText\(YES, @"Settle down with Sol"\)/)
  assert.match(nativeBridge, /settings\/nux\/default-browser-hero\.png/)
  assert.match(nativeBridge, /Yes, make Sol my default browser/)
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
  assert.match(main, /openDeviceCodeInBrowser: false/)
  assert.match(main, /function isAllowedNativeNuxExternalUrl\(rawUrl: string\): boolean \{[\s\S]*?const parsed = new URL\(rawUrl\)[\s\S]*?parsed\.protocol === 'https:'[\s\S]*?\}/)
  assert.match(main, /if \(action\.type === 'open-device-code-url'\) \{[\s\S]*?if \(!isAllowedNativeNuxExternalUrl\(action\.url\)\) \{[\s\S]*?return[\s\S]*?\}[\s\S]*?await shell\.openExternal\(action\.url\)[\s\S]*?return[\s\S]*?\}/)
  assert.match(piAuth, /openDeviceCodeInBrowser\?: boolean/)
  assert.match(piAuth, /if \(options\.openDeviceCodeInBrowser !== false\) \{[\s\S]*?handleAuthInfo\(\{[\s\S]*?url: info\.verificationUri/)
  assert.match(agentAuth, /openDeviceCodeInBrowser\?: boolean/)
  assert.match(agentAuth, /openDeviceCodeInBrowser: options\.openDeviceCodeInBrowser/)
  assert.match(nativeBridge, /NSString\* nextButtonTitle = @"Continue ↩"[\s\S]*?nextButton\.keyEquivalent = @"\\r"/)
  assert.doesNotMatch(nativeBridge, /GitHub opened in your browser\. Click the code to copy it/)
  assert.match(nativeBridge, /\[\[NSPasteboard generalPasteboard\] setString:code forType:NSPasteboardTypeString\]/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"default-browser"\]\) \{\s*return self\.defaultBrowserNextButton;\s*\}/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"privacy"\]\) \{\s*return self\.privacyNextButton;\s*\}/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"privacy"\]\) \{[\s\S]*?\[self confirmPrivacyChoice:sender\]/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"default-browser"\]\) \{[\s\S]*?\[self confirmDefaultBrowserChoice:sender\]/)
  assert.match(nativeBridge, /- \(void\)chooseDefaultBrowserOption:\(id\)sender \{[\s\S]*?\[self selectDefaultBrowserChoice:choice\];[\s\S]*?\}/)
  assert.match(nativeBridge, /- \(void\)confirmDefaultBrowserChoice:\(id\)sender \{[\s\S]*?EmitNuxActionPayload\(@\{@"type" : @"set-default-browser"\}\)[\s\S]*?\[self renderStampRevealScene\]/)
  assert.match(nativeBridge, /EmitNuxActionPayload\(@\{@"type" : @"set-default-browser"\}\)/)
  assert.match(nativeBridge, /EmitNuxActionPayload\(@\{@"type" : @"close"\}\)/)
  assert.match(nativeBridge, /@interface SolNuxStampScratchView : NSView/)
  assert.match(nativeBridge, /static const CGFloat SolNuxStampHoverMaxTiltDegrees = 1\.15/)
  assert.match(nativeBridge, /static const CGFloat SolNuxStampHoverPadding = 32\.0/)
  assert.match(nativeBridge, /static const CGFloat SolNuxStampHoverLayerZPosition = 100\.0/)
  assert.match(nativeBridge, /NSTrackingMouseEnteredAndExited \| NSTrackingMouseMoved/)
  assert.match(nativeBridge, /self\.layer\.shadowOpacity = 0\.18/)
  assert.match(nativeBridge, /self\.layer\.zPosition = SolNuxStampHoverLayerZPosition/)
  assert.match(nativeBridge, /@property\(nonatomic, assign\) BOOL stampHoverTiltArmed/)
  assert.match(nativeBridge, /static const NSTimeInterval SolNuxStampShimmerDuration = 0\.9/)
  assert.match(nativeBridge, /@property\(nonatomic, strong\) NSTimer\* shimmerAnimationTimer/)
  assert.match(nativeBridge, /NSRect stampBounds = NSInsetRect\(self\.bounds, SolNuxStampHoverPadding, SolNuxStampHoverPadding\)/)
  assert.match(nativeBridge, /- \(CATransform3D\)stampHoverTransformWithTiltX:\(CGFloat\)tiltX tiltY:\(CGFloat\)tiltY scale:\(CGFloat\)scale/)
  assert.match(nativeBridge, /transform\.m34 = -1\.0 \/ 680\.0/)
  assert.match(nativeBridge, /CATransform3DRotate\(transform, tiltX, 1\.0, 0\.0, 0\.0\)/)
  assert.match(nativeBridge, /self\.stampHoverTiltArmed = NO;[\s\S]*?\[self stopIdleWiggle\]/)
  assert.match(nativeBridge, /- \(BOOL\)canUseStampHoverTilt \{[\s\S]*?return self\.revealed && self\.stampHoverTiltArmed && !self\.scratchInteractionActive/)
  assert.match(nativeBridge, /- \(void\)mouseEntered:\(NSEvent\*\)event \{[\s\S]*?if \(\[self canUseStampHoverTilt\]\) \{[\s\S]*?\[self updateStampHoverTiltForEvent:event animated:YES\]/)
  assert.match(nativeBridge, /- \(void\)mouseExited:\(NSEvent\*\)event \{[\s\S]*?if \(self\.revealed\) \{[\s\S]*?self\.stampHoverTiltArmed = YES;[\s\S]*?\[self resetStampHoverTiltAnimated:YES\]/)
  assert.match(nativeBridge, /scale:1\.0/)
  assert.match(nativeBridge, /- \(void\)advanceRevealAnimation:\(NSTimer\*\)timer \{[\s\S]*?\[self startRevealShimmer\]/)
  assert.match(nativeBridge, /- \(void\)drawRevealShimmerInRect:\(NSRect\)stampRect \{[\s\S]*?NSCompositingOperationSourceAtop[\s\S]*?SolNuxFillStampShimmerBand/)
  assert.match(nativeBridge, /- \(void\)renderStampRevealScene/)
  assert.match(nativeBridge, /settings\/nux\/stamp_page_background\.png/)
  assert.match(nativeBridge, /Scratch to unlock!/)
  assert.match(nativeBridge, /static const CGFloat SolNuxStampScratchHintY = 462\.0/)
  assert.match(nativeBridge, /NSRect scratchFrame = NSInsetRect\(stampContentFrame, -SolNuxStampHoverPadding, -SolNuxStampHoverPadding\)/)
  assert.match(nativeBridge, /NSMakeRect\(heroX, SolNuxStampScratchHintY, heroWidth, 24\.0\)/)
  assert.match(nativeBridge, /buttonWithTitle:@"Enter Sol ↩" target:self action:@selector\(finishNux:\)/)
  assert.match(nativeBridge, /finishButton\.enabled = YES/)
  assert.doesNotMatch(nativeBridge, /finishButton\.enabled = self\.stampScratchUnlocked/)
  assert.match(nativeBridge, /stampActionButtonWithSymbol:@"square\.and\.arrow\.up"[\s\S]*?action:@selector\(shareStamp:\)/)
  assert.match(nativeBridge, /stampActionButtonWithSymbol:@"arrow\.down\.to\.line"[\s\S]*?action:@selector\(downloadStamp:\)/)
  assert.match(nativeBridge, /stampActionButtonWithSymbol:@"arrow\.triangle\.2\.circlepath"[\s\S]*?action:@selector\(rerollStamp:\)/)
  assert.match(nativeBridge, /EmitNuxActionPayload\(@\{\s*@"type" : @"reroll-stamp"/)
  assert.match(nativeBridge, /@interface SolNuxConfettiOverlayView : FlippedView/)
  assert.match(nativeBridge, /- \(void\)showStampConfettiInView:\(NSView\*\)view/)
  assert.match(nativeBridge, /NSWorkspace\.sharedWorkspace\.accessibilityDisplayShouldReduceMotion/)
  assert.match(nativeBridge, /emitter\.name = @"nux-stamp-confetti"/)
  assert.match(nativeBridge, /emitter\.emitterShape = kCAEmitterLayerLine/)
  assert.match(nativeBridge, /emitter\.emitterSize = CGSizeMake\(NSWidth\(overlay\.bounds\) \+ 80\.0, 1\.0\)/)
  assert.match(nativeBridge, /\[self showStampConfettiInView:scene\]/)
  assert.match(nativeBridge, /- \(void\)stampScratchUnlocked:\(id\)sender \{[\s\S]*?self\.stampScratchUnlocked = YES/)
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

  assert.match(nativeSettingsBridge, /\| 'codex-cli'\n {2}\| 'claude-oauth'/)
  assert.match(nativeSettingsBridge, /\| 'codex-api-key'\n {2}\| 'claude-api-key'\n {2}\| 'cursor-api-key'/)
  assert.match(nativeSettingsBridge, /\| 'anthropic'\n {2}\| 'openai'/)
  assert.match(nativeSettingsBridge, /export type NativeNuxHarnessAgentId = 'cursor' \| 'codex' \| 'claude'/)
  assert.match(nativeSettingsBridge, /export type NativeNuxHarnessAuthOption = \{[\s\S]*?credentialType: BrowserShellAgentCredentialType[\s\S]*?\}/)
  assert.match(nativeSettingsBridge, /agentAuthOptions\?: Partial<Record<NativeNuxHarnessAgentId, NativeNuxHarnessAuthOption\[\]>>/)
  assert.match(nativeBridge, /static NSArray<NSDictionary<NSString\*, NSString\*>\*>\* SolNuxAgentProviders\(void\) \{[\s\S]*?@"provider" : @"cursor"[\s\S]*?@"provider" : @"codex"[\s\S]*?@"provider" : @"claude"/)
  assert.match(nativeBridge, /@\{@"provider" : @"cursor", @"logo" : @"cursor", @"label" : @"Cursor", @"subtitle" : @"API Key"\}/)
  assert.match(nativeBridge, /@\{@"provider" : @"codex", @"logo" : @"codex", @"label" : @"Codex", @"subtitle" : @"Login · API Key"\}/)
  assert.match(nativeBridge, /@\{@"provider" : @"claude", @"logo" : @"claude", @"label" : @"Claude", @"subtitle" : @"Login · API Key"\}/)
  assert.doesNotMatch(nativeBridge, /Select to configure/)
  assert.match(nativeBridge, /static NSString\* SolNuxAgentAuthOptionLabel\(NSDictionary\* option\) \{[\s\S]*?credentialType[\s\S]*?@"api-key"[\s\S]*?@"ambient"[\s\S]*?@"oauth"/)
  assert.match(nativeBridge, /static NSString\* SolNuxAgentAuthSubtitleFromOptions\(NSArray\* options\) \{[\s\S]*?\[labels componentsJoinedByString:@" · "\]/)
  assert.match(nativeBridge, /- \(NSDictionary\*\)agentAuthOptionsDictionary \{[\s\S]*?DictionaryValue\(self\.configuration, @"agentAuthOptions"\)/)
  assert.match(nativeBridge, /- \(NSString\*\)setupSubtitleForSubscriptionProvider:\(NSDictionary<NSString\*, NSString\*>\*\)provider \{[\s\S]*?SolNuxAgentAuthSubtitleFromOptions\(options\)[\s\S]*?NativeString\(DictionaryValue\(provider, @"subtitle"\), @""\)/)
  assert.match(nativeBridge, /subtitle:\[self setupSubtitleForSubscriptionProvider:provider\]/)
  assert.match(main, /parseAgentHarnessSettingsConfigSources\(listAgentHarnessSettingsConfigSources\(\)\)/)
  assert.match(main, /function nativeNuxCanShowCredentialTypeAsAuthOption\([\s\S]*?credentialType === 'ambient' \|\| credentialType === 'api-key' \|\| credentialType === 'oauth'/)
  assert.match(main, /function addNativeNuxAuthOption\([\s\S]*?options\.push\(\{ credentialType \}\)/)
  assert.match(main, /agentAuthOptions: nativeNuxAgentAuthOptions\(\),\s*assets: nativeNuxAssets\(\)/)
  assert.match(nativeBridge, /SolNuxScreenTitleText\(YES, @"Choose your harness"\)/)
  assert.match(nativeBridge, /NSString\* bodyCopy = @"Sol uses your existing agent configuration for Claude Code, Codex, or Cursor\. This can always be changed later in settings\."/)
  assert.match(nativeBridge, /@\{@"provider" : @"codex-api-key", @"logo" : @"codex", @"label" : @"Codex", @"subtitle" : @"API key"\}/)
  assert.match(nativeBridge, /@\{@"provider" : @"claude-api-key", @"logo" : @"claude", @"label" : @"Claude", @"subtitle" : @"API key"\}/)
  assert.match(nativeBridge, /@\{@"provider" : @"cursor-api-key", @"logo" : @"cursor", @"label" : @"Cursor", @"subtitle" : @"API key"\}/)
  assert.doesNotMatch(nativeBridge, /NSString\* apiKeyLinkTitle/)
  assert.doesNotMatch(nativeBridge, /Use an API key instead/)
  assert.doesNotMatch(nativeBridge, /Use CLI login instead/)
  assert.match(nativeBridge, /static NSString\* SolNuxApiKeyProviderForAgent\(NSString\* agentId\) \{[\s\S]*?@"cursor-api-key"[\s\S]*?@"codex-api-key"[\s\S]*?@"claude-api-key"/)
  assert.match(nativeBridge, /static NSString\* SolNuxAccountProviderForAgent\(NSString\* agentId\) \{[\s\S]*?@"codex-cli"[\s\S]*?@"claude-oauth"/)
  assert.match(nativeBridge, /static BOOL SolNuxAgentUsesApiKeyOnly\(NSString\* agentId\) \{[\s\S]*?@"cursor"/)
  assert.match(nativeBridge, /static void SolNuxStyleSecondaryFilledActionButton\(NSButton\* button\) \{[\s\S]*?button\.layer\.backgroundColor = HexColor\(0xF0F1F3\)\.CGColor[\s\S]*?button\.contentTintColor = HexColor\(0x4E5258\)/)
  assert.match(nativeBridge, /NSButton\* skipButton = \[NSButton buttonWithTitle:@"Skip"[\s\S]*?SolNuxStyleSecondaryFilledActionButton\(skipButton\)/)
  assert.match(nativeBridge, /- \(void\)connectSubscriptionProvider:\(id\)sender \{[\s\S]*?\[self selectSubscriptionProviderId:provider\];[\s\S]*?\[self showAuthMethodModalForSelectedProvider\]/)
  assert.match(nativeBridge, /- \(void\)connectSelectedSubscriptionProvider:\(id\)sender \{[\s\S]*?if \(provider\.length == 0\) return;[\s\S]*?\[self updateSubscriptionDeviceCode:@"" url:@"" provider:@""\];[\s\S]*?\[self renderPrivacyScene\]/)
  assert.doesNotMatch(nativeBridge, /- \(void\)connectSelectedSubscriptionProvider:\(id\)sender \{[\s\S]*?\[self showAuthMethodModalForSelectedProvider\]/)
  const authMethodStart = nativeBridge.indexOf('- (void)showAuthMethodModalForSelectedProvider')
  const authMethodSource = nativeBridge.slice(
    authMethodStart,
    nativeBridge.indexOf('- (void)showApiKeyModalForSelectedProvider', authMethodStart),
  )
  assert.doesNotMatch(authMethodSource, /SolNuxSubscriptionLogoView/)
  assert.match(authMethodSource, /NSMakeRect\(28\.0, 31\.0, modalWidth - 56\.0, 26\.0\)/)
  assert.match(authMethodSource, /body\.frame = NSMakeRect\(28\.0, 60\.0, modalWidth - 56\.0, 38\.0\)/)
  assert.match(nativeBridge, /- \(void\)showAuthMethodModalForSelectedProvider \{[\s\S]*?self\.selectedApiKeyProvider = apiKeyProvider[\s\S]*?SolNuxAgentUsesApiKeyOnly\(agent\)[\s\S]*?\[self showApiKeyModalForSelectedProvider\][\s\S]*?@"Sign in"[\s\S]*?@selector\(chooseSelectedAgentAccountAuth:\)[\s\S]*?authDividerLineWithFrame[\s\S]*?@"OR"[\s\S]*?authTextFieldWithFrame:NSMakeRect\(28\.0, 204\.0, modalWidth - 56\.0, 56\.0\)[\s\S]*?@selector\(submitApiKeyModal:\)/)
  assert.match(nativeBridge, /- \(void\)setAgentAccountLoginBusy:\(BOOL\)busy \{[\s\S]*?@"Opening browser\.\.\."[\s\S]*?self\.apiKeyField\.enabled = !busy[\s\S]*?self\.apiKeyConnectButton\.enabled = !busy/)
  const chooseAccountAuthSource = nativeBridge.match(
    /- \(void\)chooseSelectedAgentAccountAuth:\(id\)sender \{[\s\S]*?\n\}/,
  )?.[0] ?? ''
  assert.match(chooseAccountAuthSource, /\[self setAgentAccountLoginBusy:YES\][\s\S]*?@"type" : @"connect-subscription"/)
  assert.doesNotMatch(chooseAccountAuthSource, /hideApiKeyModalAnimated/)
  assert.match(nativeBridge, /NSButton\* cancelButton = \[NSButton buttonWithTitle:@"Cancel" target:self action:@selector\(cancelApiKeyModal:\)\][\s\S]*?SolNuxStyleSecondaryFilledActionButton\(cancelButton\)[\s\S]*?authButtonWithTitle:@"Connect ↩"[\s\S]*?connectButton\.keyEquivalent = @"\\r"/)
  assert.doesNotMatch(nativeBridge, /authButtonWithTitle:@"Account"/)
  assert.doesNotMatch(nativeBridge, /authButtonWithTitle:@"API Key ↩"/)
  const appKitSafeLogoStart = nativeBridge.indexOf('static NSString* AppKitSafeProviderLogoSvg')
  const appKitSafeLogoEnd = nativeBridge.indexOf('static NSString* LobeHubProviderLogoSvg', appKitSafeLogoStart)
  const appKitSafeLogoSource = nativeBridge.slice(appKitSafeLogoStart, appKitSafeLogoEnd)
  const agentLogoImageStart = nativeBridge.indexOf('static NSImage* AgentLogoImage')
  const agentLogoImageEnd = nativeBridge.indexOf('static NSRect AgentLogoFrame', agentLogoImageStart)
  const agentLogoImageSource = nativeBridge.slice(agentLogoImageStart, agentLogoImageEnd)
  const drawLogoStart = nativeBridge.indexOf('static void SolNuxDrawAgentLogo')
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
    /logoRect = SolNuxAspectFitRect\(imageSize, logoRect\)/,
  ], 'NUX provider cards keep real provider logo images')
  assert.doesNotMatch(nativeBridge, /SolNux(?:ShouldDrawNativeProviderBadge|DrawNativeProviderBadge)/)
  assert.doesNotMatch(main, /writeSolDeclaredChatDefaults/)
  assert.doesNotMatch(main, /select-harness/)
  // The legacy defaultInferenceProvider preference was torn out. NUX advances
  // after connection, while harness lane preferences are written only in the
  // harness-specific setup paths above the generic Pi provider fallback.
  const finishConnectionSource = main.match(
    /function finishNativeNuxProviderConnection\(providerId: string\): void \{[\s\S]*?\n\}/,
  )?.[0] ?? ''
  assert.match(finishConnectionSource, /bridge\.updateNuxWindow\(\{\s*phase: 'privacy'/)
  assert.doesNotMatch(finishConnectionSource, /updateNativeSettingsPreferences/)
  assert.doesNotMatch(finishConnectionSource, /defaultInferenceProvider/)
  assert.match(main, /function nativeNuxHarnessSetupForProvider\(providerId: string\): NativeNuxHarnessSetup \| null \{[\s\S]*?case 'codex-cli':[\s\S]*?setupLaneId: 'codex-cli'[\s\S]*?actionId: 'codex\.login'[\s\S]*?case 'claude-oauth':[\s\S]*?setupLaneId: 'claude-oauth'[\s\S]*?actionId: 'claude\.login'[\s\S]*?case 'cursor-api-key':[\s\S]*?setupLaneId: 'cursor-api-key'/)
  assert.match(main, /function setNativeNuxHarnessActiveSetupLane\(harnessId: string, setupLaneId: string\): void \{[\s\S]*?agentHarnessActiveSetupLanes:[\s\S]*?\[harnessId\]: setupLaneId/)
  assert.match(main, /function focusNativeNuxWindowAfterProviderConnection\(bridge: MacNativeSettingsBridge\): void \{[\s\S]*?bridge\.focusNuxWindow\(\)[\s\S]*?setTimeout\(\(\) => \{[\s\S]*?bridge\.focusNuxWindow\(\)[\s\S]*?\}, 250\)/)
  assert.match(main, /let nativeNuxPendingSubscriptionProvider: PiInferenceProviderId \| null = null/)
  assert.match(main, /async function finishNativeNuxPendingSubscriptionProviderFromAuthChange\(\): Promise<void> \{[\s\S]*?const statuses = await getAgentAuthStatuses\(\)[\s\S]*?statuses\[providerId\]\?\.connected !== true[\s\S]*?nativeNuxPendingSubscriptionProvider = null[\s\S]*?finishNativeNuxProviderConnection\(providerId\)/)
  assert.match(main, /function handleNativeNuxSubscriptionConnect\([\s\S]*?executeRuntimeManagedAgentSettingsAction\(harnessSetup\.provider,[\s\S]*?setNativeNuxHarnessActiveSetupLane\(harnessSetup\.harnessId, harnessSetup\.setupLaneId\)[\s\S]*?connectNativeSettingsAgent\(action\.provider,[\s\S]*?finishNativeNuxProviderConnection\(providerId\)/)
  assert.match(main, /onAgentAuthChanged\(\(\) => \{[\s\S]*?finishNativeNuxPendingSubscriptionProviderFromAuthChange\(\)/)
  assert.match(main, /async function handleNativeNuxApiKeyConnect\([\s\S]*?submitRuntimeManagedAgentSettings\(harnessSetup\.provider,[\s\S]*?setNativeNuxHarnessActiveSetupLane\(harnessSetup\.harnessId, harnessSetup\.setupLaneId\)[\s\S]*?savePiProviderApiKey\(action\.provider, action\.apiKey\)[\s\S]*?finishNativeNuxProviderConnection\(action\.provider\)/)
  assert.match(nativeBridge, /- \(BOOL\)focus \{[\s\S]*?\[NSApp activateIgnoringOtherApps:YES\][\s\S]*?\[self\.panel orderFrontRegardless\][\s\S]*?\[self\.panel makeKeyAndOrderFront:nil\]/)
  assert.match(nativeBridge, /SolNuxConfigureSingleLineTextField\(self\.inputField\)/)
  assert.match(nativeBridge, /static const CGFloat SolNuxAuthTextInsetX = 14\.0/)
  assert.match(nativeBridge, /static const CGFloat SolNuxAuthTextFieldRightInsetX = 14\.0/)
  assert.match(nativeBridge, /static const CGFloat SolNuxAuthCursorNudgeX = 2\.0/)
  assert.match(nativeBridge, /static const CGFloat SolNuxAuthPastedTextNudgeX = 6\.0/)
  assert.match(nativeBridge, /SolNuxAuthTextFieldFrameForHost\(NSRect hostBounds, CGFloat y, CGFloat height, CGFloat extraLeftInset\)/)
  assert.match(nativeBridge, /CGFloat textInset = SolNuxAuthTextInsetX \+ extraLeftInset/)
  assert.match(nativeBridge, /MAX\(0\.0, NSWidth\(hostBounds\) - textInset - SolNuxAuthTextFieldRightInsetX\)/)
  assert.match(nativeBridge, /SolNuxAuthTextContentRect\(cellFrame, SolNuxAuthCellLeftInsetForValue\(value\)\)/)
  assert.match(nativeBridge, /SolNuxAuthTextContentRect\(aRect, 0\.0\)/)
  assert.match(nativeBridge, /SolNuxConfigureSingleLineFieldEditor\(textObj, leftInset\)/)
  assert.match(nativeBridge, /textView\.textContainerInset = NSMakeSize\(leftInset, 0\.0\)/)
  assert.match(nativeBridge, /textContainer\.lineFragmentPadding = 0\.0/)
  assert.match(nativeBridge, /BOOL bulkIncrease = incomingLength > self\.previousInputLength \+ 1/)
  assert.match(nativeBridge, /NSMakeRect\(14\.0, 10\.0, NSWidth\(self\.bounds\) - 28\.0, 15\.0\)/)
  assert.match(nativeBridge, /initWithFrame:SolNuxAuthTextFieldFrameForHost\(frame, 10\.0, 36\.0, 0\.0\)/)
  assert.match(nativeBridge, /CGFloat pastedFrameNudge = self\.bulkInsertedInput \? SolNuxAuthPastedTextNudgeX : 0\.0/)
  assert.match(nativeBridge, /SolNuxAuthTextFieldFrameForHost\(self\.bounds, 25\.0, 24\.0, pastedFrameNudge\)/)
  assert.doesNotMatch(nativeBridge, /NSMakeRect\(20\.0, (?:10\.0|25\.0), NSWidth\((?:frame|self\.bounds)\) - 34\.0/)
  assert.doesNotMatch(nativeBridge, /SolNuxAuth(?:FilledTextDrawNudgeX|TextClipBleedX)/)
  assert.doesNotMatch(nativeBridge, /NSWidth\((?:frame|self\.bounds)\) - 58\.0/)
  assert.match(nativeBridge, /cell\.usesSingleLineMode = YES[\s\S]*?cell\.wraps = NO[\s\S]*?cell\.scrollable = YES/)
  assert.match(nativeBridge, /- \(void\)sanitizeInputToSingleLine \{[\s\S]*?SolNuxSingleLineInputString\(current\)/)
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
  assert.match(nativeBridge, /self\.introTimer = \[NSTimer scheduledTimerWithTimeInterval:1\.65[\s\S]*?selector:@selector\(advanceIntroToAuth:\)/)
  assert.match(nativeBridge, /- \(void\)advanceIntroToAuth:\(NSTimer\*\)timer \{[\s\S]*?\[self renderAuthFormSceneWithMode:@"signup" email:@"" error:@"" busy:NO\]/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"postcard"\] \|\| \[phase isEqualToString:@"import"\]\) return NO/)
  assert.match(nativeBridge, /return \[phase isEqualToString:@"subscription"\] \|\| \[phase isEqualToString:@"privacy"\] \|\| \[phase isEqualToString:@"default-browser"\] \|\| \[phase isEqualToString:@"stamp"\]/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"stamp"\]\) return YES/)
  assert.match(nativeBridge, /return \[button\.title containsString:@"↩"\] \? button : nil/)
  assert.match(nativeBridge, /@property\(nonatomic, weak\) NSButton\* embeddedImportForwardActionButton/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"import"\] && self\.embeddedImportContentView\) \{[\s\S]*?return self\.embeddedImportForwardActionButton \?: \[self visiblePrimaryReturnButtonInView:self\.embeddedImportContentView\];[\s\S]*?\}/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"import"\]\) \{[\s\S]*?NSButton\* importForwardButton = \[self activeForwardActionButton\];[\s\S]*?\[importForwardButton performClick:sender\]/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"subscription"\]\) \{[\s\S]*?NSButton\* modalButton = \[self visiblePrimaryReturnButtonInView:self\.apiKeyOverlay\];[\s\S]*?\[self connectSelectedSubscriptionProvider:sender\]/)
  assert.match(nativeBridge, /if \(\[phase isEqualToString:@"privacy"\]\) \{[\s\S]*?\[self confirmPrivacyChoice:sender\]/)
  assert.match(nativeBridge, /- \(void\)refreshEmbeddedNuxNavigation \{[\s\S]*?\[nuxController setEmbeddedImportForwardActionButton:\[self currentEmbeddedNuxForwardButton\]\];[\s\S]*?\}/)
  assert.match(nativeBridge, /- \(NSButton\*\)currentEmbeddedNuxForwardButton \{[\s\S]*?if \(self\.importContent && self\.currentImportStepContent == self\.importContent\) return nil;[\s\S]*?return self\.nextButton;[\s\S]*?\}/)
})

test('NUX auth success keeps the login-to-card scene continuous', () => {
  const nativeBridge = readNativeSettingsSource()
  const letterViewStart = nativeBridge.indexOf('@implementation SolNuxWelcomeLetterView')
  const letterViewEnd = nativeBridge.indexOf('@interface SolNuxOpenCardHintButton', letterViewStart)
  const letterViewSource = nativeBridge.slice(letterViewStart, letterViewEnd)
  const continuityStart = nativeBridge.indexOf('- (BOOL)renderWelcomeSceneFromAuthContinuityIfPossible')
  const continuityEnd = nativeBridge.indexOf('- (void)renderWelcomeScene', continuityStart)
  const continuitySource = nativeBridge.slice(continuityStart, continuityEnd)

  assert.match(nativeBridge, /SolNuxWelcomeLetterView\* envelope = \[\[SolNuxWelcomeLetterView alloc\] initWithFrame:envelopeFrame/)
  assert.match(nativeBridge, /hoverImage:nil\s+target:nil\s+action:NULL/)
  assert.match(nativeBridge, /self\.authEnvelopeView = envelope/)
  assert.ok(letterViewStart >= 0 && letterViewEnd > letterViewStart)
  assert.match(letterViewSource, /if \(self\.clickTarget && self\.clickAction\) \{\s*\[self addCursorRect:self\.bounds cursor:NSCursor\.pointingHandCursor\];\s*\}/)
  assert.ok(continuityStart >= 0 && continuityEnd > continuityStart)
  assert.match(continuitySource, /self\.phase = @"welcome"[\s\S]*?formPane\.animator\.frame = NSMakeRect\(-NSWidth\(formStartFrame\) - 24\.0/)
  assert.match(continuitySource, /NSPoint movingCardStartPosition = movingCardPresentationLayer \? movingCardPresentationLayer\.position : movingCard\.layer\.position/)
  assert.match(nativeBridge, /NSRect envelopeFrame = SolNuxAuthEnvelopeFrame\(bounds, letter\)/)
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

  assert.match(main, /const NATIVE_NUX_STARTUP_STATE_FILE = 'native-nux-startup-state\.json'/)
  assert.match(main, /function shouldPlayNativeNuxOnStartup\(hasStoredProfilesBeforeBootstrap: boolean\): boolean \{[\s\S]*?if \(hasCompletedNativeNuxStartup\(state\)\) return false[\s\S]*?if \(hasStartedNativeNuxStartup\(state\)\) return true[\s\S]*?return !hasStoredProfilesBeforeBootstrap/)
  assert.match(main, /async function playStartupNativeNux\(\): Promise<boolean> \{[\s\S]*?markNativeNuxStartupStarted\(\)[\s\S]*?startupNativeNuxInProgress = true[\s\S]*?bridge\.showNuxWindow\([\s\S]*?phase: 'splash'[\s\S]*?onClose: \(\) => finish\(true\)[\s\S]*?hydrateNativeNuxStamp\(bridge\)[\s\S]*?scheduleNativeNuxBrowserImportDiscoveryPrewarm\(\)/)
  assert.match(main, /async function restoreStartupNuxOrInitialBrowserWindows\([\s\S]*?await playStartupNativeNux\(\)[\s\S]*?await restoreInitialBrowserWindows\(\)/)
  assert.match(main, /const hasStoredProfilesBeforeBootstrap = profileRegistry\.listProfiles\(\)\.length > 0[\s\S]*?ensureDefaultProfile\(profileRegistry\)/)
  assert.match(main, /await restoreStartupNuxOrInitialBrowserWindows\(hasStoredProfilesBeforeBootstrap\)/)
  assert.match(main, /if \(startupNativeNuxInProgress\) \{[\s\S]*?createMacNativeSettingsBridge\(\)\.focusNuxWindow\(\)[\s\S]*?return[\s\S]*?\}/)
})
